import { fileURLToPath } from "node:url";
import type { Clock } from "../time/clock.js";
import type { Archive } from "../archive/archive.js";
import type { AttachmentRef, IncomingEvent, OutgoingMessage } from "../channel/channel.js";
import type { CommandBus } from "../commands/bus.js";
import type { IntentInfo } from "../commands/intent.js";
import type { ActionInfo, ActionSummary, Mode } from "../commands/types.js";
import { isFamilyPlace, isFamilyRank, ownClassOf, placeVerdict, rankOf, type PlaceFacts, type Rank } from "../commands/access.js";
import { familySheet, OUTSIDER_SHEET } from "../conversation/capabilities.js";
import { Addressees, tagsHim, toAll } from "../conversation/addressee.js";
import { attachmentNote, HISTORY_LINES, photosOf, ThreadMemory, type Line } from "../conversation/memory.js";
import { cameByLink } from "../media/links.js";
import { NO_NOTEBOOK, type NotebookPort } from "../conversation/notebook.js";
import { inOne } from "../conversation/one-line.js";
import { conversationSettingsOf, HourlyCap } from "../conversation/settings.js";
import type { Tool } from "../conversation/tools.js";
import type { Conversation, Made, TurnInput, TurnOutcome } from "../conversation/turn.js";
import { hasContent, isSmallTalk, isYesAnswer, looksEnglish } from "../conversation/words.js";
import { isYesReaction } from "../workflows/ask.js";
import { humanTopic, type HumanTopic } from "./conduct.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Requester } from "../commands/types.js";
import type { Directory, GroupRecord } from "../directory/directory.js";
import type { CoreEvents } from "../events/types.js";
import type { EventBus } from "../events/bus.js";
import { loadTemplates, renderTemplate } from "../features/templates.js";
import { langOf, pickText, type Bi } from "../i18n/lang.js";
import { fillPersona, personaOf, type PersonaSettings, type ToneAudience } from "../i18n/persona.js";
import type { MediaPort } from "../media/store.js";
import { currentCorrelationId, newCorrelationId, withCorrelation } from "../log/correlation.js";
import { lateCorrelation } from "./late.js";
import { wasTaken } from "./taken.js";
import type { Logger } from "../log/logger.js";
import type { EnqueueOptions, EnqueueResult } from "../outbox/outbox.js";
import type { OutboxSettings } from "../outbox/settings.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { vnParts } from "../time/vn-time.js";
import { TIMED_OUT, within } from "../time/within.js";
import { FAMILY_REPLY_KINDS, mayAnswerIn, type ArchiveSettings, type PipelineSettings, type QaSettings } from "./settings.js";
import { leadingName, relevance, stripLeadingName, threadClassOf, type Pinned, type ThreadClass } from "./relevance.js";

type PipelineDeps = {
  archive: Pick<Archive, "record"> & Partial<Pick<Archive, "lastTypedByAccount" | "lastSentByAccount" | "recent" | "elsewhere" | "sendingOf">>;
  /** `memberRole` (optional): a person's role in a family group (parent, student), for the access table. */
  directory: Pick<Directory, "group" | "upsertGroup" | "setGroupActive" | "rolesOf"> & Partial<Pick<Directory, "memberRole" | "voiceOn" | "groupsOfClass">>;
  events: Pick<EventBus<CoreEvents>, "emit">;
  /** Answers an open ask before observers and intents see the message. */
  asks: {
    /** `askedAt`: since when he waits here for a yes of his own; a bare yes or no is for that, not for an approval from before. */
    tryConsume(e: IncomingEvent, askedAt?: Date): boolean;
    /** An approval this message is about whose answer is no plain yes or no, and how it is carried out once judged a yes. */
    unsettled?(e: IncomingEvent, toHim: boolean): { id: string; code: string; asked: string } | undefined;
    settle?(id: string, e: IncomingEvent): void;
  };
  commands: Pick<CommandBus, "run" | "summaries">;
  /**
   * `cancelWaiting` (optional) withdraws a queued answer to a family when staff, or the person on the account, wrote in
   * the thread first; `waitingTexts` (optional) are those answers, so he does not write them twice; `mayBeOwnSend` (optional) tells the echo of an outbox send from a message typed by hand.
   */
  outbox: {
    enqueue(m: OutgoingMessage, o: EnqueueOptions): EnqueueResult;
    cancelWaiting?(threadId: string, keyPrefix: string, reason: string): number;
    waitingTexts?(threadId: string, keyPrefix: string): string[];
    mayBeOwnSend?(threadId: string, msgId: string): boolean;
    /** A question sent as him from the dashboard still waits for its answer in this thread. */
    pageQuestionOpen?(threadId: string, since: Date): boolean;
    /** What people sent as him from the dashboard since then, newest first. */
    sentFromDashboard?(since: Date): { threadId: string; at: Date; text: string }[];
    /** What went out into this thread since then, the oldest first. */
    sentInto?(threadId: string, since: Date): { at: Date; text: string; unseen: boolean }[];
    /** The features that wrote into this thread since then. */
    featuresIn?(threadId: string, since: Date): string[];
    /** Is this the last thing he said in the thread? */
    isLastSaid?(threadId: string, msgId: string): boolean;
    /** What features already queued for the thread in answer to the message with this correlation id. */
    saidFor?(correlationId: string, threadId: string): string[];
  };
  settings: Pick<SettingsRegistry, "effective">;
  /** The bot's own Zalo id (the channel's account). */
  meId: () => string | undefined;
  pinned: () => Pinned;
  /** The conversation (conversation/turn.ts), which reads every message for the account. */
  conversation?: Pick<Conversation, "turn" | "enabled">;
  /** What the conversation reads about an action: the bus's `info` and its name. */
  describe?: { action(id: string): ActionInfo | undefined; intent(id: string): IntentInfo | undefined };
  /** The truthful sheet of what works now (conversation/capabilities.ts); its live state only for someone with a role. */
  capabilities?: (o: { state: boolean }) => string;
  /** What he keeps between conversations (conversation/notebook.ts). Default: nothing. */
  notebook?: NotebookPort;
  /** Photos of messages, downloaded once (media/store.ts). Without it photos are only mentioned. */
  media?: MediaPort;
  /** Draws the first pages of a PDF as pictures (`PackDef.conversation.pages`). Without it a PDF is only mentioned. */
  pages?: (file: { path: string; mime: string }, now: Date) => Promise<{ images: string[]; pages: number; problem?: string; book?: boolean }>;
  /** The mode of a feature: an answer to a family built from a feature's tool follows that feature's mode. */
  modeOf?: (feature: string) => Mode;
  /** False while what he would say in this family's group is only drafted (he has not been started yet): nobody is alerted about it. */
  speaksTo?: (threadId: string) => boolean;
  /**
   * Zalo's typing bubble while a reply to someone who addressed Linglot is prepared (the AI wait above all). Best effort:
   * the indicator never throws. Without it nothing is shown.
   */
  typing?: { start(threadId: string, threadKind: "user" | "group"): () => void };
  /**
   * Could a reply to this thread go out now (the dispatcher's `speakable`: not held, not stopped by "dừng gửi" except in
   * the control group and staff DMs, on the test allow-list, not quiet hours toward families)? A conversation is answered
   * now or not at all, never queued for later. Without it: yes.
   */
  speakable?: (threadId: string, threadKind: "user" | "group") => boolean;
  /** How long a question of his waits for its yes (setting scope `commands`). */
  waitMinutes?: () => number;
  /** The core's templates folder (the bundle's `assets/templates`); default: this package's folder. */
  templatesDir?: string;
  /** Overrides `pipeline.burstWaitMs` without storing a settings override (used by tests on FakeClock). */
  burstWaitMs?: number;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn" | "error">;
};

const HELP_DIR = fileURLToPath(new URL("../../templates/", import.meta.url));

/** One of the core's own templates (`packages/core/templates/<lang>/<name>.md`), Vietnamese-first with optional English. */
export function renderCore(name: string, data: Record<string, unknown>, templatesDir: string = HELP_DIR): Bi {
  const all = loadTemplates(templatesDir);
  const viTpl = all.find((x) => x.name === name && x.lang === "vi");
  if (!viTpl) throw new Error(`Template vi/${name} is missing`);
  const vi = renderTemplate(viTpl.source, data, "vi").trim();
  const enTpl = all.find((x) => x.name === name && x.lang === "en");
  return { vi, en: enTpl ? renderTemplate(enTpl.source, data, "en").trim() : vi };
}

/** A message from the person he last answered here, this soon after, continues the conversation without a tag. */
const FOLLOW_UP_MS = 5 * 60_000;
/** His tag alone, this soon behind his answer to the same person, belongs to what he has answered. */
const JUST_ANSWERED_MS = 60_000;
/** At most this many pictures go with one answer, photos and drawn PDF pages together. */
const MAX_IMAGES = 20;
/** At most this many photos or files go to a tool that works on them. */
const MAX_PIECE = 10;
/** What he wrote so long ago may still be answered: the tools for it are on the table (ActionDef.answersUs). */
const ANSWERED_WITHIN_MS = 24 * 3_600_000;
/** A message read back after a gap that is older than this is late: recorded, never answered. */
const LATE_MS = 5 * 60_000;
/** A colleague who tagged him this shortly before he came back still gets the answer. */
const LATE_STAFF_MS = 2 * 3_600_000;
/** A late message; `answered`: somebody of the centre wrote after it. */
type Late = { answered: boolean };
/** How far back the earlier lines of a thread go. */
const HISTORY_MS = 12 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** How long what he posted in the class's main group is news to its teachers. */
const POSTS_MS = 3 * 3_600_000;
/** What he is told when a family's message went to a person: he only says so. */
const PASSED_ON =
  "Việc này người của trung tâm trả lời, không phải em, và em đã báo cô phụ trách rồi. Chỉ nói một hai câu: em nhận được tin, đã báo cô phụ trách, cô sẽ trả lời trực tiếp. Không giải thích, không cãi, không hứa gì thêm.";
/** After a person typed by hand on the account in a family's thread, the automated side keeps out of it this long. */
const HUMAN_WINDOW_MS = 10 * 60_000;
/** The account spoke in a thread this recently: it is in the exchange, so heat there gets the holding line. */
const IN_EXCHANGE_MS = 30 * 60_000;
/** Idempotency key prefix of an answer to an untagged family question, queued and withdrawn when staff answer first. */
const FAMILY_ANSWER = "family-answer";
/** Key of an answer that says something is missing, held back for the photo that may be on its way. */
const PHOTO_WAIT = "photo-wait";
/** The thread classes of a family's own threads, where untagged questions are for the centre. */
const FAMILY_THREADS: readonly ThreadClass[] = ["private", "one_to_one"];

/** "cậu Vinh", "chú Vinh", "bác Vinh": a person with his name; nobody speaks to him like that ("thầy", "anh" and "em" they do). */
const NAMESAKE = /(?<![\p{L}\p{N}])(?:cậu|chú|bác|ông|dượng|cụ)\s+(?=\p{L})/giu;

/**
 * True when one of the names stands as a whole word anywhere in the text (folded: "vinh", "Vịnh" are not told apart), and is not
 * somebody else's.
 */
export function namesIn(text: string, names: string[]): boolean {
  const own = text.normalize("NFC").replace(NAMESAKE, "namesake");
  const words = new Set(foldVi(own).split(/[^\p{L}\p{N}]+/u));
  return names.some((n) => n !== "" && (n.includes(" ") ? ` ${foldVi(own).replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${n} `) : words.has(n)));
}

