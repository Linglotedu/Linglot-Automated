import { fileURLToPath } from "node:url";
import type { Archive } from "../archive/archive.js";
import type { IncomingEvent, OutgoingMessage } from "../channel/channel.js";
import type { CommandBus } from "../commands/bus.js";
import type { IntentResolver } from "../commands/intent.js";
import type { Requester } from "../commands/types.js";
import type { Directory, GroupRecord } from "../directory/directory.js";
import type { CoreEvents } from "../events/types.js";
import type { EventBus } from "../events/bus.js";
import { loadTemplates, renderTemplate } from "../features/templates.js";
import { newCorrelationId, withCorrelation } from "../log/correlation.js";
import type { Logger } from "../log/logger.js";
import type { EnqueueOptions, EnqueueResult } from "../outbox/outbox.js";
import type { OutboxSettings } from "../outbox/settings.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { ArchiveSettings, PipelineSettings } from "./settings.js";
import { isExplicit, relevance, stripLeadingName, threadClassOf, type Pinned, type ThreadClass } from "./relevance.js";

export type PipelineDeps = {
  archive: Pick<Archive, "record">;
  directory: Pick<Directory, "group" | "upsertGroup" | "setGroupActive" | "rolesOf">;
  events: Pick<EventBus<CoreEvents>, "emit">;
  /** Answers an open ask before observers and intents see the message. */
  asks: { tryConsume(e: IncomingEvent): boolean };
  commands: Pick<CommandBus, "run" | "summaries">;
  resolver: IntentResolver;
  /** Cheap resolver (rules only) for messages nobody addressed in the control and test groups. Defaults to `resolver`. */
  probe?: IntentResolver;
  outbox: { enqueue(m: OutgoingMessage, o: EnqueueOptions): EnqueueResult };
  settings: Pick<SettingsRegistry, "effective">;
  /** The bot's own Zalo id (the channel's account). */
  meId: () => string | undefined;
  pinned: () => Pinned;
  /** The help text. Defaults to the `help` template in packages/core/templates/vi. */
  help?: (actionIds: string[]) => string;
  log: Pick<Logger, "info" | "warn" | "error">;
};

const HELP_DIR = fileURLToPath(new URL("../../templates/", import.meta.url));

/** Renders the shipped `core/help` template. */
export function renderHelp(actionIds: string[]): string {
  const t = loadTemplates(HELP_DIR).find((x) => x.name === "help" && x.lang === "vi");
  if (!t) throw new Error("Template vi/help is missing");
  return renderTemplate(t.source, { actions: actionIds }).trim();
}

/** Every incoming event enters the bot here. */
export class Pipeline {
  constructor(private readonly d: PipelineDeps) {}

  /** Never throws: an error is logged and the event is dropped. */
  handle(e: IncomingEvent): Promise<void> {
    return withCorrelation(newCorrelationId(), async () => {
      try {
        await this.run(e);
      } catch (err) {
        this.d.log.error({ msgId: e.msgId, threadId: e.threadId, err: err instanceof Error ? err.message : String(err) }, "pipeline failed on an event");
      }
    });
  }

  private async run(e: IncomingEvent): Promise<void> {
    const pinned = this.d.pinned();
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const senderIsStaff = this.isStaff(e.senderId);
    const cls = threadClassOf(e, group, pinned);

    // 1. archive; a replay stops here
    if (!this.d.archive.record(e, { storeText: this.storeText(e, cls, group, senderIsStaff) })) return;
    // The bot's own typing on its account goes no further (M17).
    if (e.fromSelf) return;

    // 2. group bookkeeping is core's job (M12)
    if (e.kind === "group") this.bookkeep(e);

    // 3. an answer to an open ask is consumed before anything else sees it
    if (this.d.asks.tryConsume(e)) return;

    // 4. observers
    await this.d.events.emit(e.kind === "group" ? "group.changed" : "message.received", e);

    // 5. intent
    if (e.kind !== "message" || !e.text) return;
    await this.respond(e, cls, senderIsStaff, pinned);
  }

  private async respond(e: IncomingEvent, cls: ThreadClass, senderIsStaff: boolean, pinned: Pinned): Promise<void> {
    const meId = this.d.meId();
    const settings = this.d.settings.effective<PipelineSettings>("pipeline");
    if (!meId || !settings.replyKinds.includes(cls)) return;
    const me = { id: meId, names: settings.names };
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const level = relevance(e, me, group, pinned, { senderIsStaff });
    if (level === "ignore") return;
    const explicit = isExplicit(e, me);
    // In the control and test groups an unaddressed message still counts when it matches an intent.
    if (level === "observe" && cls !== "control" && cls !== "test") return;

    const requester: Requester = { kind: "person", zaloId: e.senderId, threadId: e.threadId };
    const allowed = this.d.commands.summaries(requester);
    const text = stripLeadingName(e.text ?? "", me.names);
    const resolver = level === "addressed" ? this.d.resolver : (this.d.probe ?? this.d.resolver);
    const intent = await resolver.resolve({ text, requester, threadKind: cls === "dm" ? "dm" : cls, allowed });

    if (!intent) {
      if (level === "addressed" && (explicit || cls === "dm")) {
        const help = (this.d.help ?? renderHelp)(allowed.map((a) => a.id));
        this.reply(e, help, "help");
      }
      return;
    }
    const outcome = await this.d.commands.run({ action: intent.action, args: intent.args, requester, reason: `message ${e.msgId}` });
    if (outcome.messageVi) this.reply(e, outcome.messageVi, "reply");
  }

  private reply(e: IncomingEvent, text: string, kind: string): void {
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text },
      { priority: 1, idempotencyKey: kind === "reply" ? `reply:${e.msgId}` : `${kind}:${e.msgId}`, feature: "core-pipeline", correlationId: `msg:${e.msgId}` },
    );
  }

  private isStaff(zaloId: string): boolean {
    const staffRoles = this.d.settings.effective<OutboxSettings>("outbox").staffRoles;
    return this.d.directory.rolesOf(zaloId).some((r) => staffRoles.includes(r.role));
  }

  /** Control, test and confirmed staff groups and staff DMs keep text; family threads only when `archive.familyText` is on for the class (M4). */
  private storeText(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null, senderIsStaff: boolean): boolean {
    if (cls === "control" || cls === "test") return true;
    if (cls === "staff" && group?.confirmed) return true;
    if (cls === "dm" && senderIsStaff) return true;
    return this.d.settings.effective<ArchiveSettings>("archive", group?.classId).familyText;
  }

  private bookkeep(e: IncomingEvent): void {
    const ev = e.groupEvent;
    if (!ev) return;
    const known = this.d.directory.group(e.threadId);
    switch (ev.type) {
      case "created":
      case "renamed": {
        const name = ev.name ?? known?.name;
        if (name === undefined) return;
        this.d.directory.upsertGroup({ zaloId: e.threadId, name, memberCount: known?.memberCount ?? ev.memberIds?.length ?? 0 });
        return;
      }
      case "member_joined":
      case "member_left": {
        if (!known) return;
        const delta = (ev.memberIds?.length ?? 1) * (ev.type === "member_joined" ? 1 : -1);
        this.d.directory.upsertGroup({ zaloId: e.threadId, name: known.name, memberCount: Math.max(0, known.memberCount + delta) });
        return;
      }
      case "self_removed":
        this.d.directory.setGroupActive(e.threadId, false);
        return;
    }
  }
}
