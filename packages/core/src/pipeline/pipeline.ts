import { fileURLToPath } from "node:url";
import type { Clock } from "../time/clock.js";
import type { Archive } from "../archive/archive.js";
import type { IncomingEvent, OutgoingMessage } from "../channel/channel.js";
import type { CommandBus } from "../commands/bus.js";
import type { FuzzyThresholds, IntentResolver, IntentSuggestion } from "../commands/intent.js";
import type { ActionSummary } from "../commands/types.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Requester } from "../commands/types.js";
import type { Directory, GroupRecord } from "../directory/directory.js";
import type { CoreEvents } from "../events/types.js";
import type { EventBus } from "../events/bus.js";
import { loadTemplates, renderTemplate } from "../features/templates.js";
import type { Bi } from "../i18n/lang.js";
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
  /** Rules-only resolver for messages nobody addressed in the control and test groups. It must never call an AI. */
  probe: IntentResolver;
  outbox: { enqueue(m: OutgoingMessage, o: EnqueueOptions): EnqueueResult };
  settings: Pick<SettingsRegistry, "effective">;
  /** The bot's own Zalo id (the channel's account). */
  meId: () => string | undefined;
  pinned: () => Pinned;
  /** The help text in both languages. Defaults to the `help` template in packages/core/templates. */
  help?: (actionIds: string[]) => Bi;
  /** The commands a text may have meant (the rule resolver's `suggest`). Without it there are no suggestions. */
  suggest?: (input: { text: string; allowed: ActionSummary[] }) => IntentSuggestion[];
  /** The similarity thresholds and how long a "Did you mean…?" waits (setting scope `commands`). */
  fuzzy?: () => FuzzyThresholds & { minutes: number };
  /** The core's templates folder (the bundle's `assets/templates`); default: this package's folder. */
  templatesDir?: string;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn" | "error">;
};

const HELP_DIR = fileURLToPath(new URL("../../templates/", import.meta.url));

/** Renders the shipped `core/help` template in both languages; `templatesDir` is the bundle's `assets/templates` (default: this package's folder). */
export function renderHelp(actionIds: string[], templatesDir: string = HELP_DIR): Bi {
  return renderCore("help", { actions: actionIds }, templatesDir);
}

/** One of the core's own templates (`packages/core/templates/<lang>/<name>.md`) in both languages, trimmed. */
export function renderCore(name: string, data: Record<string, unknown>, templatesDir: string = HELP_DIR): Bi {
  const all = loadTemplates(templatesDir);
  const one = (lang: "vi" | "en"): string => {
    const t = all.find((x) => x.name === name && x.lang === lang);
    if (!t) throw new Error(`Template ${lang}/${name} is missing`);
    return renderTemplate(t.source, data, lang).trim();
  };
  return { vi: one("vi"), en: one("en") };
}

const TIMED_OUT = Symbol("timed out");

/** The answers that say yes to "Did you mean…?" (folded, punctuation dropped). Not "ok": that word belongs to approvals. */
const YES_WORDS = new Set(["dung", "dung roi", "dung vay", "phai", "phai roi", "yes", "yep", "correct", "right"]);
/** Two commands this close are a tie: both are offered, nothing is asked. */
const TIE = 0.06;
const FUZZY_FALLBACK = { confident: 0.8, suggest: 0.6, minutes: 10 };

type PendingSuggestion = { action: string; args: unknown; until: number };

/** Every incoming event enters the bot here. */
export class Pipeline {
  constructor(private readonly d: PipelineDeps) {}

  private readonly inflight = new Set<Promise<void>>();
  /** Open "Did you mean…?" questions, by thread and sender. Short-lived, so kept in memory: a restart forgets them. */
  private readonly suggestions = new Map<string, PendingSuggestion>();