/** "Vinh ơi …", "Vinh à", "Vinh, …", "Vinh giúp cô …": the name is a call, not the city. */
function callsByName(text: string, name: string): boolean {
  const rest = foldVi(text).replace(/^@/u, "").slice(name.length);
  return rest.trim() === "" || /^\s*[,!:?]/u.test(rest) || /^\s+(oi|a|giup|cho|gui|nhan|xem|check|cham|co the|em|can|please)\b/u.test(rest);
}

/** A question or a call for help (folded). */
const ASKS = /\?|\b(?:sao|the nao|giup|cach nao|nhu nao|hoi|help|how)\b/u;

/** An advert: a stranger's message with a link and no question is left alone. */
const LINK = /(https?:\/\/|www\.)/iu;

const WAIT_MINUTES = 10;

/** "#lỗi …": a colleague says he did something wrong. Told by the word alone, so it is heard also when the AI is not there. */
const FAULT = /(?:^|\s)#\s?loi(?![\p{L}\p{N}])/u;

/** Pictures the vision models take as they are; the media store turned the other photo formats into these. */
const SEEN_AS_IS = /^image\/(?:jpeg|png|webp|gif)$/u;

/** He asked for a picture or a file ("gửi lại giúp em nhé", "chụp ảnh rõ"): one that comes on its own is his answer. */
const WANTS_FILE = /\b(?:gui (?:lai|anh|file|tep|bai|vao|giup|cho|em)|chup)\b/u;

/**
 * A command waiting for its yes since `at`, by thread and sender. `interrupted`: someone else wrote in the thread since, so a bare
 * "ok" may be meant for them and only an explicit yes counts. `aside`: they wrote about something else since, so whether a later
 * message is its yes is his to judge, with that talk before him.
 */
type PendingCommand = { asked: string; action: string; args: unknown; /** The same command for others his question names. */ also?: unknown[]; at: number; until: number; aside?: boolean; interrupted?: boolean; interruptedBy?: string; /** Whose command it is, when a colleague answers for them. */ by?: string; /** An approval (workflows/ask.ts) instead of a command. */ approval?: string };

/** The key of what is kept per person in a thread. */
const keyOf = (threadId: string, senderId: string): string => `${threadId}\u0000${senderId}`;

/** How a message reached the account: straight to it, by a name that may mean the city, after his own answer, or as a family's question. */
type AddressMode = "direct" | "named" | "followup" | "family";
type Target = { id: string; kind: "user" | "group" };

const threadOf = (e: IncomingEvent): Target => ({ id: e.threadId, kind: e.threadKind });
/** Where the answer goes: the thread, or (a staff member writing in front of families) a direct message. */
const answerPlace = (e: IncomingEvent, privately: boolean): Target => (privately ? { id: e.senderId, kind: "user" } : threadOf(e));

/** Everything the steps after the address check need about one message. */
type Asked = {
  /** Said to the room, not to him: he speaks up only when he has something to do or to look up for it. */
  overheard?: boolean;
  /** Overheard, and the first line after one of his own in a teachers' group. */
  afterHim?: boolean;
  /** The last line here is his answer to this person, and fresh. */
  answered?: boolean;
  /** A feature answers this message itself; what it already said. */
  taken?: string[];
  /** What he had asked this person to agree to, still open when they wrote this. */
  offered?: PendingCommand;
  /** What is left of a message whose yes is already done: he answers only that. */
  rest?: string;
  e: IncomingEvent; text: string; cls: ThreadClass; mode: AddressMode | undefined; requester: Requester; allowed: ActionSummary[];
  names: string[]; persona: PersonaSettings; group: GroupRecord | null; rank: Rank; facts: PlaceFacts;
  /** The account may speak in this thread (`mayAnswerIn`). */
  voiced: boolean;
  /**
   * Someone without any role: an `outsider` (a direct message, or a group nobody confirmed) hears nothing of the centre; a
   * `guest` (a member of the control, test or a confirmed staff or teacher group) talks normally, without memories, figures or tools.
   */
  stranger?: "outsider" | "guest";
  /** Surely for the account ("Vinh ơi …", a tag, a DM): a failure is said, never left in silence. */
  called: boolean;
  lang: "vi" | "en";
  startTyping: () => void;
};

const ROLE_VI: Record<Rank, string> = {
  admin: "người quản trị hệ thống", bql: "ban quản lý", chuyen_mon: "chuyên môn", gv: "giáo viên", ta: "trợ giảng", staff: "nhân viên", parent: "phụ huynh", student: "học viên", unknown: "chưa rõ là ai",
};
/** How long what somebody wrote in another chat goes with them, and so many lines of it; only into chats that no family reads. */
const ELSEWHERE_MS = 10 * 60_000;
const ELSEWHERE_LINES = 4;
const AMONG_COLLEAGUES: readonly ThreadClass[] = ["dm", "control", "test", "staff", "teachers"];

const PLACE_VI: Record<ThreadClass, string> = {
  dm: "tin nhắn riêng", control: "nhóm điều hành của ban quản lý", test: "nhóm thử nghiệm (người trong trung tâm thử em ở đây)", staff: "nhóm giáo viên cả trung tâm", teachers: "nhóm giáo viên của một lớp (giáo viên chính, trợ giảng)", main: "nhóm chính của lớp (cả lớp đọc được)",
  private: "nhóm riêng của một học viên và gia đình", one_to_one: "nhóm 1-1 của một học viên", unknown: "nhóm chưa rõ loại",
};

/** Every incoming event enters the bot here. */
export class Pipeline {
  constructor(private readonly d: PipelineDeps) {}

  private readonly inflight = new Set<Promise<void>>();
  /** Commands waiting for their yes. Short-lived, so kept in memory: a restart forgets them. */
  private readonly pending = new Map<string, PendingCommand>();
  /** Where he said that the AI is away, and on which day. */
  private readonly saidAway = new Map<string, string>();
  /** The last messages and photos of each thread the account speaks in, in memory. */
  private readonly memory = new ThreadMemory();
  private readonly cap = new HourlyCap();
  /** Whom he last answered in each thread, when, and whether he asked something back. */
  private readonly addressees = new Addressees();
  private readonly lastAnswer = new Map<string, { to: string; at: number; asked: boolean; wants: boolean }>();
  /** The turn now being prepared for a person in a thread: a newer message of theirs replaces it, so a burst gets one answer. */
  private readonly turns = new Map<string, { id: number; mode: AddressMode; recorded: boolean; texts: string[]; cancelWait?: () => void }>();
  private turnId = 0;

  /**
   * Resolves when every event handed to `handle` so far has finished (archive through answer), or after `maxMs`
   * (default 10 s) on the injected clock, whichever comes first. True when everything finished. For shutdown.
   */
  async idle(maxMs = 10_000): Promise<boolean> {
    if (this.inflight.size === 0) return true;
    const drained = (async (): Promise<void> => {
      while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
    })();
    return (await within(this.d.clock, maxMs, drained)) !== TIMED_OUT;
  }

  /** Never throws: a failure is logged, raised as an alert and the event is dropped. */
  handle(e: IncomingEvent): Promise<void> {
    return this.follow(e);
  }

  /**
   * What was written in one chat while the bot was away, oldest first. What is already archived is not taken again. The
   * features record all of it; only a message of the last minutes, or a colleague's recent one for him, is answered.
   */
  async catchUp(events: IncomingEvent[]): Promise<void> {
    const meId = this.d.meId();
    const now = this.d.clock.now().getTime();
    const lastWord = events.findLastIndex((e) => e.fromSelf === true || this.isStaff(e.senderId));
    await Promise.all(events.map((e, i) => {
      const age = now - e.at.getTime();
      const forHim = meId !== undefined && (e.threadKind === "user" || tagsHim(e, meId)) && this.isStaff(e.senderId);
      return this.follow(e, age > (forHim ? LATE_STAFF_MS : LATE_MS) ? { answered: i < lastWord } : undefined);
    }));
  }

  private follow(e: IncomingEvent, late?: Late): Promise<void> {
    const p = this.process(e, late);
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
    return p;
  }

  private process(e: IncomingEvent, late?: Late): Promise<void> {
    return withCorrelation(late ? lateCorrelation(e.threadId) : newCorrelationId(), async () => {
      // Archive, bookkeeping, asks and observers run one event at a time, in arrival order, so a rename is
      // applied before the member change that follows it. The answer is prepared outside the queue.
      const front = this.tail.then(() => this.stage("pipeline", e, () => this.run(e, late)));
      this.tail = front.then(() => undefined);
      const answer = await front;
      if (answer) await this.stage("intent", e, answer);
    });
  }

  private tail: Promise<void> = Promise.resolve();

  /** Everything up to the observers. Returns the answering step to run next, if there is one. */
  private async run(e: IncomingEvent, late?: Late): Promise<(() => Promise<void>) | undefined> {
    const pinned = this.d.pinned();
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const senderIsStaff = this.isStaff(e.senderId);
    const cls = threadClassOf(e, group, pinned);

    // 1. archive; a replay stops here (and so does a failure: nothing downstream may act on an unrecorded event)
    const fresh = await this.stage("archive", e, () => this.d.archive.record(e, { storeText: this.storeText(cls, group, senderIsStaff) }), true);
    if (!fresh) return undefined;
    // The bot's own typing on its account goes no further. A message the person on the account typed by hand in
    // a family's thread is an answer, though: a queued answer to an untagged question there is withdrawn, as when staff
    // write first (prefer losing a message to sending a duplicate). An echo of an outbox send is not.
    if (e.fromSelf) {
      if (e.kind === "message" && FAMILY_THREADS.includes(cls) && !this.d.outbox.mayBeOwnSend?.(e.threadId, e.msgId)) {
        this.cancelQueuedAnswers(e, "the person on the account answered by hand first");
      }
      return undefined;
    }

    // 2. group bookkeeping is core's job; a failure here does not stop the rest
    if (e.kind === "group") await this.stage("bookkeeping", e, () => this.bookkeep(e), true);

    if (e.kind === "message") this.listen(e, cls);

    // 3. an answer to an open ask is consumed before anything else sees it (a late one approves nothing: it is hours old)
    if (!late && await this.stage("asks", e, () => this.d.asks.tryConsume(e, this.askedAt(e.threadId)), true)) return undefined;

    // 4. observers (the bus isolates each handler)
    await this.stage("observers", e, () => this.d.events.emit(e.kind === "group" ? "group.changed" : "message.received", e), true);

    if (e.kind === "message" && !senderIsStaff && FAMILY_THREADS.includes(cls) && photosOf(e).length > 0) this.d.outbox.cancelWaiting?.(e.threadId, `${PHOTO_WAIT}:`, `the photo came (message ${e.msgId})`);

    // A staff member wrote in a family's thread: they are answering, so a queued answer to an untagged question there
    // is withdrawn.
    if (e.kind === "message" && senderIsStaff && FAMILY_THREADS.includes(cls)) this.cancelQueuedAnswers(e, "staff wrote in the thread first");

    if (late) {
      wasTaken();
      // Money, complaints and heat still go to a person, unless one has answered since. Other questions: the hand-off's watch.
      if (!late.answered && e.kind === "message" && isFamilyPlace(cls) && !senderIsStaff) this.conduct(e, group);
      return undefined;
    }

    // A heart or 👍 on what he just offered, from the person he offered it to or a colleague who may decide it too, is their yes.
    if (e.kind === "reaction" && isYesReaction(e.reaction?.emoji)) {
      const target = e.reaction?.targetMsgId ?? "";
      const meId = this.d.meId();
      if (meId === undefined || !this.mayAgree(e, cls) || this.d.outbox.isLastSaid?.(e.threadId, target) !== true) return undefined;
      return () => this.respond({ ...e, kind: "message", text: "ừ", quote: { senderId: meId, msgId: target } }, cls, senderIsStaff, pinned);
    }

    // 5. the answer
    if (e.kind !== "message" || (!e.text && photosOf(e).length === 0)) return undefined;
    // Money, policy, complaints and heat in a family group are for a person: the account alerts, says at most one line
    // that it was passed on, and handles nothing else in the message.
    const topic = isFamilyPlace(cls) && !senderIsStaff ? this.conduct(e, group) : undefined;
    if (topic !== undefined) return () => this.holdingLine(e, cls, group, topic);
    const id = currentCorrelationId();
    const said = id === undefined ? [] : (this.d.outbox.saidFor?.(id, e.threadId) ?? []);
    const taken = wasTaken() || said.length > 0 ? { said } : undefined;
    return () => this.respond(e, cls, senderIsStaff, pinned, taken);
  }

