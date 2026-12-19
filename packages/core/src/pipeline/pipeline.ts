import { fileURLToPath } from "node:url";
import type { Clock } from "../time/clock.js";
import type { Archive } from "../archive/archive.js";
import type { IncomingEvent, OutgoingMessage } from "../channel/channel.js";
import type { CommandBus } from "../commands/bus.js";
import type { FuzzyThresholds, IntentResolver, IntentSuggestion } from "../commands/intent.js";
import type { NaturalInput, NaturalOutcome } from "../commands/natural.js";
import type { ActionSummary } from "../commands/types.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Requester } from "../commands/types.js";
import type { Directory, GroupRecord } from "../directory/directory.js";
import type { CoreEvents } from "../events/types.js";
import type { EventBus } from "../events/bus.js";
import { loadTemplates, renderTemplate } from "../features/templates.js";
import type { Bi } from "../i18n/lang.js";
import { PARTICLES, VOCATIVES } from "../i18n/politeness.js";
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
  asks: {
    tryConsume(e: IncomingEvent): boolean;
    /** True when an approval or question in this thread waits for an answer this person may give (it then wins). */
    openFor?(threadId: string, senderId: string): boolean;
  };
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
  /**
   * Natural-language commands: the AI resolver, asked only when no rule matched a message addressed to Linglot, or any
   * message in the control or test group. Without it only the rules apply.
   */
  natural?: { resolve(input: NaturalInput): Promise<NaturalOutcome | null> };
  /**
   * Zalo's typing bubble while a reply to someone who addressed Linglot is prepared (the AI wait above all). Best effort:
   * the indicator never throws. Without it nothing is shown.
   */
  typing?: { start(threadId: string, threadKind: "user" | "group"): () => void };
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

/**
 * The answers that say yes to "Did you mean…?", compared with their diacritics (so "đừng" and "dùng", which fold to
 * the same letters as "đúng", never count). None of them is an approval or rejection word ("ok", "yes", "no" belong to
 * approvals), so an answer can never approve something else.
 */
const YES_ANSWERS = new Set(["đúng", "đúng vậy", "phải", "chính xác", "correct", "right"]);
/** A word that turns the answer into a question or a no ("đúng hả", "phải không", "đúng chưa"). */
const QUESTION_WORDS = new Set(["hả", "à", "á", "chưa", "không", "ko", "hông", "sao"]);

/** Words that answer nothing ("ok" is an approval word, never a yes; it neither confirms nor closes a question). */
const NO_CONTENT = new Set(["ok", "oke", "okay"]);
/** How long after a person's question closed a yes from them to the bot still gets "that question has closed". */
const CLOSED_REPLY_MS = 60 * 60_000;

/** Two commands this close are a tie: both are offered, nothing is asked. */
const TIE = 0.06;
const FUZZY_FALLBACK = { confident: 0.8, suggest: 0.6, minutes: 10 };

type PendingSuggestion = { action: string; args: unknown; until: number };

/** The words of an answer, lower case with their diacritics, without punctuation and the bot's names. */
function rawWords(text: string, names: string[]): string[] {
  const own = new Set(names.map((n) => foldVi(n)));
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/u).filter((w) => w !== "" && !own.has(foldVi(w)));
}

/**
 * True when `text` says yes to a "Did you mean…?": one of the yes-words with diacritics (`đúng`, `phải`, `correct`,
 * `right`, `chính xác`), around it only politeness particles, forms of address and the bot's name. A question
 * mark or a question word anywhere ("đúng hả?", "phải không") makes it no yes.
 */
export function isYesAnswer(text: string, names: string[]): boolean {
  if (text.includes("?")) return false;
  const words = rawWords(text, names);
  if (words.some((w) => QUESTION_WORDS.has(w))) return false;
  const around = (w: string): boolean => VOCATIVES.has(w) || PARTICLES.has(w);
  let i = 0;
  let j = words.length;
  while (i < j && around(words[i]!)) i++;
  while (j > i && around(words[j - 1]!)) j--;
  return YES_ANSWERS.has(words.slice(i, j).filter((w) => !PARTICLES.has(w)).join(" "));
}

/**
 * True when `text` has a word that says something: not only particles, forms of address, the bot's name, emoji or "ok"
 * ("dạ", "cô ơi", "vâng ạ", "👍"). Such a message is no answer, so it leaves an open question open.
 */
function hasContent(text: string, names: string[]): boolean {
  return rawWords(text, names).some((w) => !PARTICLES.has(w) && !VOCATIVES.has(w) && !NO_CONTENT.has(w));
}