  /**
   * Resolves when every event handed to `handle` so far has finished (archive through intent), or after `maxMs`
   * (default 10 s) on the injected clock, whichever comes first. True when everything finished. For shutdown.
   */
  async idle(maxMs = 10_000): Promise<boolean> {
    if (this.inflight.size === 0) return true;
    let cancel: (() => void) | undefined;
    const timeout = new Promise<false>((resolve) => {
      cancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + maxMs), () => resolve(false));
    });
    const drained = (async (): Promise<true> => {
      while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
      return true;
    })();
    try {
      return await Promise.race([drained, timeout]);
    } finally {
      cancel?.();
    }
  }

  /** Never throws: a failure is logged, raised as an alert and the event is dropped. */
  handle(e: IncomingEvent): Promise<void> {
    const p = this.process(e);
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
    return p;
  }

  private process(e: IncomingEvent): Promise<void> {
    return withCorrelation(newCorrelationId(), async () => {
      // Archive, bookkeeping, asks and observers run one event at a time, in arrival order, so a rename is
      // applied before the member change that follows it. The intent step runs outside the queue.
      const front = this.tail.then(() => this.stage("pipeline", e, () => this.run(e)));
      this.tail = front.then(() => undefined);
      const intent = await front;
      if (intent) await this.stage("intent", e, intent);
    });
  }

  private tail: Promise<void> = Promise.resolve();

  /** Everything up to the observers. Returns the intent step to run next, if there is one. */
  private async run(e: IncomingEvent): Promise<(() => Promise<void>) | undefined> {
    const pinned = this.d.pinned();
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const senderIsStaff = this.isStaff(e.senderId);
    const cls = threadClassOf(e, group, pinned);

    // 1. archive; a replay stops here (and so does a failure: nothing downstream may act on an unrecorded event)
    const fresh = await this.stage("archive", e, () => this.d.archive.record(e, { storeText: this.storeText(cls, group, senderIsStaff) }), true);
    if (!fresh) return undefined;
    // The bot's own typing on its account goes no further (M17).
    if (e.fromSelf) return undefined;

    // 2. group bookkeeping is core's job (M12); a failure here does not stop the rest
    if (e.kind === "group") await this.stage("bookkeeping", e, () => this.bookkeep(e), true);

    // 3. an answer to an open ask is consumed before anything else sees it
    if (await this.stage("asks", e, () => this.d.asks.tryConsume(e), true)) return undefined;

    // 4. observers (the bus isolates each handler)
    await this.stage("observers", e, () => this.d.events.emit(e.kind === "group" ? "group.changed" : "message.received", e), true);

    // 5. intent
    if (e.kind !== "message" || !e.text) return undefined;
    return () => this.respond(e, cls, senderIsStaff, pinned);
  }

  /**
   * Runs one stage. A failure is logged and raised as an alert (deduped by key); the stage then yields undefined.
   * A `timed` stage that outlives `pipeline.stageTimeoutMs` is abandoned the same way (key `pipeline-timeout:<stage>`),
   * so a hanging observer cannot block the queue. Alerts are fire-and-forget: a hanging alert handler blocks nothing.
   */
  private async stage<T>(name: string, e: IncomingEvent, fn: () => T | Promise<T>, timed = false): Promise<T | undefined> {
    const raise = (key: string, detailVi: string, detailEn: string): void => {
      this.d.events
        .emit("alert.raised", { level: "warn", key, titleVi: "Lỗi khi xử lý tin nhắn", detailVi, titleEn: "Error while handling a message", detailEn })
        .catch(() => undefined);
    };
    let cancel: (() => void) | undefined;
    try {
      const work = Promise.resolve().then(fn);
      if (!timed) return await work;
      const ms = this.d.settings.effective<PipelineSettings>("pipeline").stageTimeoutMs;
      const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
        cancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + ms), () => resolve(TIMED_OUT));
      });
      work.catch(() => undefined); // a late failure of an abandoned stage is not unhandled
      const result = await Promise.race([work, timeout]);
      if (result !== TIMED_OUT) return result;
      this.d.log.error({ stage: name, msgId: e.msgId, threadId: e.threadId, ms }, "pipeline stage timed out");
      raise(`pipeline-timeout:${name}`, `Bước "${name}" không phản hồi sau ${Math.round(ms / 1000)} giây và đã bị bỏ qua.`, `Step "${name}" did not answer within ${Math.round(ms / 1000)} seconds and was skipped.`);
      return undefined;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.d.log.error({ stage: name, msgId: e.msgId, threadId: e.threadId, err: detail }, "pipeline stage failed");
      raise(`pipeline-error:${name}`, `Bước "${name}" gặp lỗi: ${detail}`, `Step "${name}" failed: ${detail}`);
      return undefined;
    } finally {
      cancel?.();
    }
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
    // Actions for anyone (a polite refusal) answer only a message meant for the bot, or someone the bot knows.
    const known = level === "addressed" || this.d.directory.rolesOf(e.senderId).length > 0;
    const allowed = this.d.commands.summaries(requester).filter((a) => known || !a.addressedOnly);
    const text = stripLeadingName(e.text ?? "", me.names);

    // "đúng" / "yes" to this person's open "Did you mean…?" in this thread runs the command it named (through the bus,
    // which checks the permission again).
    const confirmed = this.takeSuggestion(e, text);
    if (confirmed === "none") return;
    if (confirmed) {
      const outcome = await this.d.commands.run({ action: confirmed.action, args: confirmed.args, requester, reason: `suggestion confirmed by message ${e.msgId}` });
      if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
      return;
    }

    const resolver = level === "addressed" ? this.d.resolver : this.d.probe;
    const intent = await resolver.resolve({ text, requester, threadKind: cls === "dm" ? "dm" : cls, allowed });

    if (!intent) {
      this.answerUnknown(e, text, allowed, { known, help: level === "addressed" && (explicit || cls === "dm") });
      return;
    }
    const outcome = await this.d.commands.run({ action: intent.action, args: intent.args, requester, reason: `message ${e.msgId}` });
    if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
  }

  private fuzzy(): FuzzyThresholds & { minutes: number } {
    return this.d.fuzzy?.() ?? FUZZY_FALLBACK;
  }

  /**
   * The open suggestion this "yes" answers, removed. "none" when the text is a yes with nothing (unexpired) to confirm:
   * it is an answer, never a command to guess at. undefined when the text is no yes.
   */
  private takeSuggestion(e: IncomingEvent, text: string): PendingSuggestion | "none" | undefined {
    if (!YES_WORDS.has(foldVi(text).replace(/[.,!?;:"'()]/gu, "").replace(/\s+/gu, " ").trim())) return undefined;
    const key = `${e.threadId}\u0000${e.senderId}`;
    const open = this.suggestions.get(key);
    this.suggestions.delete(key);
    return open && open.until > this.d.clock.now().getTime() ? open : "none";
  }

  /**
   * No command matched. Someone addressing the bot, or someone with a role, gets "Did you mean…?" when one command is
   * likely (a "yes" then runs a command that may run on a guess; any other only gets the exact command to type), or the
   * close candidates on a tie. A message addressed to the bot that is like nothing gets the 2–3 closest commands with
   * examples. Nobody else gets anything (unaddressed chatter stays unanswered).
   */
  private answerUnknown(e: IncomingEvent, text: string, allowed: ActionSummary[], o: { known: boolean; help: boolean }): void {
    const ranked = this.d.suggest?.({ text, allowed }) ?? [];
    const th = this.fuzzy();
    const top = ranked[0];
    if (top && top.score >= th.suggest && o.known) {
      const tied = ranked.filter((s) => s.score >= th.suggest && top.score - s.score < TIE);
      if (tied.length > 1) {
        this.reply(e, this.core("suggest-closest", { unsure: true, unknown: false, items: tied.slice(0, 3) }), "suggest");
      } else if (top.runnable) {
        this.suggestions.set(`${e.threadId}\u0000${e.senderId}`, { action: top.action, args: top.args, until: this.d.clock.now().getTime() + th.minutes * 60_000 });
        this.reply(e, this.core("suggest-run", { label: top.label }), "suggest");
      } else {
        this.reply(e, this.core("suggest-type", { label: top.label, example: top.example }), "suggest");
      }
      return;
    }
    if (!o.help) return;
    if (ranked.length > 0) this.reply(e, this.core("suggest-closest", { unsure: false, unknown: true, items: ranked.slice(0, 3) }), "help");
    else this.reply(e, (this.d.help ?? ((ids: string[]) => renderHelp(ids, this.d.templatesDir)))(allowed.filter((a) => !a.hidden).map((a) => a.id)), "help");
  }

  private core(name: string, data: Record<string, unknown>): Bi {
    return renderCore(name, data, this.d.templatesDir);
  }

  private reply(e: IncomingEvent, text: Bi, kind: string): void {
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text: text.vi, textEn: text.en },
      { priority: 1, idempotencyKey: kind === "reply" ? `reply:${e.msgId}` : `${kind}:${e.msgId}`, feature: "core-pipeline", correlationId: `msg:${e.msgId}` },
    );
  }

  private isStaff(zaloId: string): boolean {
    const staffRoles = this.d.settings.effective<OutboxSettings>("outbox").staffRoles;
    return this.d.directory.rolesOf(zaloId).some((r) => staffRoles.includes(r.role));
  }

  /**
   * Control, test and confirmed staff groups and staff DMs keep text. Family text is kept only for a group that is
   * classified main/private/one_to_one with a classId, and only when `archive.familyText` is on for that class (M4).
   * Everything else (non-staff DMs, unknown or unclassified groups) never stores text.
   */
  private storeText(cls: ThreadClass, group: GroupRecord | null, senderIsStaff: boolean): boolean {
    if (cls === "control" || cls === "test") return true;
    if (cls === "staff") return group?.confirmed === true;
    if (cls === "dm") return senderIsStaff;
    if ((cls === "main" || cls === "private" || cls === "one_to_one") && group?.classId) {
      return this.d.settings.effective<ArchiveSettings>("archive", group.classId).familyText;
    }
    return false;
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