  /**
   * Runs one stage. A failure is logged and raised as an alert (deduped by key); the stage then yields undefined.
   * A `timed` stage that outlives `pipeline.stageTimeoutMs` is abandoned the same way (key `pipeline-timeout:<stage>`),
   * so a hanging observer cannot block the queue.
   */
  private async stage<T>(name: string, e: IncomingEvent, fn: () => T | Promise<T>, timed = false): Promise<T | undefined> {
    const raise = (key: string, detailVi: string, detailEn: string): void => this.warn(key, "Lỗi khi xử lý tin nhắn", detailVi, "Error while handling a message", detailEn);
    try {
      const work = Promise.resolve().then(fn);
      if (!timed) return await work;
      const ms = this.d.settings.effective<PipelineSettings>("pipeline").stageTimeoutMs;
      const result = await within(this.d.clock, ms, work);
      if (result !== TIMED_OUT) return result;
      this.d.log.error({ stage: name, msgId: e.msgId, threadId: e.threadId, ms }, "pipeline stage timed out");
      raise(`pipeline-timeout:${name}`, `Bước "${name}" không phản hồi sau ${Math.round(ms / 1000)} giây và đã bị bỏ qua.`, `Step "${name}" did not answer within ${Math.round(ms / 1000)} seconds and was skipped.`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.d.log.error({ stage: name, msgId: e.msgId, threadId: e.threadId, err: detail }, "pipeline stage failed");
      raise(`pipeline-error:${name}`, `Bước "${name}" gặp lỗi: ${detail}`, `Step "${name}" failed: ${detail}`);
    }
    return undefined;
  }

  /** A warning, not awaited: a hanging alert handler blocks nothing. */
  private warn(key: string, titleVi: string, detailVi: string, titleEn: string, detailEn: string): void {
    this.d.events.emit("alert.raised", { level: "warn", key, titleVi, detailVi, titleEn, detailEn }).catch(() => undefined);
  }

  /** Keeps what the conversation needs of a message, and marks the commands of others that now have talk in between. */
  private listen(e: IncomingEvent, cls: ThreadClass): void {
    const own = keyOf(e.threadId, e.senderId);
    for (const [k, p] of this.pending) if (k !== own && k.startsWith(`${e.threadId}\u0000`)) Object.assign(p, { interrupted: true, interruptedBy: p.interruptedBy ?? e.msgId });
    // Only where the account speaks: nothing of other threads is kept, not even in memory.
    if (mayAnswerIn(cls, e.threadId, this.d.settings.effective<PipelineSettings>("pipeline"), this.d.directory)) this.memory.hear(e, this.d.meId());
    else if (isFamilyPlace(cls)) this.memory.see(e, this.d.meId()); // a colleague may ask him to mark it
  }

  /** When he asked the newest question here that still waits for its yes, whoever it was put to. */
  private askedAt(threadId: string): Date | undefined {
    const now = this.d.clock.now().getTime();
    const at = Math.max(0, ...[...this.pending].filter(([k, p]) => k.startsWith(keyOf(threadId, "")) && p.until > now).map(([, p]) => p.at));
    return at === 0 ? undefined : new Date(at);
  }

  private async respond(e: IncomingEvent, cls: ThreadClass, senderIsStaff: boolean, pinned: Pinned, taken?: { said: string[] }): Promise<void> {
    const meId = this.d.meId();
    const settings = this.d.settings.effective<PipelineSettings>("pipeline");
    if (!meId) return;
    // Where the account may speak. In a family group it does not by default, yet a staff member who calls Vinh there is
    // still served, by direct message: nothing is said in front of the families.
    const voiced = mayAnswerIn(cls, e.threadId, settings, this.d.directory);
    if (!voiced && !(isFamilyPlace(cls) && senderIsStaff)) return;
    const persona = personaOf(this.d.settings);
    // The account answers to its own names and to the persona's ("Vinh"), wherever the name stands in the message.
    const names = [...new Set([...settings.names, persona.name].map((n) => foldVi(n)).filter((n) => n !== ""))];
    const me = { id: meId, names };
    const group = e.threadKind === "group" ? this.d.directory.group(e.threadId) : null;
    const level = relevance(e, me, group, pinned, { senderIsStaff });
    if (level === "ignore") return;
    const tagged = tagsHim(e, meId);
    // With somebody else tagged, his name is only talked about, unless he is called as well ("Vinh ơi").
    const others = e.mentions.some((id) => id !== meId && id !== "all");
    const named = !tagged && namesIn(e.text ?? "", names) && (!others || names.some((n) => new RegExp(`(?<!\\p{L})${n.replace(/[^\p{L}\p{N} ]/gu, "")}\\s+(?:oi|a|giup)(?!\\p{L})`, "u").test(foldVi((e.text ?? "").normalize("NFC").replace(NAMESAKE, "namesake")))));
    const internal = cls === "control" || cls === "test" || cls === "teachers";
    // The person's rank from their Zalo id (roles, and their role in this group), never their name.
    const member = e.threadKind === "group" ? this.d.directory.memberRole?.(e.threadId, e.senderId)?.role : undefined;
    const rank = rankOf([...this.d.directory.rolesOf(e.senderId).map((r) => r.role), ...(member ? [member] : [])]);
    // The family layer works only in a group whose kind and class a person confirmed.
    const mapped = group?.confirmed === true && group.classId !== undefined;
    const facts: PlaceFacts = { mapped, ownClass: mapped && this.d.directory.rolesOf(e.senderId).some((r) => r.classId === group?.classId) };
    // In a family's own private or 1-1 group, a family member's untagged question is for the centre.
    const familyAsk = voiced && mapped && FAMILY_THREADS.includes(cls) && !senderIsStaff && isFamilyRank(rank);
    const guest = cls === "control" || cls === "test" || ((cls === "staff" || cls === "teachers") && group?.confirmed === true);
    const stranger = rank !== "unknown" ? undefined : guest ? ("guest" as const) : isFamilyPlace(cls) && mapped ? undefined : ("outsider" as const);
    const outsiderDm = stranger === "outsider" && cls === "dm" && voiced && !(LINK.test(e.text ?? "") && !(e.text ?? "").includes("?"));
    const key = keyOf(e.threadId, e.senderId);
    const last = this.lastAnswer.get(e.threadId);
    const now = this.d.clock.now().getTime();
    const recent = last !== undefined && now - last.at <= FOLLOW_UP_MS;
    const talking = recent && last.to === e.senderId;
    // In the two small rooms where he works, others join the talk he is in ("hấn trả lời sai rồi"): the model judges
    // whether it is for him, and may stay silent.
    // The same after a question sent as him from the dashboard: the answer may come hours later, without his name.
    // Whom it is for comes first: what people say to each other is theirs, also in the middle of a talk with him.
    const before = e.threadKind === "group" && internal
      ? this.memory.history(e.threadId, this.d.archive.recent?.(e.threadId, HISTORY_LINES + 5, new Date(now - 24 * 3_600_000)) ?? [], e.msgId)
      : [];
    const answered = last !== undefined && talking && before.at(-1)?.mine === true && now - last.at < JUST_ANSWERED_MS;
    const whom = e.threadKind === "group" && internal ? this.addressees.of(e, { id: meId, called: tagged || named }, before) : "me";
    if (whom === "others") return;
    const answersPage = this.d.outbox.pageQuestionOpen?.(e.threadId, new Date(now - HISTORY_MS)) === true;
    // Teachers talk among themselves in their group. What comes right after a line of his own there (a question he passes on, a reminder) may
    // be the answer to it, untagged and hours later: he reads that one line and judges.
    const mine = cls === "teachers" ? before.at(-1) : undefined;
    const afterHim = mine?.mine === true && now - mine.at.getTime() <= HISTORY_MS;
    const joins = afterHim || (internal && talking) || ((cls === "control" || cls === "test") && (recent || answersPage));
    // He just answered this person, or is about to: what they write next continues it, with no tag, unless they talk with somebody else by now.
    // So does an answer to a question he asked them here, however long ago; the model judges whether it is one. "@All" calls him with the rest.
    const waiting = internal && (this.d.notebook?.openQuestionsFor(e.threadId, e.senderId).length ?? 0) > 0;
    const continues = (internal || familyAsk) && (this.turns.has(key) || (talking && whom !== "talk"));
    const mode: AddressMode | undefined =
      cls === "dm" ? (level === "addressed" || outsiderDm ? "direct" : undefined) : tagged ? "direct" : named ? "named" : continues || waiting || joins || (internal && toAll(e)) ? "followup" : familyAsk ? "family" : undefined;
    // Elsewhere an untagged message without the name is not for the account at all; in the control or test group he
    // may still read it (below).
    if (mode === undefined && cls !== "control" && cls !== "test") return;
    if (stranger === "outsider" && (e.text ?? "") === "") return;

    const requester: Requester = { kind: "person", zaloId: e.senderId, threadId: e.threadId };
    // Actions for anyone (a polite refusal) answer only a message meant for the account, or someone it knows.
    const known = level === "addressed" || this.d.directory.rolesOf(e.senderId).length > 0;
    let allowed = this.d.commands.summaries(requester).filter((a) => known || !a.addressedOnly);
    // A family member in a family place is offered only what runs for them here (family tools); the rest is silence.
    if (isFamilyPlace(cls) && isFamilyRank(rank)) allowed = allowed.filter((a) => placeVerdict(rank, cls, a.reach ?? "multi", a, facts) === "run");
    const text = stripLeadingName(e.text ?? "", me.names);

    let stopTyping: (() => void) | undefined;
    const startTyping = (): void => {
      // An untagged family question is answered minutes later, if at all: no bubble now.
      if (stopTyping === undefined && mode !== "family" && voiced) stopTyping = this.d.typing?.start(e.threadId, e.threadKind) ?? (() => undefined);
    };
    const lead = leadingName(e.text, me.names);
    const accountLead = lead !== undefined && lead !== foldVi(persona.name);
    const asked: Asked = {
      e, text, cls, mode, requester, allowed, names: me.names, persona, group, rank, facts, voiced, startTyping, answered, ...(stranger ? { stranger } : {}),
      called: (mode === "direct" && stranger !== "outsider") || (mode === "followup" && continues) || (lead !== undefined && (accountLead || callsByName(e.text ?? "", lead))),
      lang: looksEnglish(e.text ?? "") ? "en" : "vi",
    };
    if (!isFamilyPlace(cls) && stranger !== "outsider" && FAULT.test(foldVi(e.text ?? ""))) {
      // Whoever looks after him waits for this line in the log; what was said is read in the chat itself.
      this.d.log.warn({ threadId: e.threadId, msgId: e.msgId }, "a colleague reports a fault");
      this.answerTo(asked, threadOf(e), this.oneLanguage(this.core("fault-noted", {}), asked), "fault");
      return;
    }
    try {
      const waits = this.pending.get(key);
      const offered = waits && { ...waits }; // as it stood when this message came
      const confirmed = this.takePending(e, text, me.names);
      if (confirmed === "keep") return;
      const seconded = confirmed ? undefined : this.takeSeconded(e, text, me.names, cls, allowed);
      if (seconded) {
        await this.runCommand({ ...asked, requester: { kind: "person", zaloId: seconded.by, threadId: e.threadId } }, seconded, `confirmed by ${e.senderId} in message ${e.msgId}`);
        return;
      }
      if (confirmed) {
        await this.runCommand(asked, confirmed, `confirmed by message ${e.msgId}`);
        return;
      }

      // He reads every message himself, whole: what people mean is his to judge, never a typed pattern's.
      const colleague = !isFamilyPlace(cls) && stranger !== "outsider" && this.d.conversation?.enabled() === true;
      // The control group is where the management works with him: whatever a colleague with a role writes there he reads, called
      // or not, and he stays silent when it is not for him. Elsewhere he waits to be called.
      const works = colleague && (cls === "control" || cls === "test") && senderIsStaff && e.attachments.every((a) => a.kind === "link") && hasContent(e.text ?? "", me.names);
      const toHim = e.threadKind === "user" || tagged || named;
      // Said to somebody else, an "ok" is theirs: it never answers a question of his.
      const open = isFamilyPlace(cls) || (whom === "talk" && !waiting && !answersPage) ? undefined : offered !== undefined && offered.until > now ? offered : this.offeredHere(e, cls, allowed, toHim) ?? this.approvalHere(e, toHim);
      const said = mode ?? (works || open?.approval !== undefined ? "followup" : undefined);
      // Two people are talking: it may still be for him ("dừng gửi" in the middle of it), so he reads it as overheard and judges.
      // One message, one answer: what a feature took is answered; called by name he may add what is still open.
      if (taken !== undefined && mode !== "direct" && mode !== "named") return;
      // A file on its own says nothing yet: on Zalo the words come in the next message, and then he answers once, with the file.
      // It is an answer only when he asked for something, or is still working on what this person wrote.
      const wordless = internal && e.threadKind === "group" && mode === "followup" && e.attachments.length > 0 && !hasContent(e.text ?? "", me.names);
      if (wordless && !this.turns.has(key) && !waiting && !answersPage && !(talking && (last?.asked === true || last?.wants === true))) return;
      const overheard = mode === undefined || (mode === "followup" && !continues && !waiting && !answersPage);
      if (said !== undefined) await this.converse({ ...asked, mode: said, ...(taken !== undefined ? { taken: taken.said } : {}), ...(overheard ? { overheard, afterHim } : {}), ...(open !== undefined ? { offered: open } : {}) }, (talking && last?.asked === true) || waiting);
    } finally {
      stopTyping?.();
    }
  }

  /**
   * True while a person typed by hand on the account in this family thread within the last 10 minutes: the automated
   * side then leaves the family to them. Among colleagues (control, test and staff groups, DMs) it never stands back.
   */
  private humanActive(threadId: string): boolean {
    const at = this.d.archive.lastTypedByAccount?.(threadId);
    return at !== undefined && this.d.clock.now().getTime() - at.getTime() <= HUMAN_WINDOW_MS;
  }

  /** Runs a command this person said yes to, for everybody the question named, and answers with what it says. */
  private async runCommand(o: Asked, { action, args, also }: Pick<PendingCommand, "action" | "args" | "also">, reason: string): Promise<void> {
    if (isFamilyPlace(o.cls) && this.humanActive(o.e.threadId)) return;
    o.startTyping();
    const said: Bi[] = [];
    let quiet = !isFamilyPlace(o.cls);
    for (const x of [args, ...(also ?? [])]) {
      const outcome = await this.d.commands.run({ action, args: x, requester: o.requester, reason, agreed: true });
      if (outcome.messageVi) said.push({ vi: outcome.messageVi, en: outcome.messageEn ?? outcome.messageVi });
      quiet &&= outcome.status === "done" && outcome.result?.quiet === true;
    }
    if (said.length === 0) return;
    // Done as they had agreed: a 👍 on their yes says it, and a yes that was itself a 👍 needs nothing.
    if (quiet) return o.e.kind === "message" ? this.like(o, [action]) : undefined;
    const told = inOne(said);
    const text = this.oneLanguage({ vi: told.map((s) => s.vi).join("\n"), en: told.map((s) => s.en).join("\n") }, o);
    if (isFamilyPlace(o.cls)) this.familyReply(o, o.allowed.find((x) => x.id === action)?.feature, text);
    else this.answerTo(o, threadOf(o.e), text, "reply");
  }

  // --- the conversation ----------------------------------------------------------------------------------------------------

  /**
   * Something said to the account: one conversation turn (conversation/turn.ts), then its outcome in the right
   * place. Staff and the management always get an answer, also when the AI fails; a family gets silence and an alert then.
   * `answering`: his last message to this person asked something.
   */
  private async converse(o: Asked & { mode: AddressMode }, answering: boolean): Promise<void> {
    const { e, cls, mode } = o;
    const key = keyOf(e.threadId, e.senderId);
    const familyPlace = isFamilyPlace(cls);
    const isFamily = familyPlace && isFamilyRank(o.rank);
    // "ok", "dạ", "👍" end an exchange, unless they answer a question of his. A bare tag asks about what was just said; so
    // does a photo in the middle of a talk (a family's photos belong to the submissions feature).
    if (!hasContent(e.text ?? "", o.names)) {
      const tag = mode === "direct" && cls !== "dm";
      const photo = photosOf(e).length > 0 && (this.turns.has(key) || (mode === "followup" && !isFamily));
      // "vinh ơi", "chào Vinh": his name alone is a call too.
      const hail = mode !== "family" && namesIn(e.text ?? "", o.names);
      if (!tag && !answering && !photo && !hail) return;
      // The tag in a message of its own behind the words it belongs to: they are being done, or were just answered.
      if (tag && e.quote === undefined && e.attachments.length === 0 && (o.answered === true || this.turns.get(key)?.recorded === true)) return;
    }
    // An untagged photo in a family's thread is homework (the submissions feature's), and bare thanks ends the talk.
    if (isFamily && mode === "family" && (photosOf(e).length > 0 || isSmallTalk(e.text ?? ""))) return;
    if (familyPlace && this.humanActive(e.threadId)) return;

    // A staff member writing in front of families is answered by direct message.
    const privately = familyPlace && !isFamily;
    const to = answerPlace(e, privately);
    if (this.d.speakable && !this.d.speakable(to.id, to.kind)) {
      this.d.log.info({ threadId: to.id }, "conversation: no answer, nothing can go out there now");
      return;
    }
    const caps = conversationSettingsOf(this.d.settings);
    const until = this.cap.fullUntil(to.id, this.d.clock.now(), o.stranger === "outsider" ? caps.outsiderPerHour : isFamily ? caps.familyPerHour : caps.staffPerHour);
    if (until !== undefined) {
      this.d.log.warn({ threadId: to.id }, "conversation: the hourly cap of this thread is reached");
      if (!isFamily && o.stranger !== "outsider" && this.cap.tellOnce(to.id, this.d.clock.now())) {
        const p = vnParts(until);
        this.answerTo(o, to, this.oneLanguage(this.core("cap-reached", { time: `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}` }), o), "cap");
      }
      return;
    }
    if (!this.d.conversation?.enabled()) return this.withoutAi(o, "off");

    // A newer message of the same person while this one is being answered takes over, with its claim on an answer.
    const before = this.turns.get(key);
    before?.cancelWait?.();
    const effective: AddressMode = before !== undefined && before.mode !== "family" && mode !== "direct" ? before.mode : mode;
    const id = ++this.turnId;
    const carried = before === undefined || before.recorded ? [] : before.texts;
    const turn: { id: number; mode: AddressMode; recorded: boolean; texts: string[]; cancelWait?: () => void } = { id, mode: effective, recorded: false, texts: [...carried, o.rest ?? e.text ?? ""] };
    this.turns.set(key, turn);
    const mine = (): boolean => this.turns.get(key)?.id === id;
    let recorded = false;
    let rest: string | undefined;
    try {
      const waitMs = this.d.burstWaitMs ?? this.d.settings.effective<PipelineSettings>("pipeline").burstWaitMs ?? 0;
      if (waitMs > 0 && o.rest === undefined) {
        await new Promise<void>((resolve) => {
          const stop = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + waitMs), resolve);
          turn.cancelWait = () => {
            stop();
            resolve();
          };
        });
        delete turn.cancelWait;
        if (!mine()) return;
      }
      if (o.called && !(isFamily && this.onlyReminds(o))) o.startTyping();
      const { photos, ...base } = await this.turnInput(o, effective, privately, () => void (recorded = turn.recorded = true), carried);
      const input: TurnInput = isFamily ? base : { ...base, replaced: () => !mine() };
      const out = await this.d.conversation.turn(o.offered === undefined ? input : { ...input, offered: { action: o.offered.action, args: o.offered.args, asked: o.offered.asked, ...(o.offered.also !== undefined ? { also: o.offered.also } : {}), ...(o.offered.aside === true ? { aside: true } : {}) } });
      // Replaced while the model was writing: the newer turn has this message in its history and answers both. A notice
      // that was already recorded for a family is still confirmed.
      if (!mine() && !recorded) return;
      if (familyPlace && this.humanActive(e.threadId)) return;
      // Where he answers no family, the 👍 is left of an answer, for what was recorded.
      if (isFamily && out.kind === "reply" && this.onlyReminds(o)) {
        if (out.tools.some((id) => o.allowed.some((x) => x.id === id && x.readOnly !== true))) this.like(o, out.tools);
        return;
      }
      // The newer turn writes the one answer to all of it; that this was heard, a 👍 says.
      if (!mine() && isFamily && out.kind === "reply") return this.like(o, out.tools);
      // An answer that asks something back is about the photo still: what they write next needs it.
      if (out.kind === "like" || (out.kind === "reply" && !out.text.trimEnd().endsWith("?"))) this.memory.answered(e.threadId, photos);
      if (out.kind === "agreed") {
        const f = o.offered;
        if (f?.approval !== undefined) this.d.asks.settle?.(f.approval, e);
        else if (f) {
          // Settled while he was thinking, by somebody else or a newer message of theirs: once is enough.
          if (!this.close(keyOf(e.threadId, f.by ?? e.senderId), f)) return;
          await this.runCommand(f.by === undefined ? o : { ...o, requester: { kind: "person", zaloId: f.by, threadId: e.threadId } }, f, `agreed in message ${e.msgId}`);
        }
        // What they wrote just before their yes, and he has not answered, is left to do as well.
        if (mine()) rest = [...carried.filter((x) => hasContent(x, o.names) && !isYesAnswer(x, o.names)), ...(out.more === undefined ? [] : [out.more])].join("\n") || undefined;
      } else if (out.kind === "failed" && (isFamily || o.stranger === "outsider")) this.familyFailed(o, out.why, turn.texts.join("\n"));
      else {
        // His question goes on waiting while he does or looks up something else, is asked something, or is not spoken to. Answered in words alone it is closed: that is how a no ends.
        if (o.offered !== undefined && o.offered.by === undefined && out.kind === "reply" && out.tools.length === 0 && !(e.text ?? "").includes("?")) this.close(key, o.offered);
        this.deliver(o, out, to, privately, isFamily);
      }
    } finally {
      if (mine()) this.turns.delete(key);
    }
    // They answered him, so what else they say in that message is for him too.
    if (rest !== undefined) {
      const left = { ...o, rest };
      delete left.offered;
      delete left.overheard;
      delete left.afterHim;
      await this.converse(left, false);
    }
  }

  private deliver(o: Asked & { mode: AddressMode }, out: TurnOutcome, to: Target, privately: boolean, isFamily: boolean): void {
    const { e } = o;
    switch (out.kind) {
      case "silent":
        return;
      case "like":
        this.like(o, out.tools);
        return;
      case "redirect":
        this.speak(o, this.core("access-shared", {}));
        return;
      case "ran":
        if (out.said) this.familyReply(o, out.tool.summary.feature, this.oneLanguage(out.said, o));
        return;
      case "failed":
        if (o.mode === "direct" && (out.why === "unavailable" || out.why === "budget")) this.sayAway(o, to);
        return this.withoutAi(o, out.why === "unchecked" ? "failed" : out.why);
      case "reply": {
        if (!isFamily) {
          const { notes, images } = this.intoGroup(o, out, privately);
          if (notes.length > 0 && images.length === 0 && out.files === undefined) return this.answerTo(o, to, notes.join("\n"), "shown-note");
          if (privately && o.voiced && out.tools.length > 0) this.speak(o, this.core("access-private", {}));
          this.answerTo(o, to, out.text, o.rest === undefined ? "reply" : "rest", undefined, images, out.files);
          return;
        }
        this.familyReply(o, this.featureOf(o, out.tools), out.text, out.unlessPhotoWithin);
        return;
      }
      case "confirm": {
        // In front of a family or a stranger nothing is ever read back.
        if (isFamily || o.stranger === "outsider") return;
        const { images } = this.intoGroup(o, out, privately);
        if (privately && o.voiced) this.speak(o, this.core("access-private", {}));
        const plain = privately ? this.core("access-private-confirm", { group: o.group?.name ?? e.threadId, command: out.command }) : this.core("suggest-confirm", { command: out.command });
        const text = out.text ?? this.oneLanguage(plain, o);
        this.answerTo(o, to, text, "confirm", true, images, out.files);
        const at = this.lastAnswer.get(to.id)?.at ?? this.d.clock.now().getTime();
        this.pending.set(keyOf(to.id, e.senderId), { asked: text, action: out.tool.info.id, args: out.args, ...(out.also !== undefined ? { also: out.also } : {}), at, until: at + (this.d.waitMinutes?.() ?? WAIT_MINUTES) * 60_000 });
        return;
      }
    }
  }

  /**
   * What a colleague asked for in a family's group goes into that group, each piece with its own pictures, spoken to the student whose it
   * is ("thầy … em"), the parents reading along. For the colleague alone: a word about each (`notes`), and the pictures that did not go there.
   */
  private intoGroup(o: Asked, made: Made, privately: boolean): { notes: string[]; images: string[] } {
    const { threadId, msgId } = o.e;
    const main = this.d.directory.group(threadId)?.kind === "main";
    const may = privately && (!main || o.rank === "admin" || o.rank === "bql");
    const gone = (may ? (made.forFamily ?? []) : []).filter((f, n) => {
      const sent = this.d.outbox.enqueue(
        { threadId, threadKind: "group", text: f.text.vi, textEn: f.text.en, images: f.images },
        { priority: 1, idempotencyKey: `shown:${msgId}${n > 0 ? `:${n}` : ""}`, feature: "core-pipeline", correlationId: `msg:${msgId}`, reader: { audience: "student" }, ...(main ? { cleared: `ask:${msgId}` as const } : {}) },
      );
      if (!sent.dropped) f.delivered?.();
      return !sent.dropped;
    });
    return { notes: gone.map((f) => this.oneLanguage(f.note, o)), images: (made.images ?? []).filter((p) => !gone.some((f) => f.images.includes(p))) };
  }

  /** In a class's teachers' group: what he posted in the class's main group in the last hours, which is not in his history here. */
  private lastPosts(o: Asked): string[] {
    const classId = o.cls === "teachers" ? o.group?.classId : undefined;
    const main = classId === undefined ? undefined : this.d.directory.groupsOfClass?.(classId).find((g) => g.kind === "main" && g.active);
    const since = new Date(this.d.clock.now().getTime() - POSTS_MS);
    return (main === undefined ? [] : (this.d.outbox.sentInto?.(main.zaloId, since) ?? [])).map((m) => `${this.saidAt(m)}${m.unseen ? " (Zalo không hiện tin này cho ai thấy)" : ""}`);
  }

  /** "11:40 28/12 «…»". */
  private saidAt(m: { at: Date; text: string }, where = ""): string {
    const { hh, mm, d, m: month } = vnParts(m.at);
    const text = m.text.replace(/\s+/gu, " ").trim();
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${d}/${month}${where}: «${text.length > 120 ? `${text.slice(0, 120)}…` : text}»`;
  }

  /** What people sent as him from the dashboard in the last day: the management hears of every group, others of this one and the staff's group. */
  private sentByHand(threadId: string, rank: Rank): string[] {
    const since = new Date(this.d.clock.now().getTime() - DAY_MS);
    return (this.d.outbox.sentFromDashboard?.(since) ?? []).flatMap((m) => {
      const g = this.d.directory.group(m.threadId);
      return g && (rank === "bql" || rank === "admin" || m.threadId === threadId || g.kind === "staff") ? [this.saidAt(m, `, nhóm "${g.name}"`)] : [];
    });
  }

  /** What this colleague wrote in another chat just before, when they had not written here since: people carry on where they go. Nobody else's words go along. */
  private justSaidElsewhere(e: IncomingEvent, history: readonly Line[]): string | undefined {
    const since = new Date(this.d.clock.now().getTime() - ELSEWHERE_MS);
    if (history.some((l) => l.senderId === e.senderId && l.at >= since)) return undefined;
    const lines = (this.d.archive.elsewhere?.(e.senderId, e.threadId, since, ELSEWHERE_LINES) ?? []).map((text) => `«${text.replace(/\s*\n\s*/gu, " / ").slice(0, 200)}»`);
    return lines.length === 0 ? undefined : lines.join(" ");
  }

  /** The situation of one turn, as the model reads it. Names are shown as on Zalo; ids never. `photos`: those that go along with the message. */
  private async turnInput(o: Asked, mode: AddressMode, privately: boolean, recorded: () => void, carried: readonly string[] = []): Promise<TurnInput & { photos: AttachmentRef[] }> {
    const { e, cls, rank, persona } = o;
    const audience: ToneAudience = o.stranger === "outsider" || rank === "parent" ? "parent" : rank === "student" ? "student" : isFamilyPlace(cls) && rank === "unknown" ? "parent" : "staff";
    const family = audience !== "staff";
    const roles = this.d.directory.rolesOf(e.senderId);
    const ownClass = o.group?.classId === undefined ? ownClassOf(roles) : undefined;
    const archived = this.d.archive.recent?.(e.threadId, HISTORY_LINES + 5, new Date(this.d.clock.now().getTime() - HISTORY_MS)) ?? [];
    const history = this.memory.history(e.threadId, archived, e.msgId);
    // Who has just had his answer goes on with him, unless others joined in since: then the next message may be for them.
    const lastMine = history.findLastIndex((l) => l.mine);
    const othersSince = lastMine >= 0 && history.slice(lastMine + 1).some((l) => l.senderId !== e.senderId);
    const goesOn = mode === "followup" && o.called && !family && !othersSince && o.taken === undefined && o.rest === undefined && o.overheard !== true;
    // A family's photos are looked at only when they ask about them; otherwise they are homework on its way.
    const { photos, before } = !family || mode === "direct" || ASKS.test(foldVi(e.text ?? "")) ? this.memory.photosFor(e, !family && o.called) : { photos: [], before: [] };
    const { images, fileNotes, seen: opened } = await this.openFiles(photos, family);
    const rankOfLine = (id: string | undefined): Rank => {
      if (id === undefined) return "unknown";
      const m = e.threadKind === "group" ? this.d.directory.memberRole?.(e.threadId, id)?.role : undefined;
      return rankOf([...this.d.directory.rolesOf(id).map((r) => r.role), ...(m ? [m] : [])]);
    };
    const label = (name: string, r: Rank): string => `${name || "(không rõ tên)"}${r === "unknown" ? "" : ` (${ROLE_VI[r]})`}`;
    const waiting = family ? (this.d.outbox.waitingTexts?.(e.threadId, `${FAMILY_ANSWER}:`) ?? []) : [];
    const byHand = family || o.stranger !== undefined ? [] : this.sentByHand(e.threadId, rank);
    const posts = family || o.stranger !== undefined ? [] : this.lastPosts(o);
    const manages = !family && cls === "teachers" && (rank === "admin" || rank === "bql") && !roles.some((r) => (r.role === "gv" || r.role === "ta") && r.classId === o.group?.classId);
    const there = family || o.stranger !== undefined || !AMONG_COLLEAGUES.includes(cls) ? undefined : this.justSaidElsewhere(e, history);
    const title = persona.titles[e.senderId];
    const onlyReminds = family && this.onlyReminds(o);
    const classes = [...new Set(roles.map((r) => r.classId).filter((c): c is string => c !== undefined))];
    const situation = [
      // In a family's group the role is the account's, and the child often writes from the parent's phone.
      `Người nhắn: ${isFamilyPlace(cls) && family ? `tài khoản "${e.senderName}" (cả nhà hay dùng chung)` : label(e.senderName, rank)}${classes.length > 0 ? `, phụ trách ${classes.join(", ")}` : ""}`,
      ...(title !== undefined ? [`Danh xưng đã lưu: gọi là "${title}"`] : []),
      ...(o.stranger === "guest" ? ["Người này ở trong nhóm nhưng chưa được cấp vai trò: trò chuyện bình thường, nói thật em làm được gì; hỏi tới thông tin lớp, học viên, số liệu hay nhờ làm việc gì thì nói một câu tự nhiên là cô Hà hoặc Trí cấp vai trò cho họ trước đã"] : []),
      ...(ownClass !== undefined ? [`Người này chỉ dạy một lớp, ${ownClass}: hỏi mà không nói lớp nào là hỏi lớp đó`] : []),
      `Nơi nhắn: ${PLACE_VI[cls]}${o.group ? `, tên nhóm "${o.group.name}"` : ""}`,
      ...(o.group?.classId !== undefined ? [`Nhóm này là của lớp ${o.group.classId}`] : []),
      // The management, 28/12: "không được hỏi cô ở nhóm giáo viên".
      ...(manages ? ["Người này là quản lý: ở nhóm giáo viên thì làm việc họ bảo, đừng hỏi lại họ ở đây"] : []),
      ...(there !== undefined ? [`Mấy phút trước người này viết ở nơi khác: ${there}. Tin mới thường là nói tiếp việc đó; đừng kể lại chuyện nơi ấy ở đây`] : []),
      // Students write from a parent's account all the time: who is writing shows in the words, not in the account's role.
      ...(isFamilyPlace(cls) && family && !onlyReminds ? [`Ở nhóm này em là ${persona.studentSelf} ${persona.name}: luôn tự xưng "${persona.studentSelf}", không bao giờ tự xưng "em", dù ai nhắn và dù họ gọi em là gì. Ai viết thì xem lời họ: tự xưng "em" hay "con", gọi "thầy", "cô", nói về bài của chính mình là học viên (hay dùng máy phụ huynh): gọi "${persona.studentAddress}", không gọi "con", "chị", "anh". Rõ là phụ huynh (nói "cháu", "con nhà tôi", "bé") mới gọi "anh/chị". Chưa rõ thì coi là học viên. Cả câu chỉ một cách gọi`] : []),
      ...(privately ? ["Nhóm này có phụ huynh đọc: câu trả lời của em sẽ gửi riêng cho người hỏi, không hiện trong nhóm"] : []),
      ...(waiting.length > 0 ? [`Em đã viết cho nhóm này mà CHƯA GỬI. Tin mới không cần gì thêm thì đừng viết nữa (im lặng hay just_like), câu cũ tự gửi. Cần viết thì viết MỘT câu gộp đủ ý cả hai: câu mới thay câu cũ. Câu cũ: ${waiting.map((t) => `«${t.replace(/\s*\n\s*/gu, " / ")}»`).join(" ")}`] : []),
      ...(!family && carried.some((t) => t !== "") ? [`Người này nhắn liền mấy tin, em CHƯA làm và chưa trả lời tin trước: ${carried.filter((t) => t !== "").map((t) => `«${t.replace(/\s*\n\s*/gu, " / ")}»`).join(" ")}. Đọc chung với tin mới, làm đủ mọi việc trong đó, trả lời MỘT câu`] : []),
      ...(byHand.length > 0 ? [`Trong một ngày qua, ban quản lý tự viết và gửi các tin này bằng tài khoản của em, từ Bảng điều khiển (không phải em gửi nhầm; ai hỏi thì nói vậy): ${byHand.join("; ")}`] : []),
      ...(posts.length > 0 ? [`Em vừa đăng lên nhóm chính của lớp: ${posts.join("; ")}`] : []),
      ...(mode === "followup" && o.overheard !== true && o.rest === undefined && !goesOn ? ["Người này vừa nói chuyện với em, nên thường là họ nói tiếp với em"] : []),
      ...(onlyReminds ? [] : [`Trả lời bằng: ${o.lang === "en" ? "tiếng Anh" : "tiếng Việt"}`]),
    ];
    // He must answer who calls him, and whoever said more than yes to a question of his.
    const mustAnswer = o.rest !== undefined || (o.taken === undefined && o.overheard !== true && mode === "direct" && !onlyReminds);
    // A request about the thread itself runs as asked there; anything else a colleague asks in front of families runs as if asked by
    // direct message, so its answer stays out of the group.
    const apart: Requester = { kind: "person", zaloId: e.senderId, threadId: e.senderId, askedIn: e.threadId };
    const askerOf = (where: Tool["where"] | undefined): Requester => (privately && where !== "run" ? apart : o.requester);
    const tools: Tool[] = o.allowed.flatMap((summary) => {
      // What is made for outsiders is theirs only; anything else left out of the help is no tool either.
      // A family's tools take the child from the family's group, so they are no use to staff, who have their own forms.
      const offered = summary.outsider === true ? o.stranger === "outsider" : summary.hidden !== true && (summary.family === undefined || isFamilyRank(rank));
      const info = !offered ? undefined : this.d.describe?.action(summary.id);
      if (!info) return [];
      const where = placeVerdict(rank, cls, summary.reach ?? "multi", summary, o.facts);
      if (where === "silent" || where === "refuse") return [];
      // What only looks something up serves an answer, and there will be none.
      if (onlyReminds && info.readOnly === true) return [];
      const intent = this.d.describe?.intent(summary.id);
      const { readBack } = info;
      return [{ info: readBack === undefined ? info : { ...info, readBack: (args: unknown) => readBack(args, askerOf(where)) }, summary, where, ...(intent ? { intent } : {}) }];
    });
    const about = o.group?.classId ?? ownClass;
    const seen = { text: [e.text ?? "", e.quote?.text ?? ""].join("\n"), before: history.slice(-8).map((l) => l.text), ...(about !== undefined ? { classId: about } : {}), ...(o.group?.confirmed === true && o.group.subjectId !== undefined ? { subjectId: o.group.subjectId } : {}) };
    const open = tools.flatMap((t) => (t.info.opens?.(seen) ?? []).map((args) => ({ action: t.info.id, args })));
    const answersUs = family ? [] : tools.filter((t) => t.info.answersUs === true);
    const wrote = answersUs.length > 0 ? (this.d.outbox.featuresIn?.(e.threadId, new Date(this.d.clock.now().getTime() - ANSWERED_WITHIN_MS)) ?? []) : [];
    const atHand = answersUs.filter((t) => wrote.includes(t.summary.feature)).map((t) => t.info.id);
    const quoted = this.quotedLine(e, history, (id, name) => label(name, rankOfLine(id)));
    const attached = attachmentNote(e);
    return {
      photos, ...(before.length > 0 ? { lookAgain: () => this.openFiles(before, family).then((f) => ({ images: f.images, files: f.fileNotes })) } : {}),
      text: (e.text ?? "").normalize("NFC"), msgId: e.msgId, ...(attached !== "" ? { attached } : {}), images, ...(photos.length > opened ? { lostPhotos: photos.length - opened } : {}), ...(fileNotes.length > 0 ? { files: fileNotes } : {}),
      ...(quoted !== undefined ? { quoted } : {}), mustAnswer, audience, lang: o.lang, situation, history,
      nameOf: (l) => label(l.senderName, rankOfLine(l.senderId)), self: persona.name, tools, ...(atHand.length > 0 ? { atHand } : {}), open, sheet: o.stranger === "outsider" ? OUTSIDER_SHEET : onlyReminds ? "" : family ? familySheet(persona.studentSelf) : (this.d.capabilities?.({ state: o.stranger === undefined }) ?? ""),
      ...(family && !onlyReminds && o.stranger === undefined ? { familyRules: this.d.notebook?.familyRulesFor?.(o.group?.classId) ?? [], standingNotes: this.d.notebook?.familyNotesFor?.({ threadId: e.threadId, personId: e.senderId }) ?? [] } : {}),
      ...(family || o.stranger !== undefined ? {} : this.remembered(e.threadId, e.senderId, o.group?.classId ?? ownClass, [e.text ?? "", e.quote?.text ?? ""].join(" "))),
      ...(family || o.stranger !== undefined ? {} : { noteDown: () => this.d.notebook?.noteDown?.({ text: e.text ?? "", personId: e.senderId, threadId: e.threadId, ...(about !== undefined ? { classId: about } : {}) }) }),
      ...(ownClass !== undefined ? { ownClass } : {}), quietThread: privately && (o.facts.ownClass === true || rank === "admin" || rank === "bql"),
      ...(o.taken !== undefined ? { taken: o.taken } : {}), ...(o.rest !== undefined ? { rest: o.rest } : {}), ...(o.overheard === true ? { overheard: true, afterHim: o.afterHim === true } : {}),
      ...(onlyReminds ? { onlyReminds } : family && FAMILY_THREADS.includes(cls) && o.taken === undefined ? { familyAsks: true } : {}), ...(goesOn ? { goesOn } : {}),
      run: async (action, args, agreed) => {
        const t = tools.find((x) => x.info.id === action);
        // Long work is delivered too, whatever the person writes meanwhile.
        if (t?.info.readOnly !== true || t.info.takesLong === true) recorded();
        if (!family && t?.info.takesLong === true) this.like(o, [action]);
        const repliesTo = family || e.quote === undefined ? undefined : this.d.archive.sendingOf?.(e.quote.msgId);
        const attachments = family ? [] : this.memory.pieceFor(e, MAX_PIECE, repliesTo !== undefined);
        return this.d.commands.run({ action, args, requester: askerOf(t?.where), reason: `conversation, message ${e.msgId}`, ...(agreed === true ? { agreed } : {}), ...(attachments.length > 0 ? { attachments } : {}), ...(family ? {} : { words: [...carried, o.rest ?? e.text ?? ""].join("\n").trim() }), ...(repliesTo === undefined ? {} : { repliesTo }) });
      },
      fill: (text) => fillPersona(text, persona, "vi", audience, e.senderId),
    };
  }

  /**
   * The message's photos and files as pictures the model can look at, with what to say about the files. `seen`: how many of
   * them are accounted for, either way. A book is not opened, and staff hear whom it goes to.
   */
  private async openFiles(refs: readonly AttachmentRef[], family: boolean): Promise<{ images: string[]; fileNotes: string[]; seen: number }> {
    const images: string[] = [];
    let seen = 0;
    const fileNotes: string[] = [];
    // A file's name is the sender's text: one short quoted line, never an instruction.
    const named = (ref: { name?: string }): string => `“${(ref.name ?? "tệp").replace(/[\p{Cc}\p{Cf}“”"\s]+/gu, " ").trim().slice(0, 60)}”`;
    const instead = family ? "cần xem trang nào thì nhờ chụp trang đó" : "sách hay cả quyển đáp án thì em không nhận: nói họ gửi cho Trí, Trí chuẩn bị xong là em có để chấm (em không chuyển hộ được, đừng ghi lại); việc khác thì nhờ chụp trang cần xem";
    for (const ref of refs) {
      try {
        // Whoever sent it: homework comes from students he has no role for. Files are opened within limits (`media/pages.ts`).
        const f = await this.d.media?.get(ref);
        if (f && !SEEN_AS_IS.test(f.mime)) {
          const all = await this.d.pages?.(f, this.d.clock.now());
          if (all?.book === true) {
            fileNotes.push(`Tệp ${named(ref)} có ${all.pages} trang, dài quá nên em không mở: ${instead}`);
            seen++;
            continue;
          }
          const drawn = all === undefined ? undefined : { pages: all.pages, images: all.images.slice(0, Math.max(0, MAX_IMAGES - images.length)) };
          if (all !== undefined && all.images.length > 0 && drawn?.images.length === 0) {
            fileNotes.push(`Tệp ${named(ref)} em chưa mở vì đã xem đủ số trang trong một lần: nói thật, nhờ gửi riêng tệp đó`);
            seen++;
            continue;
          }
          if (drawn === undefined || drawn.images.length === 0) {
            fileNotes.push(`Tệp ${named(ref)} em mở không được${all?.problem !== undefined ? ` (${all.problem})` : ""}: nói thật đúng lý do đó và nhờ gửi theo cách mở được, hoặc chụp ảnh`);
          } else {
            images.push(...drawn.images);
            fileNotes.push(`Tệp ${named(ref)} có ${drawn.pages} trang, em đang xem ${drawn.images.length === drawn.pages ? "đủ các trang" : `${drawn.images.length} trang đầu; hỏi tới trang sau thì nói thật là em mới xem tới đó`}`);
          }
          seen++;
          continue;
        }
        if (f) {
          images.push(f.path);
          seen++;
        }
      } catch (err) {
        // Kind, reason and server only: enough to repair it, and no address or name of the file.
        this.d.log.warn({ kind: ref.kind, reason: (err as { reason?: string }).reason, err: err instanceof Error ? err.message : "error" }, "conversation: a photo or file could not be fetched");
        if (cameByLink(ref)) {
          fileNotes.push(`Link ${named(ref)} em không mở được: chưa chia sẻ cho người có link, hoặc sau đó không phải một tài liệu. Họ cần em xem bên trong thì nói thật và nhờ mở quyền xem hoặc gửi thẳng tệp; không thì đừng nhắc`);
          seen++;
        } else if (ref.kind === "file") {
          fileNotes.push((err as { reason?: string }).reason === "too-large" ? `Tệp ${named(ref)} lớn quá nên em không mở được: ${instead}` : `Tệp ${named(ref)} em tải về không được: lỗi ở phía em, không phải tại người gửi. Nói thật như vậy, gọi nó là tệp chứ không phải ảnh`);
          seen++;
        }
      }
    }
    return { images, fileNotes, seen };
  }

  /** The message this one answers, in words: whose, when, what it says and carries. It may be far older than the history. */
  private quotedLine(e: IncomingEvent, history: readonly Line[], label: (id: string, name: string) => string): string | undefined {
    const q = e.quote;
    if (q === undefined) return undefined;
    const known = history.find((l) => l.msgId === q.msgId);
    const text = [known?.text ?? q.text ?? "", known === undefined ? attachmentNote({ attachments: q.attachments ?? [] }) : ""].filter((x) => x !== "").join(" ").replace(/\s*\n\s*/gu, " / ");
    const whose = q.senderId === this.d.meId() || known?.mine === true ? "chính em" : q.senderId === e.senderId ? "chính người này" : label(q.senderId, known?.senderName ?? q.senderName ?? "");
    const at = known?.at ?? q.at;
    const p = at === undefined ? undefined : vnParts(at);
    const when = p === undefined ? "" : `, lúc ${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")} ngày ${p.d}/${p.m}`;
    return `(của ${whose}${when}) «${text === "" ? "không đọc được nội dung" : text.slice(0, 1500)}»`;
  }

  /** His notebook for this colleague here: never read by a turn with a family or with someone who has no role. */
  private remembered(threadId: string, personId: string, classId: string | undefined, text: string): Pick<TurnInput, "openQuestions" | "standingNotes"> {
    const n = this.d.notebook ?? NO_NOTEBOOK;
    return { openQuestions: n.openQuestionsFor(threadId, personId), standingNotes: n.standingNotesFor({ threadId, personId, text, ...(classId !== undefined ? { classId } : {}) }) };
  }

  /** The AI is off, out of budget or failing: nothing is said in the chat; a warning goes out instead (alerts merge repeats by key). */
  private withoutAi(o: Asked, why: "off" | "unavailable" | "budget" | "failed"): void {
    this.d.log.warn({ why }, "conversation: no AI");
    this.warn(
      "ai-down",
      "Vinh không dùng được AI", `Vinh đang không trả lời được tin nhắn (${why === "off" ? "phần trò chuyện đang tắt" : why === "budget" ? "hết tiền AI hôm nay" : "AI đang lỗi"}).`,
      "Vinh has no AI", `Vinh cannot answer messages right now (${why === "off" ? "conversation is switched off" : why === "budget" ? "today's AI money is spent" : "the AI is failing"}).`,
    );
  }

  /** A colleague who speaks to him while the AI is away hears why he does nothing, once a day in each place. */
  private sayAway(o: Asked, to: Target): void {
    const { y, m, d } = vnParts(this.d.clock.now());
    const day = `${y}-${m}-${d}`;
    if (this.saidAway.get(to.id) === day) return;
    this.saidAway.set(to.id, day);
    this.answerTo(o, to, this.oneLanguage(this.core("ai-away", {}), o), "ai-away");
  }

  /** A family's message he could not answer: nothing is said, and a person is told (deduped per thread). `said`: with the lines just before it. */
  private familyFailed(o: Asked, why: "unavailable" | "budget" | "failed" | "unchecked", said: string): void {
    if (o.cls !== "dm" && this.d.speaksTo?.(o.e.threadId) === false) return;
    // While the AI is away one warning says so, not one for every family that writes.
    if (o.cls !== "dm" && (why === "unavailable" || why === "budget")) {
      this.withoutAi(o, why);
      return this.toPerson({ ...o.e, text: said }, "unread");
    }
    const where = o.cls === "dm" ? `tin riêng của ${o.e.senderName || "người lạ"}` : (o.group?.name ?? o.e.threadId);
    this.d.log.warn({ threadId: o.e.threadId, why }, "conversation: a family message got no answer");
    this.warn(
      `family-unanswered:${o.e.threadId}`,
      "Vinh chưa trả lời được một tin của phụ huynh hoặc học viên",
      `${where}: phần AI bị lỗi hoặc câu trả lời chưa chắc đúng, nên Vinh im lặng. Nhờ anh chị xem và trả lời giúp.`,
      "Vinh could not answer a parent's or student's message",
      `${where}: the AI failed or its answer could not be checked, so Vinh said nothing. Please read it and answer.`,
    );
  }

  /**
   * The command this message says yes to, removed; "keep" when the text says nothing ("dạ", "cô ơi") while one waits.
   * Anything else the person writes puts it aside: whether it goes on waiting, the turn that answers says (`converse`).
   */
  private takePending(e: IncomingEvent, text: string, names: string[]): PendingCommand | "keep" | undefined {
    const key = keyOf(e.threadId, e.senderId);
    const open = this.pending.get(key);
    if (!open) return undefined;
    if (open.until <= this.d.clock.now().getTime()) {
      this.pending.delete(key);
      return undefined;
    }
    if (open.aside === true && !this.onIt(e, open)) return undefined;
    // After other people's talk an "ok" may be meant for them, unless it is said straight to him.
    const toHim = e.threadKind === "user" || e.mentions.length > 0 || e.quote !== undefined;
    if (!this.aboutAnother(e, open) && isYesAnswer(text, names, open.interrupted === true && !toHim)) {
      this.pending.delete(key);
      return open;
    }
    // With others talking in between, whom an "ok" is for is his to judge.
    if (e.text && open.interrupted !== true && !hasContent(text, names)) return "keep";
    open.aside = true;
    return undefined;
  }

  /** Takes back a question of his; false when it was settled or replaced meanwhile. */
  private close(key: string, f: PendingCommand): boolean {
    return this.pending.get(key)?.at === f.at && this.pending.delete(key);
  }

  /** Put on his question itself, as a reply or a heart: it is about that one, whatever was said since. */
  private onIt(e: IncomingEvent, open: PendingCommand): boolean {
    return e.quote?.senderId === this.d.meId() && e.quote?.text?.trim() !== "" && !this.aboutAnother(e, open);
  }

  /** A yes put on another message of his is about that one. A reply shows by its words which one; a heart has none and is on the last thing he said. */
  private aboutAnother(e: IncomingEvent, open: PendingCommand): boolean {
    if (e.quote === undefined || e.quote.senderId !== this.d.meId()) return false;
    const { text } = e.quote;
    return text === undefined ? this.lastAnswer.get(e.threadId)?.at !== open.at : !foldVi(open.asked).includes(foldVi(text).slice(0, 40));
  }

  /**
   * The newest open question of his in this group that one of the management may say yes to for whoever was asked, with
   * that person's id. `actions`: what this person may run.
   */
  private openForManagement(e: IncomingEvent, cls: ThreadClass, actions: ActionSummary[]): { by: string; open: PendingCommand } | undefined {
    if (e.threadKind !== "group" || isFamilyPlace(cls) || !this.isManagement(e.senderId)) return undefined;
    const prefix = keyOf(e.threadId, "");
    const now = this.d.clock.now().getTime();
    const hit = [...this.pending].reverse().find(([k, p]) => k.startsWith(prefix) && p.until > now && actions.some((a) => a.id === p.action));
    return hit && { by: hit[0].slice(prefix.length), open: hit[1] };
  }

  /** What a colleague was asked here and this person may agree to for them, when the words themselves did not settle it: said to him, or right after his question. */
  private offeredHere(e: IncomingEvent, cls: ThreadClass, allowed: ActionSummary[], toHim: boolean): PendingCommand | undefined {
    const hit = this.openForManagement(e, cls, allowed);
    return hit !== undefined && (toHim || hit.open.interruptedBy === e.msgId) ? { ...hit.open, by: hit.by } : undefined;
  }

  private approvalHere(e: IncomingEvent, toHim: boolean): PendingCommand | undefined {
    const a = this.d.asks.unsettled?.(e, toHim);
    return a && { action: "approval", args: {}, asked: a.asked, approval: a.id, at: 0, until: Number.MAX_SAFE_INTEGER };
  }

  /** Is the last thing he said here a question that this person may say yes to: their own, or a colleague's they have the same right to? */
  private mayAgree(e: IncomingEvent, cls: ThreadClass): boolean {
    const said = this.lastAnswer.get(e.threadId)?.at;
    const own = this.pending.get(keyOf(e.threadId, e.senderId));
    if (said === undefined) return false;
    if (own?.at === said && own.until > this.d.clock.now().getTime()) return true;
    const mine = this.d.commands.summaries({ kind: "person", zaloId: e.senderId, threadId: e.threadId });
    return this.openForManagement(e, cls, mine)?.open.at === said;
  }

  /**
   * The command somebody else here was asked about, when one of the management says the yes: one of them asks, another
   * agrees, and nobody is asked twice. It stays the command of the one who asked. A yes counts when it is said to him, or
   * right after his question.
   */
  private takeSeconded(e: IncomingEvent, text: string, names: string[], cls: ThreadClass, allowed: ActionSummary[]): (PendingCommand & { by: string }) | undefined {
    const hit = this.openForManagement(e, cls, allowed);
    if (!hit) return undefined;
    const toHim = tagsHim(e, this.d.meId() ?? "");
    if ((hit.open.aside === true && !this.onIt(e, hit.open)) || this.aboutAnother(e, hit.open) || !isYesAnswer(text, names, !toHim && hit.open.interruptedBy !== e.msgId)) return undefined;
    this.pending.delete(keyOf(e.threadId, hit.by));
    return { ...hit.open, by: hit.by };
  }

  /** One etiquette line to the person: in the thread when the account may speak there, else by direct message. */
  private speak(o: Asked, b: Bi): void {
    const text = this.oneLanguage(b, o);
    const reader = { audience: "staff" as ToneAudience, zaloId: o.e.senderId };
    if (o.voiced) this.sendTo(o.e.threadId, o.e.threadKind, text, `etiquette:${o.e.msgId}`, reader);
    else this.sendTo(o.e.senderId, "user", text, `etiquette:${o.e.msgId}`, reader);
  }

  /**
   * A family-group message a person must answer (money, policy, a complaint, heat): an alert goes out, and the topic is
   * returned so nothing but the holding line is said.
   */
  private conduct(e: IncomingEvent, group: GroupRecord | null): HumanTopic | undefined {
    const topic = humanTopic(e.text ?? "");
    if (topic === undefined) return undefined;
    const where = group?.name ?? e.threadId;
    this.d.log.info({ threadId: e.threadId }, "family message left to a person (money, complaint or heat)");
    this.warn(
      `needs-person:${e.threadId}`,
      "Có tin trong nhóm phụ huynh cần người trả lời",
      `Nhóm ${where}: tin về học phí, hoàn tiền, khiếu nại hoặc lời lẽ nặng. Vinh không tự trả lời; nhờ anh chị xem và trả lời trực tiếp.`,
      "A message in a family group needs a person",
      `Group ${where}: a message about fees, a refund, a complaint or heated words. Vinh did not answer it; please read it and reply in person.`,
    );
    this.toPerson(e, topic);
    return topic;
  }

  /** The pack puts the message itself to the people who may answer it. */
  private toPerson(e: IncomingEvent, topic: CoreEvents["family.needs-person"]["topic"]): void {
    this.d.events
      .emit("family.needs-person", { threadId: e.threadId, msgId: e.msgId, senderId: e.senderId, topic, text: e.text ?? "", at: e.at })
      .catch(() => undefined);
  }

  /**
   * What he says after such a message (setting `qa.holdingLine`): that it was passed on, in his own words, or the fixed
   * line when the AI is off or its words do not pass the check. In a family's private or 1-1 group only, so silence does
   * not read as broken: for fees and policy always, for complaints and heat when they were said to him or he spoke there
   * in the last 30 minutes. Never while a person types on the account, and once per thread a day.
   */
  private async holdingLine(e: IncomingEvent, cls: ThreadClass, group: GroupRecord | null, topic: HumanTopic): Promise<void> {
    if (!FAMILY_THREADS.includes(cls) || group?.confirmed !== true || group.classId === undefined) return;
    const settings = this.d.settings.effective<PipelineSettings>("pipeline");
    if (!mayAnswerIn(cls, e.threadId, settings, this.d.directory)) return;
    const qa = this.d.settings.effective<QaSettings>("qa", group.classId);
    if (!qa.holdingLine || !qa.answers || this.humanActive(e.threadId)) return;
    const now = this.d.clock.now();
    const spoke = this.d.archive.lastSentByAccount?.(e.threadId);
    const inExchange = spoke !== undefined && now.getTime() - spoke.getTime() <= IN_EXCHANGE_MS;
    const persona = personaOf(this.d.settings);
    const names = [...settings.names, persona.name].map((n) => foldVi(n));
    const meId = this.d.meId();
    const toHim = (meId !== undefined && tagsHim(e, meId)) || namesIn(e.text ?? "", names);
    if (topic !== "fees" && topic !== "policy" && !inExchange && !toHim) return;
    const p = vnParts(now);
    const key = `holding:${e.threadId}:${p.y}-${p.m}-${p.d}`;
    if (this.held.has(key)) return;
    this.held.add(key);
    const student = this.d.directory.memberRole?.(e.threadId, e.senderId)?.role === "hs";
    const asked: Asked = {
      e, text: e.text ?? "", cls, mode: "direct", requester: { kind: "person", zaloId: e.senderId, threadId: e.threadId }, allowed: [], names, persona, group,
      rank: student ? "student" : "parent", facts: { mapped: true }, voiced: true, called: true, lang: looksEnglish(e.text ?? "") ? "en" : "vi", startTyping: () => undefined,
    };
    let text = this.oneLanguage(this.core("holding-line", {}), asked);
    if (this.d.conversation?.enabled() && this.d.speakable?.(e.threadId, e.threadKind) !== false) {
      const out = await this.d.conversation.turn({ ...(await this.turnInput(asked, "direct", false, () => undefined)), note: PASSED_ON });
      if (this.humanActive(e.threadId)) return;
      if (out.kind === "reply" && out.template !== true) text = out.text;
    }
    this.said(e.threadId, e.senderId, text);
    this.sendTo(e.threadId, e.threadKind, text, key, { audience: student ? "student" : "parent", zaloId: e.senderId });
  }

  /** The holding lines said since the start, by thread and day (the outbox's idempotency key covers a restart). */
  private readonly held = new Set<string>();

  /** Withdraws the answers still waiting for this family thread (queued, or drafts in trial mode): a person answered first. */
  private cancelQueuedAnswers(e: IncomingEvent, why: string): void {
    const n = [FAMILY_ANSWER, PHOTO_WAIT].reduce((sum, k) => sum + (this.d.outbox.cancelWaiting?.(e.threadId, `${k}:`, `${why} (message ${e.msgId})`) ?? 0), 0);
    if (n > 0) this.d.log.info({ threadId: e.threadId, cancelled: n }, `queued family answer withdrawn: ${why}`);
  }

  /** The feature an answer to a family comes from: one made from a feature that only drafts is a draft too. */
  private featureOf(o: Asked, tools: readonly string[]): string | undefined {
    const features = tools.map((t) => o.allowed.find((x) => x.id === t)?.feature).filter((f): f is string => f !== undefined);
    return features.find((f) => this.d.modeOf?.(f) === "shadow") ?? features.at(-1);
  }

  /** In this class's family groups he only sends and likes, and answers nobody (`qa.answers` off). */
  private onlyReminds(o: Pick<Asked, "cls" | "group">): boolean {
    return FAMILY_THREADS.includes(o.cls) && !this.d.settings.effective<QaSettings>("qa", o.group?.classId).answers;
  }

  /** A 👍 on a colleague's message, or on a family's where he may answer them. */
  private like(o: Asked, tools: readonly string[]): void {
    const { e } = o;
    const family = isFamilyPlace(o.cls);
    if (family && (!o.voiced || !(FAMILY_REPLY_KINDS as readonly ThreadClass[]).includes(o.cls))) return;
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind },
      { priority: 1, idempotencyKey: `like:${e.msgId}`, feature: (family ? this.featureOf(o, tools) : undefined) ?? "core-pipeline", correlationId: `msg:${e.msgId}`, purpose: "reaction", reaction: { ref: e.ref, emoji: "👍" } },
    );
    // It is his answer: what they write next goes on from it, and what they had asked for is not done once more.
    if (!family) this.said(e.threadId, e.senderId, "👍", false);
  }

  /**
   * An answer in a family place: only in a private or 1-1 group that is not switched off, under the feature it comes from (its mode decides: a draft in trial mode). An untagged
   * family question is answered after `qa.pgAnswerAfterMinutes`, withdrawn if staff write first; once they are talking
   * with him, at once.
   */
  private familyReply(o: Asked, feature: string | undefined, text: string, unlessPhotoWithin?: number): void {
    const { e } = o;
    if (!o.voiced || !(FAMILY_REPLY_KINDS as readonly ThreadClass[]).includes(o.cls)) return;
    const delayed = o.mode === "family";
    const minutes = Math.max(unlessPhotoWithin ?? 0, delayed ? this.d.settings.effective<QaSettings>("qa", o.group?.classId).pgAnswerAfterMinutes : 0);
    // Several messages in a row get one answer: what was written for the earlier ones is part of this one (`turnInput`).
    if (delayed) this.d.outbox.cancelWaiting?.(e.threadId, `${FAMILY_ANSWER}:`, `one answer to several messages (message ${e.msgId})`);
    this.d.outbox.cancelWaiting?.(e.threadId, `${PHOTO_WAIT}:`, `one answer to several messages (message ${e.msgId})`);
    // A family member reads their own answer; a staff member's quiet request is read by the family (the default).
    const reader = isFamilyRank(o.rank) ? { reader: { audience: (o.rank === "student" ? "student" : "parent") as ToneAudience, zaloId: e.senderId } } : {};
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text },
      {
        priority: 1, idempotencyKey: `${unlessPhotoWithin !== undefined ? PHOTO_WAIT : delayed ? FAMILY_ANSWER : o.rest === undefined ? "reply" : "rest"}:${e.msgId}`, feature: feature ?? "core-pipeline", correlationId: `msg:${e.msgId}`,
        ...(minutes > 0 ? { notBefore: new Date(this.d.clock.now().getTime() + minutes * 60_000) } : {}), ...reader,
      },
    );
    this.cap.note(e.threadId, this.d.clock.now());
    // An answer that waits is not yet said: it may still be withdrawn.
    if (!delayed) this.said(e.threadId, e.senderId, text);
  }

  /** Keeps his own words in the conversation's memory, and whom they answered (`asked`: he waits for something back). */
  private said(threadId: string, to: string, text: string, asked = text.trimEnd().endsWith("?")): void {
    const at = this.d.clock.now();
    this.memory.add(threadId, { at, senderName: "", text: fillPersona(text, personaOf(this.d.settings), "vi", "staff", to), mine: true });
    this.lastAnswer.set(threadId, { to, at: at.getTime(), asked, wants: WANTS_FILE.test(foldVi(text)) });
  }

  /**
   * A prepared text for a person, in the one language they wrote in: Vietnamese when in doubt, unless that audience's
   * setting is English. Only where someone chose the bilingual setting are both said.
   */
  private oneLanguage(b: Bi, o: Pick<Asked, "lang" | "persona" | "cls" | "rank">): string {
    const audience = isFamilyPlace(o.cls) && isFamilyRank(o.rank) ? "family" : o.cls === "control" || o.cls === "test" ? "control" : "staff";
    const set = langOf(this.d.settings, audience);
    return pickText(b.vi, fillPersona(b.en, o.persona, "en"), set === "vi" && o.lang === "en" ? "en" : set);
  }

  private core(name: string, data: Record<string, unknown>): Bi {
    return renderCore(name, data, this.d.templatesDir);
  }

  /** An answer to this person, in the thread or by direct message. `asks`: it waits for their yes. */
  private answerTo(o: Asked, to: Target, text: string, kind: string, asks?: boolean, images?: string[], files?: string[]): void {
    this.sendTo(to.id, to.kind, text, `${kind}:${o.e.msgId}`, { audience: "staff", zaloId: o.e.senderId }, images, files);
    this.cap.note(to.id, this.d.clock.now());
    this.said(to.id, o.e.senderId, text, asks);
  }

  private sendTo(threadId: string, threadKind: "user" | "group", text: string, key: string, reader?: { audience: ToneAudience; zaloId: string }, images?: string[], files?: string[]): void {
    this.d.outbox.enqueue(
      { threadId, threadKind, text, ...(images?.length ? { images } : {}), ...(files?.length ? { files } : {}) },
      { priority: 1, idempotencyKey: key, feature: "core-pipeline", correlationId: `msg:${key.slice(key.indexOf(":") + 1)}`, ...(reader ? { reader } : {}) },
    );
  }

  /** The management of the whole centre, not of one class. */
  private isManagement(zaloId: string): boolean {
    return this.d.directory.rolesOf(zaloId).some((r) => (r.role === "bql" || r.role === "admin") && r.classId === undefined);
  }

  private isStaff(zaloId: string): boolean {
    const staffRoles = this.d.settings.effective<OutboxSettings>("outbox").staffRoles;
    return this.d.directory.rolesOf(zaloId).some((r) => staffRoles.includes(r.role));
  }

  /**
   * Control, test and confirmed staff groups and staff DMs keep text. Family text is kept only for a group that is
   * classified main/private/one_to_one with a classId, and only when `archive.familyText` is on for that class.
   * Everything else (non-staff DMs, unknown or unclassified groups) never stores text.
   */
  private storeText(cls: ThreadClass, group: GroupRecord | null, senderIsStaff: boolean): boolean {
    if (cls === "control" || cls === "test") return true;
    if (cls === "staff" || cls === "teachers") return group?.confirmed === true;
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