/** Every incoming event enters the bot here. */
export class Pipeline {
  constructor(private readonly d: PipelineDeps) {}

  private readonly inflight = new Set<Promise<void>>();
  /** Open "Did you mean…?" questions, by thread and sender. Short-lived, so kept in memory: a restart forgets them. */
  private readonly suggestions = new Map<string, PendingSuggestion>();
  /** When each person's last question in a thread closed or expired: a later yes to the bot is told so, once. */
  private readonly closedAt = new Map<string, number>();

  /** Closes this person's open question (if any), remembering when, for one "it has closed" reply. */
  private closeSuggestion(key: string): void {
    const open = this.suggestions.get(key);
    if (!open) return;
    this.suggestions.delete(key);
    const now = this.d.clock.now().getTime();
    for (const [k, at] of this.closedAt) if (now - at > CLOSED_REPLY_MS) this.closedAt.delete(k);
    this.closedAt.set(key, Math.min(now, open.until));
  }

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

    // "đúng" / "correct" to this person's open "Did you mean…?" in this thread runs the command it named (through the bus,
    // which checks the permission again).
    const confirmed = this.takeSuggestion(e, text, me.names);
    if (confirmed === "keep" || confirmed === "none") return;
    if (confirmed === "closed") {
      // A yes to me from someone whose own question here closed or expired within the hour: say so, once.
      if (level === "addressed") {
        this.closedAt.delete(`${e.threadId}\u0000${e.senderId}`);
        this.reply(e, this.core("suggest-closed", {}), "suggest");
      }
      return;
    }
    // A reply is on its way to someone who addressed Linglot (or said 'đúng' to its question): show the typing bubble.
    // Untagged control-room talk gets none, since most of it is answered by silence.
    const stopTyping = level === "addressed" || confirmed ? this.d.typing?.start(e.threadId, e.threadKind) : undefined;
    try {
      await this.answer(e, text, cls, level, explicit, requester, allowed, me.names, confirmed);
    } finally {
      stopTyping?.();
    }
  }

  private async answer(
    e: IncomingEvent, text: string, cls: ThreadClass, level: "addressed" | "observe", explicit: boolean, requester: Requester, allowed: ActionSummary[], names: string[],
    confirmed: PendingSuggestion | undefined,
  ): Promise<void> {
    const me = { names };
    if (confirmed) {
      const outcome = await this.d.commands.run({ action: confirmed.action, args: confirmed.args, requester, reason: `suggestion confirmed by message ${e.msgId}` });
      if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
      return;
    }

    const resolver = level === "addressed" ? this.d.resolver : this.d.probe;
    const intent = await resolver.resolve({ text, requester, threadKind: cls === "dm" ? "dm" : cls, allowed });

    if (!intent) {
      const unknown = { addressed: level === "addressed", help: level === "addressed" && (explicit || cls === "dm"), names: me.names };
      // Rules first; the AI only for a message meant for Linglot: addressed (tag, quote, name, staff DM), or any talk in
      // the control or test group (management only), where untagged chat stays silent unless a command is plain.
      if (this.d.natural && (level === "addressed" || cls === "control" || cls === "test") && hasContent(text, me.names)) {
        if (await this.tryNatural(e, text, requester, cls, allowed, unknown)) return;
      }
      this.answerUnknown(e, text, allowed, unknown);
      return;
    }
    const outcome = await this.d.commands.run({ action: intent.action, args: intent.args, requester, reason: `message ${e.msgId}` });
    if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
  }

  /**
   * Asks the AI resolver which of this person's commands the text means. A read-only command it is sure of runs; an
   * unsure one gets "Did you mean…?"; anything that changes something is read back in its exact command form and runs
   * only on this person's 'đúng' (the same open question as "Did you mean…?", through the command bus). False when the
   * rules' own reply should follow (the AI is off, failed or found no command). Untagged talk in the control or test
   * group is resolved `quiet`: only a confident command gets an answer, everything else stays silent.
   */
  private async tryNatural(
    e: IncomingEvent, text: string, requester: Requester, cls: ThreadClass, allowed: ActionSummary[], o: { addressed: boolean; help: boolean; names: string[] },
  ): Promise<boolean> {
    const roles = [...new Set(this.d.directory.rolesOf(e.senderId).map((r) => r.role))];
    const out = await this.d.natural?.resolve({ text, roles, threadKind: cls, allowed, quiet: !o.addressed });
    if (!out || out.kind === "none") return false;
    const key = `${e.threadId}\u0000${e.senderId}`;
    const askOpen = this.d.asks.openFor?.(e.threadId, e.senderId) === true;
    const remember = (action: string, args: unknown): void => {
      this.closedAt.delete(key);
      this.suggestions.set(key, { action, args, until: this.d.clock.now().getTime() + this.fuzzy().minutes * 60_000 });
    };
    switch (out.kind) {
      case "run": {
        const outcome = await this.d.commands.run({ action: out.action, args: out.args, requester, reason: `natural-language message ${e.msgId}` });
        if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
        return true;
      }
      case "ask":
        if (askOpen) this.reply(e, this.core("suggest-type", { label: out.label, example: out.example }), "suggest");
        else {
          remember(out.action, out.args);
          this.reply(e, this.core("suggest-run", { label: out.label }), "suggest");
        }
        return true;
      case "confirm":
        if (askOpen) this.reply(e, this.core("suggest-type", { label: out.label, example: out.command }), "suggest");
        else {
          remember(out.action, out.args);
          this.reply(e, this.core("suggest-confirm", { command: out.command }), "suggest");
        }
        return true;
      case "type":
        if (o.addressed) this.reply(e, this.core("suggest-type", { label: out.label, example: out.example }), "suggest");
        return true;
      case "clarify":
        if (!o.addressed) return true;
        this.answerUnknown(e, text, allowed, { ...o, help: true });
        return true;
    }
  }

  private fuzzy(): FuzzyThresholds & { minutes: number } {
    return this.d.fuzzy?.() ?? FUZZY_FALLBACK;
  }

  /**
   * The open suggestion this "yes" answers, removed. "closed" when the text is a yes and this person's own question here
   * closed or expired within the last hour; "none" when it is a yes with no such question: either way it is an answer,
   * never a command to guess at. "keep" when the text has no content word ("dạ", "cô ơi", "👍") while
   * a question is open: the question stays open and nothing else happens. undefined when the text is no yes.
   */
  private takeSuggestion(e: IncomingEvent, text: string, names: string[]): PendingSuggestion | "closed" | "none" | "keep" | undefined {
    const key = `${e.threadId}\u0000${e.senderId}`;
    if (!isYesAnswer(text, names)) {
      const open = this.suggestions.get(key);
      if (open && open.until > this.d.clock.now().getTime() && !hasContent(text, names)) return "keep";
      // Anything else this person writes here (a no, a question, other talk, addressed or not) closes their question.
      this.closeSuggestion(key);
      return undefined;
    }
    const now = this.d.clock.now().getTime();
    const open = this.suggestions.get(key);
    if (open && open.until > now) {
      this.suggestions.delete(key);
      this.closedAt.delete(key);
      return open;
    }
    this.closeSuggestion(key); // an expired one counts as closed when it expired
    const closed = this.closedAt.get(key);
    return closed !== undefined && now - closed <= CLOSED_REPLY_MS ? "closed" : "none";
  }

  /**
   * No command matched. Only a message addressed to the bot gets an answer: "Did you mean…?" when one command is likely
   * ("đúng" / "correct" then runs a command that may run on a guess; any other only gets the exact command to type), the
   * close candidates on a tie, or, when it is like nothing, the 2–3 closest commands with examples. Unaddressed messages
   * get nothing, whoever writes them (as before Task 32c). While an approval or question waits for this person in this
   * thread, no "Did you mean…?" is asked (their next short answer belongs to it).
   */
  private answerUnknown(e: IncomingEvent, text: string, allowed: ActionSummary[], o: { addressed: boolean; help: boolean; names: string[] }): void {
    if (!o.addressed) return;
    const key = `${e.threadId}\u0000${e.senderId}`;
    // takeSuggestion already closed this person's question (only a yes keeps it, and a yes never gets here); kept so
    // no reply from here can leave an older question open.
    this.closeSuggestion(key);
    const ranked = this.d.suggest?.({ text, allowed }) ?? [];
    const th = this.fuzzy();
    const top = ranked[0];
    if (top && top.score >= th.suggest) {
      const tied = ranked.filter((s) => s.score >= th.suggest && top.score - s.score < TIE);
      const askOpen = this.d.asks.openFor?.(e.threadId, e.senderId) === true;
      if (tied.length > 1) {
        this.reply(e, this.core("suggest-closest", { unsure: true, unknown: false, items: tied.slice(0, 3) }), "suggest");
      } else if (top.runnable && !askOpen) {
        this.closedAt.delete(key);
        this.suggestions.set(key, { action: top.action, args: top.args, until: this.d.clock.now().getTime() + th.minutes * 60_000 });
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
