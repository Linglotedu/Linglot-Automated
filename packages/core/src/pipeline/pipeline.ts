import { fileURLToPath } from "node:url";
import type { Clock } from "../time/clock.js";
import type { Archive } from "../archive/archive.js";
import type { IncomingEvent, OutgoingMessage } from "../channel/channel.js";
import type { CommandBus } from "../commands/bus.js";
import type { FuzzyThresholds, IntentResolver, IntentSuggestion } from "../commands/intent.js";
import type { AddressMode, NaturalInput, NaturalOutcome } from "../commands/natural.js";
import type { ActionSummary } from "../commands/types.js";
import { isFamilyPlace, isFamilyRank, ownClassOf, placeVerdict, rankOf, type PlaceFacts, type Rank, type Reach } from "../commands/access.js";
import { toneFor } from "../i18n/tone.js";
import { humanTopic, needsHuman, type HumanTopic } from "./conduct.js";
import { ChatLimiter, ChatMemory, chatSettingsOf, isSmallTalk, looksEnglish, type ChatDraft, type ChatRequest } from "./chat.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Requester } from "../commands/types.js";
import type { Directory, GroupRecord } from "../directory/directory.js";
import type { CoreEvents } from "../events/types.js";
import type { EventBus } from "../events/bus.js";
import { loadTemplates, renderTemplate } from "../features/templates.js";
import type { Bi } from "../i18n/lang.js";
import { personaOf, type ToneAudience } from "../i18n/persona.js";
import { PARTICLES, VOCATIVES } from "../i18n/politeness.js";
import { newCorrelationId, withCorrelation } from "../log/correlation.js";
import type { Logger } from "../log/logger.js";
import type { EnqueueOptions, EnqueueResult } from "../outbox/outbox.js";
import type { OutboxSettings } from "../outbox/settings.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { vnParts } from "../time/vn-time.js";
import { FAMILY_REPLY_KINDS, replyKindsOf, type ArchiveSettings, type PipelineSettings, type QaSettings } from "./settings.js";
import { isExplicit, leadingName, relevance, stripLeadingName, threadClassOf, type Pinned, type ThreadClass } from "./relevance.js";

export type PipelineDeps = {
  archive: Pick<Archive, "record"> & Partial<Pick<Archive, "lastTypedByAccount" | "lastSentByAccount">>;
  /** `memberRole` (optional): a person's role in a family group (parent, student), for the access table. */
  directory: Pick<Directory, "group" | "upsertGroup" | "setGroupActive" | "rolesOf"> & Partial<Pick<Directory, "memberRole">>;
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
  /**
   * `cancelWaiting` (optional) withdraws a queued answer to a family when staff, or the person on the account, wrote in
   * the thread first; `mayBeOwnSend` (optional) tells the echo of an outbox send from a message typed by hand.
   */
  outbox: {
    enqueue(m: OutgoingMessage, o: EnqueueOptions): EnqueueResult;
    cancelWaiting?(threadId: string, keyPrefix: string, reason: string): number;
    mayBeOwnSend?(threadId: string, msgId: string): boolean;
  };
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
  /** Casual conversation (pipeline/chat.ts): writes Vinh's short reply. Without it a conversational message gets no reply. */
  chat?: { write(r: ChatRequest): Promise<ChatDraft> };
  /**
   * Could a message to this thread go out now (the dispatcher's `typingAllowed`: not held, not "dừng gửi", on the test
   * allow-list, not quiet hours toward families)? Chat is said only then, never queued for later. Without it: yes.
   */
  speakable?: (threadId: string, threadKind: "user" | "group") => boolean;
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
/**
 * The only answers that confirm a read-back of something with side effects ("Cô muốn: … Trả lời 'đúng' để làm."): a
 * conversational "phải rồi em" or "right" said to someone else must never run a cancel or a send.
 */
const STRICT_YES_ANSWERS = new Set(["đúng", "correct"]);
/** A word that turns the answer into a question or a no ("đúng hả", "phải không", "đúng chưa"). */
const QUESTION_WORDS = new Set(["hả", "à", "á", "chưa", "không", "ko", "hông", "sao"]);

/** Words that answer nothing ("ok" is an approval word, never a yes; it neither confirms nor closes a question). */
const NO_CONTENT = new Set(["ok", "oke", "okay"]);
/** How long after a person's question closed a yes from them to the bot still gets "that question has closed". */
const CLOSED_REPLY_MS = 60 * 60_000;
/** After the person behind the account typed in a thread, the automated side keeps out of it this long. */
const HUMAN_WINDOW_MS = 10 * 60_000;
/** The account spoke in a thread this recently: it is in the exchange, so heat there gets the holding line. */
const IN_EXCHANGE_MS = 30 * 60_000;
/** Idempotency key prefix of an answer to an untagged family question, queued and withdrawn when staff answer first. */
const FAMILY_ANSWER = "family-answer";
/** The thread classes of a family's own threads, where untagged questions are for the centre. */
const FAMILY_THREADS: readonly ThreadClass[] = ["private", "one_to_one"];

/** True when one of the names stands as a whole word anywhere in the text (folded: "vinh", "Vịnh" are not told apart). */
export function namesIn(text: string, names: string[]): boolean {
  const words = new Set(foldVi(text).split(/[^\p{L}\p{N}]+/u));
  return names.some((n) => n !== "" && (n.includes(" ") ? ` ${foldVi(text).replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${n} `) : words.has(n)));
}

/**
 * A sincere question whether the messages are automated: "em là bot à?", "có phải người thật không", "is this a bot?".
 * Narrow on purpose ("ai" alone is "who" in Vietnamese); the AI step catches the other phrasings.
 */
export function asksIfAutomated(text: string): boolean {
  const t = foldVi(text);
  return (
    /\b(la|phai|co phai)\s+(bot|robot|chatbot|chat bot|tin tu dong|tra loi tu dong|tri tue nhan tao)\b(?!\s+(gui|cua|nay|kia|dang|da))/u.test(t) ||
    /\bnguoi that\b/u.test(t) ||
    /\b(are you|is this|am i talking to)\s+(a |an )?(bot|robot|chatbot|real person|human|automated|ai|machine)\b/u.test(t)
  );
}

/** Two commands this close are a tie: both are offered, nothing is asked. */
const TIE = 0.06;
const FUZZY_FALLBACK = { confident: 0.8, suggest: 0.6, minutes: 10 };

/** `strict`: a read-back of an action with side effects, answered only by "đúng" / "correct". */
type PendingSuggestion = { action: string; args: unknown; until: number; strict?: boolean };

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
export function isYesAnswer(text: string, names: string[], strict = false): boolean {
  if (text.includes("?")) return false;
  const words = rawWords(text, names);
  if (words.some((w) => QUESTION_WORDS.has(w))) return false;
  const around = (w: string): boolean => VOCATIVES.has(w) || PARTICLES.has(w);
  let i = 0;
  let j = words.length;
  while (i < j && around(words[i]!)) i++;
  while (j > i && around(words[j - 1]!)) j--;
  return (strict ? STRICT_YES_ANSWERS : YES_ANSWERS).has(words.slice(i, j).filter((w) => !PARTICLES.has(w)).join(" "));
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
  /** Chat replies per thread (cooldown, daily cap) and the last lines of each conversation with Vinh, in memory. */
  private readonly chatLimit = new ChatLimiter();
  private readonly chatMemory = new ChatMemory(3);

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
    // The bot's own typing on its account goes no further (M17). A message the person on the account typed by hand in
    // a family's thread is an answer, though: a queued answer to an untagged question there is withdrawn, as when staff
    // write first (vinh-conduct: prefer losing a message to sending a duplicate). An echo of an outbox send is not.
    if (e.fromSelf) {
      if (e.kind === "message" && FAMILY_THREADS.includes(cls) && !this.d.outbox.mayBeOwnSend?.(e.threadId, e.msgId)) {
        this.cancelQueuedAnswers(e, "the person on the account answered by hand first");
      }
      return undefined;
    }

    // 2. group bookkeeping is core's job (M12); a failure here does not stop the rest
    if (e.kind === "group") await this.stage("bookkeeping", e, () => this.bookkeep(e), true);

    // 3. an answer to an open ask is consumed before anything else sees it
    if (await this.stage("asks", e, () => this.d.asks.tryConsume(e), true)) return undefined;

    // 4. observers (the bus isolates each handler)
    await this.stage("observers", e, () => this.d.events.emit(e.kind === "group" ? "group.changed" : "message.received", e), true);

    // A staff member wrote in a family's thread: they are answering, so a queued answer to an untagged question there
    // is withdrawn (vinh-scenarios §11.2).
    if (e.kind === "message" && senderIsStaff && FAMILY_THREADS.includes(cls)) this.cancelQueuedAnswers(e, "staff wrote in the thread first");

    // 5. intent
    if (e.kind !== "message" || !e.text) return undefined;
    // Money, policy, complaints and heat in a family group are for a person: the account alerts, says at most one holding
    // line, and handles nothing else in the message (vinh-conduct).
    if (isFamilyPlace(cls) && !senderIsStaff && this.conduct(e, cls, group)) return undefined;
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
    if (!meId) return;
    // Where the account may speak. In a family group it does not (Phase 0), yet a staff member who calls Vinh there
    // still gets the etiquette: the rest goes by direct message, nothing is said in front of the families.
    const voiced = replyKindsOf(settings).includes(cls);
    if (!voiced && !(isFamilyPlace(cls) && senderIsStaff)) return;
    const persona = personaOf(this.d.settings);
    // The account answers to its own names and to the persona's ("Vinh"), wherever the name stands in the message.
    const names = [...new Set([...settings.names, persona.name].map((n) => foldVi(n)).filter((n) => n !== ""))];
    const me = { id: meId, names };
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const level = relevance(e, me, group, pinned, { senderIsStaff });
    if (level === "ignore") return;
    const explicit = isExplicit(e, me);
    const tagged = e.mentions.includes(meId) || e.quote?.senderId === meId;
    const named = !tagged && namesIn(e.text ?? "", names);
    const management = cls === "control" || cls === "test";
    // The access layer: the person's rank from their Zalo id (roles, and their role in this group), never their name.
    const member = e.threadKind === "group" ? this.d.directory.memberRole?.(e.threadId, e.senderId)?.role : undefined;
    const rank = rankOf([...this.d.directory.rolesOf(e.senderId).map((r) => r.role), ...(member ? [member] : [])]);
    // The family layer works only in a group whose kind and class a person confirmed (M23).
    const mapped = group?.confirmed === true && group.classId !== undefined;
    const facts: PlaceFacts = { mapped, ownClass: mapped && this.d.directory.rolesOf(e.senderId).some((r) => r.classId === group?.classId) };
    // How the message reached the account. A tag, a reply to it or a staff DM is for it; a message with the name may be
    // (the model judges: "Vinh ơi check giúp" is, "Vinh hôm nay mưa" is the city); untagged control-room talk rarely is.
    // A DM counts only from staff (relevance says so); anyone else's DM is not answered. In a family's own private or
    // 1-1 group, a family member's untagged question is for the centre (answered later unless staff answer first).
    const familyAsk = voiced && mapped && FAMILY_THREADS.includes(cls) && !senderIsStaff && isFamilyRank(rank);
    const mode: AddressMode | undefined =
      cls === "dm" ? (level === "addressed" ? "direct" : undefined)
        : tagged ? "direct" : named ? (management || cls === "staff" ? "named" : "strict") : management ? "quiet" : familyAsk ? "family" : undefined;
    // Elsewhere an untagged message without the name is not for the account at all.
    if (level === "observe" && mode === undefined) return;

    const requester: Requester = { kind: "person", zaloId: e.senderId, threadId: e.threadId };
    // Actions for anyone (a polite refusal) answer only a message meant for the account, or someone it knows.
    const known = level === "addressed" || this.d.directory.rolesOf(e.senderId).length > 0;
    let allowed = this.d.commands.summaries(requester).filter((a) => known || !a.addressedOnly);
    // A family member in a family place is offered only what runs for them here (family tools); the rest is silence.
    if (isFamilyPlace(cls) && isFamilyRank(rank)) allowed = allowed.filter((a) => placeVerdict(rank, cls, a.reach ?? "multi", a, facts) === "run");
    // Anywhere else family tools are never theirs (the table refuses them there): unless the message is addressed to the
    // account (it then hears the refusal), they are not offered, so a stranger's untagged talk in the control group is not
    // sent to the AI just because a family tool exists.
    else if (isFamilyRank(rank) && level !== "addressed") allowed = allowed.filter((a) => a.family === undefined);
    const text = stripLeadingName(e.text ?? "", me.names);

    // "đúng" / "correct" to this person's open "Did you mean…?" in this thread runs the command it named (through the bus,
    // which checks the permission again).
    const confirmed = this.takeSuggestion(e, text, me.names);
    if (confirmed === "keep" || confirmed === "none") return;
    // The person behind the account typed here within the last minutes: they are handling this thread.
    const humanHere = this.humanActive(e.threadId);
    if (confirmed === "closed") {
      // A yes to me from someone whose own question here closed or expired within the hour: say so, once.
      if (level === "addressed" && !humanHere) {
        this.closedAt.delete(`${e.threadId}\u0000${e.senderId}`);
        this.reply(e, this.core("suggest-closed", {}), "suggest");
      }
      return;
    }
    // "Em là bot à?" said straight to the account: never answered by the automated side; a person answers it. A message
    // that only contains the name ("tin kia là tin tự động à Vinh?") is left to the model's judgement (`human`).
    // Checked before the typing bubble, so "typing…" never precedes this silence.
    if (mode === "direct" && asksIfAutomated(e.text ?? "")) {
      this.handToHuman(e, cls, group, persona.name);
      return;
    }
    // A reply is on its way to someone who wrote to the account (or said 'đúng' to its question): show the typing bubble.
    // A message that only contains the name, and untagged control-room talk, get none: most of it is answered by silence.
    let stopTyping: (() => void) | undefined;
    const startTyping = (): void => {
      // An untagged family question is answered minutes later, if at all: no bubble now.
      if (stopTyping === undefined && !humanHere && mode !== "family") stopTyping = this.d.typing?.start(e.threadId, e.threadKind) ?? (() => undefined);
    };
    if (mode === "direct" || confirmed) startTyping();
    try {
      // Without the AI, a message starting with the account's own name ("Linglot …") keeps the rules' full reply; one
      // starting with the persona's name ("Vinh …", also a city) gets at most a "Did you mean…?".
      const lead = leadingName(e.text, me.names);
      const accountLead = lead !== undefined && lead !== foldVi(persona.name);
      await this.answer({ e, text, cls, level, explicit, requester, allowed, names: me.names, confirmed, mode, humanHere, group, persona: persona.name, accountLead, startTyping, rank, voiced, facts });
    } finally {
      stopTyping?.();
    }
  }

  /**
   * True while the person behind the account typed in this thread within the last 10 minutes (a message of the
   * account's own that the outbox did not send: archive direction 'self'). The automated side then leaves the thread
   * to them.
   */
  private humanActive(threadId: string): boolean {
    const at = this.d.archive.lastTypedByAccount?.(threadId);
    return at !== undefined && this.d.clock.now().getTime() - at.getTime() <= HUMAN_WINDOW_MS;
  }

  /** Silence in the thread, and an alert so the person behind the account answers "is this automated?" themselves. */
  private handToHuman(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null, name: string): void {
    const where = cls === "dm" ? `${e.senderName || e.senderId} (tin nhắn riêng)` : (group?.name ?? e.threadId);
    const whereEn = cls === "dm" ? `${e.senderName || e.senderId} (direct message)` : (group?.name ?? e.threadId);
    this.d.log.info({ threadId: e.threadId }, "a person asked whether the account is automated; left to the human");
    this.d.events
      .emit("alert.raised", {
        level: "warn", key: `persona-question:${e.threadId}`,
        titleVi: "Có người hỏi có phải tin tự động không",
        detailVi: `Nhờ anh ${name} trả lời trực tiếp: ${where}.`,
        titleEn: "Someone asked whether the messages are automated",
        detailEn: `Please ask ${name} to answer in person: ${whereEn}.`,
      })
      .catch(() => undefined);
  }

  private async answer(o: {
    e: IncomingEvent; text: string; cls: ThreadClass; level: "addressed" | "observe"; explicit: boolean; requester: Requester; allowed: ActionSummary[];
    names: string[]; confirmed: PendingSuggestion | undefined; mode: AddressMode | undefined; humanHere: boolean; group: GroupRecord | null; persona: string;
    accountLead: boolean;
    /** Shows the typing bubble once a reply is sure to follow (a rule matched, or the AI found something to say). */
    startTyping: () => void;
    rank: Rank;
    /** The account may speak in this thread (`pipeline.replyKinds`, with the family switch). */
    voiced: boolean;
    facts: PlaceFacts;
  }): Promise<void> {
    const { e, text, cls, level, requester, allowed } = o;
    // While the person behind the account handles the thread, only a read-only command in the control group runs.
    const mayRun = (action: string): boolean => {
      if (!o.humanHere) return true;
      const a = allowed.find((x) => x.id === action);
      return cls === "control" && a?.readOnly === true && a.noConfirm === true;
    };
    const run = async (action: string, args: unknown, reason: string): Promise<void> => {
      if (!mayRun(action)) return;
      o.startTyping();
      const outcome = await this.d.commands.run({ action, args, requester, reason });
      if (!outcome.messageVi) return;
      const said = { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi };
      if (isFamilyPlace(cls)) this.familyReply(o, allowed.find((x) => x.id === action), said);
      else this.reply(e, said, "reply");
    };
    if (o.confirmed) return run(o.confirmed.action, o.confirmed.args, `suggestion confirmed by message ${e.msgId}`);

    // Typo-tolerant guessing only for a message that surely is for the account: a tag, a quote, a DM or "Linglot …".
    // "Vinh …" may be the city, so only an exact command runs before the model judges it.
    const sureAddressed = level === "addressed" && (o.mode === "direct" || o.accountLead);
    const resolver = sureAddressed ? this.d.resolver : this.d.probe;
    const intent = await resolver.resolve({ text, requester, threadKind: cls === "dm" ? "dm" : cls, allowed });
    if (intent) {
      if (this.etiquette(o, intent.action, intent.args, { command: text })) return;
      return run(intent.action, intent.args, `message ${e.msgId}`);
    }
    if (o.humanHere && cls !== "control") return;

    // No rule matched. A tag, a DM or a message starting with "Linglot" gets the rules' own reply ("Did you mean…?",
    // the closest commands, help); a message that only has the persona's name is left to the model (with the AI down
    // it gets nothing: "Vinh hôm nay mưa" is the city); anything else nothing.
    const unknown = {
      addressed: sureAddressed,
      help: (o.mode === "direct" || o.accountLead) && (o.explicit || cls === "dm"),
      names: o.names,
    };
    if (this.d.natural && o.mode !== undefined && hasContent(e.text ?? "", o.names)) {
      const handled = await this.tryNatural(e, requester, cls, allowed, o.mode, o, mayRun);
      if (handled === "fallback") o.startTyping();
      if (handled !== "fallback") return;
    }
    if (o.humanHere || isFamilyPlace(cls)) return; // no help text or "Did you mean…?" in front of families
    this.answerUnknown(e, text, allowed, unknown);
  }

  /**
   * The access table (commands/access.ts) for an action this person asked for here. True when it was handled (said
   * privately, sent to the shared group, refused or left in silence); false when it runs here as usual.
   */
  private etiquette(
    o: { e: IncomingEvent; cls: ThreadClass; allowed: ActionSummary[]; rank: Rank; voiced: boolean; group: GroupRecord | null; facts: PlaceFacts },
    action: string, args: unknown, how: { command: string | Bi; readBack?: "strict" | "ask" },
  ): boolean {
    const a = o.allowed.find((x) => x.id === action);
    const reach: Reach = a?.reach ?? "multi";
    const verdict = placeVerdict(o.rank, o.cls, reach, a ?? {}, o.facts);
    if (verdict !== "run") this.d.log.info({ action, rank: o.rank, place: o.cls, reach, verdict }, "access: not handled here");
    switch (verdict) {
      case "run":
        return false;
      case "silent":
        return true;
      case "refuse":
        // A read-only reply meant for anyone (the polite refusal itself) still answers; a family tool outside its places does not.
        if (a?.readOnly === true && a.noConfirm === true && a.family === undefined) return false;
        this.reply(o.e, this.core("access-refuse", {}), "refuse");
        return true;
      case "redirect":
        this.speak(o, this.core("access-shared", {}));
        return true;
      case "private":
        void this.goPrivate(o, action, args, a, how);
        return true;
    }
  }

  /**
   * Management asked for something in a family or class group: it is carried out, but nothing internal is said there.
   * One natural line in the group (when the account may speak in it); the result, or the read-back of a command written
   * in free words (which waits for their 'đúng' there), goes by direct message. The command runs as if typed in the
   * direct message, so its replies and any approval stay out of the group.
   */
  private async goPrivate(
    o: { e: IncomingEvent; cls: ThreadClass; voiced: boolean; group: GroupRecord | null },
    action: string, args: unknown, a: ActionSummary | undefined, how: { command: string | Bi; readBack?: "strict" | "ask" },
  ): Promise<void> {
    const { e } = o;
    const me = e.senderId;
    const reader = { audience: "staff" as ToneAudience, zaloId: me };
    const toMe = (text: Bi, kind: string): void => this.sendTo(me, "user", text, `${kind}:${e.msgId}`, reader);
    // The short line is for the group; where the account does not speak, the direct message alone says it all.
    if (o.voiced) this.speak(o, this.core("access-private", {}));
    if (how.readBack === undefined) {
      const outcome = await this.d.commands.run({ action, args, requester: { kind: "person", zaloId: me, threadId: me }, reason: `asked in ${o.cls} by message ${e.msgId}; handled privately` });
      if (outcome.messageVi) toMe({ vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "private-reply");
      return;
    }
    const key = `${me}\u0000${me}`;
    this.closedAt.delete(key);
    this.suggestions.set(key, { action, args, until: this.d.clock.now().getTime() + this.fuzzy().minutes * 60_000, ...(how.readBack === "strict" && a?.readOnly !== true ? { strict: true } : {}) });
    toMe(this.core("access-private-confirm", { group: o.group?.name ?? e.threadId, command: how.command }), "private-confirm");
  }

  /** One etiquette line to the person: in the thread when the account may speak there, else by direct message. */
  private speak(o: { e: IncomingEvent; voiced: boolean }, text: Bi): void {
    const reader = { audience: "staff" as ToneAudience, zaloId: o.e.senderId };
    if (o.voiced) this.sendTo(o.e.threadId, o.e.threadKind, text, `etiquette:${o.e.msgId}`, reader);
    else this.sendTo(o.e.senderId, "user", text, `etiquette:${o.e.msgId}`, reader);
  }

  /**
   * A family-group message a person must answer (money, policy, a complaint, heat): an alert, and at most the holding
   * line. True when the message was handed to a person this way (nothing else then handles it).
   */
  private conduct(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null): boolean {
    const text = e.text ?? "";
    const where = group?.name ?? e.threadId;
    if (asksIfAutomated(text) && (e.mentions.length > 0 || e.quote !== undefined)) {
      this.handToHuman(e, cls, group, personaOf(this.d.settings).name);
      return true;
    }
    const topic = humanTopic(text);
    if (topic === undefined) return false;
    this.holdingLine(e, cls, group, topic);
    this.d.log.info({ threadId: e.threadId }, "family message left to a person (money, complaint or heat)");
    this.d.events
      .emit("alert.raised", {
        level: "warn", key: `needs-person:${e.threadId}`,
        titleVi: "Có tin trong nhóm phụ huynh cần người trả lời",
        detailVi: `Nhóm ${where}: tin về học phí, hoàn tiền, khiếu nại hoặc lời lẽ nặng. Tài khoản không trả lời; nhờ anh chị xem và trả lời trực tiếp.`,
        titleEn: "A message in a family group needs a person",
        detailEn: `Group ${where}: a message about fees, a refund, a complaint or heated words. The account did not answer; please read it and reply in person.`,
      })
      .catch(() => undefined);
    return true;
  }

  /**
   * The holding line (setting `qa.holdingLine`): one fixed line in a family's private or 1-1 group, so silence does not
   * read as broken, for fees and policy always, and for complaints and heat only when the account spoke in the thread in
   * the last 30 minutes. Main groups stay silent. Only where the account may speak, in a confirmed group, while nobody
   * types on the account there, and once per thread a day.
   */
  private holdingLine(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null, topic: HumanTopic): void {
    if (!FAMILY_THREADS.includes(cls) || group?.confirmed !== true || group.classId === undefined) return;
    if (!replyKindsOf(this.d.settings.effective<PipelineSettings>("pipeline")).includes(cls)) return;
    if (!this.d.settings.effective<QaSettings>("qa", group.classId).holdingLine || this.humanActive(e.threadId)) return;
    const now = this.d.clock.now();
    const spoke = this.d.archive.lastSentByAccount?.(e.threadId);
    const inExchange = spoke !== undefined && now.getTime() - spoke.getTime() <= IN_EXCHANGE_MS;
    if (topic !== "fees" && topic !== "policy" && !inExchange) return;
    const p = vnParts(now);
    const member = this.d.directory.memberRole?.(e.threadId, e.senderId)?.role;
    this.sendTo(e.threadId, e.threadKind, this.core("holding-line", {}), `holding:${e.threadId}:${p.y}-${p.m}-${p.d}`, { audience: member === "hs" ? "student" : "parent", zaloId: e.senderId });
  }

  /** Withdraws the answers still waiting for this family thread (queued, or drafts in trial mode): a person answered first. */
  private cancelQueuedAnswers(e: IncomingEvent, why: string): void {
    const n = this.d.outbox.cancelWaiting?.(e.threadId, `${FAMILY_ANSWER}:`, `${why} (message ${e.msgId})`) ?? 0;
    if (n > 0) this.d.log.info({ threadId: e.threadId, cancelled: n }, `queued family answer withdrawn: ${why}`);
  }

  /**
   * An action's reply in a family place: only where the account may speak there (`pipeline.replyKinds`, the family
   * switch) and in a main, private or 1-1 group, under the action's own feature (its mode decides: a draft in trial
   * mode). An untagged family question is answered after `qa.pgAnswerAfterMinutes`, withdrawn if staff write first.
   */
  private familyReply(o: { e: IncomingEvent; cls: ThreadClass; voiced: boolean; rank: Rank; mode: AddressMode | undefined; group: GroupRecord | null }, a: ActionSummary | undefined, text: Bi): void {
    const { e } = o;
    if (!o.voiced || !(FAMILY_REPLY_KINDS as readonly ThreadClass[]).includes(o.cls)) return;
    const delayed = o.mode === "family";
    const minutes = delayed ? this.d.settings.effective<QaSettings>("qa", o.group?.classId).pgAnswerAfterMinutes : 0;
    const key = `${delayed ? FAMILY_ANSWER : "reply"}:${e.msgId}`;
    // A family member reads their own answer; a staff member's quiet request is read by the family (the default).
    const reader = isFamilyRank(o.rank) ? { reader: { audience: (o.rank === "student" ? "student" : "parent") as ToneAudience, zaloId: e.senderId } } : {};
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text: text.vi, textEn: text.en },
      {
        priority: 1, idempotencyKey: key, feature: a?.feature ?? "core-pipeline", correlationId: `msg:${e.msgId}`,
        ...(minutes > 0 ? { notBefore: new Date(this.d.clock.now().getTime() + minutes * 60_000) } : {}), ...reader,
      },
    );
  }

  /**
   * Asks the AI resolver which of this person's commands the text means. A read-only command it is sure of runs; an
   * unsure one gets "Did you mean…?"; anything that changes something is read back in its exact command form and runs
   * only on this person's 'đúng' (the same open question as "Did you mean…?", through the command bus). "fallback" when
   * the rules' own reply should follow (the AI is off or failed, or found no command in a message that came straight to
   * the account). A message that only contains the name, or untagged control-room talk, gets silence for `none`.
   */
  private async tryNatural(
    e: IncomingEvent, requester: Requester, cls: ThreadClass, allowed: ActionSummary[], mode: AddressMode,
    o: { e: IncomingEvent; cls: ThreadClass; names: string[]; persona: string; explicit: boolean; humanHere: boolean; rank: Rank; voiced: boolean; group: GroupRecord | null; facts: PlaceFacts; mode: AddressMode | undefined },
    mayRun: (action: string) => boolean,
  ): Promise<"done" | "fallback"> {
    const family = isFamilyPlace(cls);
    // Roles, and in a group the person's role there (a parent, a student): never a name or an id.
    const member = e.threadKind === "group" ? this.d.directory.memberRole?.(e.threadId, e.senderId)?.role : undefined;
    const roles = [...new Set([...this.d.directory.rolesOf(e.senderId).map((r) => r.role), ...(member ? [member] : [])])];
    // The model reads the whole message, name included: it judges whether the name is aimed at the person.
    const audience: ToneAudience = o.rank === "parent" ? "parent" : o.rank === "student" ? "student" : isFamilyPlace(cls) && o.rank === "unknown" ? "parent" : "staff";
    // Outside a class's own groups, a GV's or TA's request that names no class is about their only class.
    const ownClass = o.group?.classId === undefined ? ownClassOf(this.d.directory.rolesOf(e.senderId)) : undefined;
    const out = await this.d.natural?.resolve({
      text: (e.text ?? "").normalize("NFC"), roles, threadKind: cls, allowed, mode, persona: o.persona, startsWithName: leadingName(e.text, o.names) !== undefined,
      tone: toneFor(audience, personaOf(this.d.settings), e.senderId),
      ...(ownClass !== undefined ? { ownClass } : {}),
      // Chat only where the account speaks, outside family groups only with someone it knows (never a stranger or a bot),
      // and never while an approval or question waits for this person here: their messages are answers to it.
      chat: this.d.chat !== undefined && o.voiced && chatSettingsOf(this.d.settings).enabled && (family || o.rank !== "unknown")
        && this.d.asks.openFor?.(e.threadId, e.senderId) !== true,
    });
    // Without the AI a plain "cảm ơn Vinh" or "chào em" gets silence, never the list of commands.
    if (!out) return !family && (mode === "direct" || mode === "named") && !isSmallTalk(e.text ?? "") ? "fallback" : "done";
    if (out.kind === "none") {
      if (family) return "done";
      if (mode === "direct") return "fallback";
      // Named and judged aimed at the account ("Vinh ơi kể chuyện cười đi"): the same reply as a tagged message.
      if (out.addressed === true && !o.humanHere) this.answerUnknown(e, stripLeadingName(e.text ?? "", o.names), allowed, { addressed: true, help: true, names: o.names });
      return "done";
    }
    if (out.kind === "human") {
      this.handToHuman(e, cls, this.d.directory.group(e.threadId), o.persona);
      return "done";
    }
    if (o.humanHere && !(out.kind === "run" && mayRun(out.action))) return "done";
    if (out.kind === "chat") {
      await this.chat(e, cls, o, out.facts, audience);
      return "done";
    }
    // The access table first: the same as for a typed command; in a family group nothing else is ever said.
    if (out.kind === "run" || out.kind === "ask" || out.kind === "confirm") {
      const command = out.kind === "confirm" ? out.command : out.kind === "ask" ? out.label : stripLeadingName(e.text ?? "", o.names);
      const readBack = out.kind === "confirm" ? ("strict" as const) : out.kind === "ask" ? ("ask" as const) : undefined;
      if (this.etiquette({ ...o, allowed }, out.action, out.args, { command, ...(readBack ? { readBack } : {}) })) return "done";
    }
    if (family) {
      // It runs here: a sure family tool, or a staff member's quiet request in their own class's thread (no read-back).
      // Anything unsure is left alone: no "Did you mean…?" or read-back is ever said in front of families.
      if (out.kind !== "run" && out.kind !== "confirm") return "done";
      const a = allowed.find((x) => x.id === out.action);
      if (out.kind === "confirm" && (a?.quietInThread !== true || isFamilyRank(o.rank))) return "done";
      if (!mayRun(out.action)) return "done";
      const outcome = await this.d.commands.run({ action: out.action, args: out.args, requester, reason: `natural-language message ${e.msgId} in a family place` });
      if (outcome.messageVi) this.familyReply(o, a, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi });
      return "done";
    }
    const key = `${e.threadId}\u0000${e.senderId}`;
    const askOpen = this.d.asks.openFor?.(e.threadId, e.senderId) === true;
    const remember = (action: string, args: unknown, strict = false): void => {
      this.closedAt.delete(key);
      this.suggestions.set(key, { action, args, until: this.d.clock.now().getTime() + this.fuzzy().minutes * 60_000, ...(strict ? { strict } : {}) });
    };
    switch (out.kind) {
      case "run": {
        const outcome = await this.d.commands.run({ action: out.action, args: out.args, requester, reason: `natural-language message ${e.msgId}` });
        if (outcome.messageVi) this.reply(e, { vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi }, "reply");
        return "done";
      }
      case "ask":
        if (askOpen) this.reply(e, this.core("suggest-type", { label: out.label, example: out.example }), "suggest");
        else {
          remember(out.action, out.args);
          this.reply(e, this.core("suggest-run", { label: out.label }), "suggest");
        }
        return "done";
      case "confirm":
        if (askOpen) this.reply(e, this.core("suggest-type", { label: out.label, example: out.command }), "suggest");
        else {
          remember(out.action, out.args, true);
          this.reply(e, this.core("suggest-confirm", { command: out.command }), "suggest");
        }
        return "done";
      case "type":
        this.reply(e, this.core("suggest-type", { label: out.label, example: out.example }), "suggest");
        return "done";
      case "clarify":
        this.answerUnknown(e, stripLeadingName(e.text ?? "", o.names), allowed, { addressed: true, help: true, names: o.names });
        return "done";
    }
  }

  /**
   * Casual conversation with Vinh (vinh-conduct §5). Silent unless every guard holds: chat on, a thread the account
   * speaks in, nobody behind the account typing here, a message that could go out now (not "dừng gửi", not quiet hours
   * toward families, on the allow-list), nothing a person must answer (money, complaints, heat), a person the account
   * knows outside family groups (never another bot or a stranger), and this thread's cooldown and daily cap. A question
   * that needs facts or a decision gets "I'll check and get back to you" and an alert for a person; the writer's reply
   * is screened in code (screenChatReply) before it is sent.
   */
  private async chat(
    e: IncomingEvent, cls: ThreadClass, o: { voiced: boolean; humanHere: boolean; rank: Rank; persona: string; group: GroupRecord | null },
    facts: boolean, audience: ToneAudience,
  ): Promise<void> {
    const s = chatSettingsOf(this.d.settings);
    const text = (e.text ?? "").normalize("NFC");
    const quiet = (why: string): void => this.d.log.info({ threadId: e.threadId, why }, "chat: no reply");
    if (!this.d.chat || !s.enabled || !o.voiced || o.humanHere) return quiet("off or not here");
    if (needsHuman(text)) return quiet("needs a person");
    if (o.rank === "unknown" && !isFamilyPlace(cls)) return quiet("unknown sender");
    if (this.d.speakable && !this.d.speakable(e.threadId, e.threadKind)) return quiet("cannot speak now");
    const now = this.d.clock.now();
    // One daily cap per place: `qa.chatPerDay` in a family group (per class), `chat.dailyPerThread` everywhere else.
    const limits = isFamilyPlace(cls) ? { cooldownSeconds: s.cooldownSeconds, dailyPerThread: this.d.settings.effective<QaSettings>("qa", o.group?.classId).chatPerDay } : s;
    if (!this.chatLimit.may(e.threadId, now, limits)) return quiet("cooldown or daily cap");
    const lang = looksEnglish(text) ? "en" : "vi";
    const persona = personaOf(this.d.settings);
    let draft: ChatDraft = { kind: "check" };
    if (!facts) {
      draft = await this.d.chat.write({
        text, audience, tone: toneFor(audience, persona, e.senderId), persona: persona.name, lang,
        history: this.chatMemory.recent(e.threadId), maxChars: s.maxChars,
      });
    }
    if (draft.kind === "silent") return quiet(draft.why);
    // The person may have taken over, or a reply gone out, while the writer worked.
    if (this.humanActive(e.threadId) || !this.chatLimit.may(e.threadId, this.d.clock.now(), limits)) return quiet("overtaken");
    const reply = draft.kind === "reply" ? draft.text : this.core("chat-check", {})[lang];
    this.chatLimit.note(e.threadId, this.d.clock.now());
    this.chatMemory.add(e.threadId, { from: "person", text });
    this.chatMemory.add(e.threadId, { from: "me", text: reply });
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text: reply },
      { priority: 1, idempotencyKey: `chat:${e.msgId}`, feature: "core-pipeline", correlationId: `msg:${e.msgId}`, reader: { audience, zaloId: e.senderId } },
    );
    this.d.log.info({ threadId: e.threadId, outcome: draft.kind }, "chat: replied");
    if (draft.kind === "check") this.handToCheck(e, cls, o.group, o.persona);
  }

  /** A question Vinh answered with "I'll check": an info alert so a person follows up. Never the message text. */
  private handToCheck(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null, name: string): void {
    const where = cls === "dm" ? `${e.senderName || e.senderId} (tin nhắn riêng)` : `${group?.name ?? e.threadId}, ${e.senderName || e.senderId}`;
    const whereEn = cls === "dm" ? `${e.senderName || e.senderId} (direct message)` : `${group?.name ?? e.threadId}, ${e.senderName || e.senderId}`;
    this.d.events
      .emit("alert.raised", {
        level: "info", key: `chat-check:${e.threadId}:${e.msgId}`,
        titleVi: `${name} đã hẹn kiểm tra rồi báo lại`,
        detailVi: `Có người hỏi một việc ${name} chưa có thông tin (lịch, học phí, điểm, ngày…): ${where}. Nhờ anh chị xem tin và trả lời giúp.`,
        titleEn: `${name} promised to check and reply`,
        detailEn: `Someone asked about something ${name} has no information on (a schedule, a fee, a grade, a date…): ${whereEn}. Please read the message and answer.`,
      })
      .catch(() => undefined);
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
    const pending = this.suggestions.get(key);
    if (!isYesAnswer(text, names, pending?.strict === true && pending.until > this.d.clock.now().getTime())) {
      const open = pending;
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

  /** A reply in the thread of `e`. Never in a group families read: there only the etiquette lines (`speak`) are said. */
  private reply(e: IncomingEvent, text: Bi, kind: string): void {
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    if (isFamilyPlace(threadClassOf(e, group, this.d.pinned()))) return;
    this.sendTo(e.threadId, e.threadKind, text, kind === "reply" ? `reply:${e.msgId}` : `${kind}:${e.msgId}`);
  }

  private sendTo(threadId: string, threadKind: "user" | "group", text: Bi, key: string, reader?: { audience: ToneAudience; zaloId: string }): void {
    this.d.outbox.enqueue(
      { threadId, threadKind, text: text.vi, textEn: text.en },
      { priority: 1, idempotencyKey: key, feature: "core-pipeline", correlationId: `msg:${key.slice(key.indexOf(":") + 1)}`, ...(reader ? { reader } : {}) },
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
