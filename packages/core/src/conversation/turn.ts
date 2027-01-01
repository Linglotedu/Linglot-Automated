import { basename } from "node:path";
import { z } from "zod";
import { aiIsAway, type AiAnswer, type AiClient, type AiStep, type AiToolCall } from "../ai/types.js";
import type { CommandOutcome } from "../commands/bus.js";
import type { ActionResult } from "../commands/types.js";
import type { Bi } from "../i18n/lang.js";
import type { ToneAudience } from "../i18n/persona.js";
import type { Logger } from "../log/logger.js";
import type { Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";
import { TIMED_OUT, within } from "../time/within.js";
import { aiTools, askedOf, callsInText, FIND_ACTION, foundTools, guidesFor, LOOK_AGAIN, OPEN_SKILL, JUST_LIKE, openSkill, resultsStep, searchTools, skillsOf, STAY_SILENT, THEY_AGREE, toolsFor, type Asked, type SkillSet } from "./agent.js";
import { sentencesOf, thinksAloud, tidy } from "./checks.js";
import type { Line } from "./memory.js";
import { inOne } from "./one-line.js";
import { compactVi, foldVi } from "../time/normalize-vi.js";
import { asksBack, commandOf, isVerbatim, NEVER_FROM_AI, showsAll, unquote, type IntentLogRow, type Tool, type TurnStep } from "./tools.js";

/**
 * One turn of conversation: the model reads the situation, calls the person's own tools by itself (looks,
 * reads what came back, looks elsewhere), and writes the answer itself. Code keeps the promises the model cannot: tools run only through the
 * command bus; a command that changes or sends something never runs here but comes back as a read-back for the person's
 * yes; staff never read a class or a score nobody gave him; a family reads only what a tool returned.
 */

/** How long what a question rests on may be read before the question is asked anyway. */
const PREPARE_MS = 45_000;
/** The prompt files (`packages/ai/prompts/<name>.v<N>.md`): with colleagues; with families and outsiders he answers; in a family's group where he only records. */
const PROMPTS = { staff: "conversation", family: "conversation-family", record: "conversation-record" } as const;
const promptOf = (i: Pick<TurnInput, "audience" | "onlyReminds">): string => PROMPTS[i.onlyReminds === true ? "record" : i.audience === "staff" ? "staff" : "family"];
/** The feature name the AI ledger records. */
const CONVERSATION_FEATURE = "core-conversation";
/** Reads an answer to a colleague before it goes: does it claim something nobody did? */
const CLAIM_PROMPT = "claimed-done";
/** Reads a colleague's message before a step nobody can take back (`ActionDef.onlyWhenTold`): was he told to take it? */
const TOLD_PROMPT = "told-to";
/** Reads the answer to a question of his: is it a yes to what he offered, and what else does it ask for? */
const YES_PROMPT = "agreed";
/** He looks, sees what is still missing and looks elsewhere, this many times at most. */
const TOOL_ROUNDS = 5;
/** What he asks for in one go is done in one go ("gửi bài cho cả lớp"): the rest would be promised and never done. This only stops a runaway. */
const TOOLS_PER_ROUND = 20;
const RESULT_CHARS = 10_000;

/** Headings of the text the model reads. The scripted AI of the tests finds the new message by them. */
export const NEW_MESSAGE = "TIN MỚI";
export const TOOL_RESULT = "KẾT QUẢ";

/** What one step of the model came to. */
type Step = { reply: string; asked: Asked[]; calls: AiToolCall[]; silent: boolean; agreed: boolean; liked: boolean };

export type FamilyCheckInput = {
  reply: string;
  /** What the tools returned as data, one entry for each that did; undefined when none returned any. */
  facts: readonly Record<string, unknown>[] | undefined;
  /** The tools' own plain answers. */
  said: string;
  /** The person's message and the earlier lines. */
  heard: string;
};

export type TurnInput = {
  text: string;
  /** The message he answers, for the record of the turn. */
  msgId?: string;
  /** What the message carries ("[1 ảnh]"), in words. */
  attached?: string;
  /** Local files of the photos the message is about. */
  images: string[];
  /** Opens the photos he has answered already, for a message that is about them again. */
  lookAgain?: () => Promise<Pick<TurnInput, "images" | "files">>;
  /** How many of `images`, the first ones, are such photos. */
  again?: number;
  /** What there is to say about the files the message is about: how much of each he sees, or why he does not open it. */
  files?: string[];
  /** Photos that could not be fetched or looked at. */
  lostPhotos?: number;
  quoted?: string;
  /** He may not stay silent: a tag, a reply to him, a direct message, a follow-up from staff. */
  mustAnswer: boolean;
  /** A family writes, untagged, in its own group with the centre: what they ask there is for him. */
  familyAsks?: boolean;
  /** In this family's group he only sends and likes: what they report is recorded, and he writes no answer. */
  onlyReminds?: boolean;
  /** A colleague goes on, untagged, in the talk they are having with him. */
  goesOn?: boolean;
  audience: ToneAudience;
  lang: "vi" | "en";
  /** Lines about who writes and where, in Vietnamese. */
  situation: string[];
  history: Line[];
  /** How a line's speaker is shown ("Cô Lan (quản lý)"). */
  nameOf: (l: Line) => string;
  self: string;
  tools: Tool[];
  /** Those among them that take the answer to something he wrote here lately (ActionDef.answersUs): on the table from the start. */
  atHand?: string[];
  /** Records opened for him before he reads the message (ActionDef.opens). */
  open?: { action: string; args: Record<string, unknown> }[];
  sheet: string;
  /** A GV's or TA's only class: what a request that names no class is about. */
  ownClass?: string;
  /** The thread belongs to the class this staff member works in: a request about this thread runs there at once. */
  quietThread?: boolean;
  /** Questions he asked this person here and still waits on, and what people told him to keep in mind (notebook.ts). */
  openQuestions?: string[];
  standingNotes?: string[];
  /** What the management taught him about writing to families, for a turn with a family: he does it, and does not tell it. */
  familyRules?: string[];
  /** Set when a person was already told about this message: he only says so. */
  note?: string;
  /** What he asked this person to agree to, when their answer is no plain yes or no: he judges it, and agreed it runs as it was asked. */
  offered?: { action: string; args: unknown; /** The same command for others, asked in the same question. */ also?: unknown[]; asked: string; /** Other things were said since: only the whole talk tells whether this is its yes. */ aside?: true };
  /** `agreed`: the person asked for exactly this, in words that leave nothing open. */
  run: (action: string, args: unknown, agreed?: boolean) => Promise<CommandOutcome>;
  /** Writes the message down for the people who look after him, when he said that he had. */
  noteDown?: () => void;
  /** The person has written again, and the newer turn answers for both: this one then changes nothing any more, so nothing is done twice. */
  replaced?: () => boolean;
  /** Said to the room, not to him. He answers only when he did or looked up something for it; else he keeps quiet. */
  overheard?: boolean;
  /** Overheard, but the first line after one of his own: it may well answer him. */
  afterHim?: boolean;
  /** He had just asked them something, and the message calls somebody else: the one he asked about, or the one it is meant for. */
  callsOther?: boolean;
  /** What is left of a message whose yes is already done: he answers only that. */
  rest?: string;
  /** Another part of the system takes this message and answers it; the lines it has already sent. */
  taken?: string[];
  /** Persona words ({{me}}, {{you}}) of a tool's text, filled in for the reader. */
  fill: (text: string) => string;
};

/** What the tools made for a colleague. */
type Made = Pick<ActionResult, "images" | "files">;

export type TurnOutcome =
  /** `template`: the plain text of the tools, used because his own words did not pass the family check. */
  | ({ kind: "reply"; text: string; tools: string[]; template?: boolean; /** Minutes to wait for a photo that makes the answer needless (`ActionResult`). */ unlessPhotoWithin?: number; /** Something they want done waits for a fact only they have (`data.need`): what they write next may be it. */ lacks?: true } & Made)
  /** Waits for the person's yes. `text`: his own sentence, with the exact command after it when the sentence leaves something open. `also`: what the same yes covers, for others the question names. */
  | ({ kind: "confirm"; tool: Tool; args: Record<string, unknown>; also?: Record<string, unknown>[]; command: Bi; text?: string } & Made)
  /** A staff member's quiet request in their own class's thread: it ran, and its message goes to the thread. */
  | { kind: "ran"; tool: Tool; said?: Bi }
  /** The access table wants this asked in the shared group. */
  | { kind: "redirect"; tool: Tool }
  | { kind: "silent" }
  /** A 👍 on the message is the whole answer. */
  | { kind: "like"; tools: string[] }
  /** The person agrees to what he had asked: that very command runs. */
  | { kind: "agreed"; /** What else the message asks for, still to be answered. */ more?: string }
  /** `why`: "unavailable" (no key, or nobody there to ask: `aiIsAway`), "budget", "failed" (an error or no answer in time), "unchecked" (a family reply that did not pass). */
  | { kind: "failed"; why: "unavailable" | "budget" | "failed" | "unchecked" };

type ConversationDeps = {
  ai: Pick<AiClient, "converse" | "classify" | "extract">;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn">;
  timeoutMs: () => number;
  enabled?: () => boolean;
  /** The pack's check of a family reply: why it states something the tools did not return, or undefined. */
  familyCheck?: (i: FamilyCheckInput) => string | undefined;
  record?: (r: IntentLogRow) => void;
  /** The tools in parts he opens when he needs them. */
  skills?: SkillSet;
};

class TurnTimeoutError extends Error {
  constructor(ms: number) {
    super(`no answer within ${ms} ms`);
    this.name = "TurnTimeoutError";
  }
}

/** A tool that ran but changed nothing (`data.ok` false), unless it wrote that down (`data.noted`). */
const refused = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { ok?: unknown }).ok === false && (d as { noted?: unknown }).noted !== true;
/** A tool that only wrote the words down, for want of anything better or for somebody to approve: what they asked for is not done by it. */
const onlyWritten = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { noted?: unknown }).noted === true;
/** A tool that did what it can and says what of their words it cannot (`data.missing`): he must not promise that part. */
const partly = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { missing?: unknown }).missing !== undefined;
/** A tool that did nothing for want of something they have to say. */
const lacking = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { ok?: unknown }).ok === false && typeof (d as { need?: unknown }).need === "string";
/** A tool he asked for that never ran: nobody had told him to, or something it needs was missing. */
const NOT_RUN = "chưa chạy";
/** Asked for and not done. */
const undone = (r: Result): boolean => (r.status === "done" ? refused(r.data) : [NOT_RUN, "denied", "invalid", "error"].includes(r.status));

/** A tool that names what is still to be done, or changed nothing (`data.next`, `data.nothingChanged`): he does it or says it. */
const goesOn = (d: unknown): boolean => d !== null && typeof d === "object" && (typeof (d as { next?: unknown }).next === "string" || (d as { nothingChanged?: unknown }).nothingChanged === true);
/** What he gave the tool asks for nothing (`data.nothing`), a thanks sent to the memory: no deed, and nothing left undone either. */
const asksNothing = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { nothing?: unknown }).nothing === true;
/** Asked for, not done or only in part, and no later try of the same tool did it. */
const leftUndone = (own: readonly Result[]): boolean =>
  own.some((r, n) => ((undone(r) && !asksNothing(r.data)) || partly(r.data)) && !own.slice(n + 1).some((x) => x.action === r.action && !undone(x) && !partly(x.data)));

/** A 👍 instead of an answer, as the check of his answers reads it. */
const ONLY_LIKED = "👍 (alone, without a word)";

/** How many tools he has not seen are handed to him when he says he did something and nothing did it. */
const MAY_FIT = 3;

/** Room for an answer after light reasoning. Only what is used is paid for, and an answer that found no room is asked for and paid once more. */
const THINKING_ROOM = 4096;

/** What he had asked, for him to judge the answer to. */
const offeredNote = (o: NonNullable<TurnInput["offered"]>): string =>
  `Em vừa hỏi: «${cut(o.asked, 700)}». Nếu ý họ là đồng ý thì gọi ${THEY_AGREE}, việc đó được làm luôn. Tin mới là một việc khác thì đó không phải đồng ý: làm việc mới, việc cũ cứ để chờ. Còn lại thì trả lời tự nhiên theo ý họ.`;

/** A choice of his that they name by its letter ("A em nhé"), in its own words: from a whole post in one line of the chat he read A as B. */
function chosenIn(i: TurnInput): string[] {
  const letters = new Set([...i.text.matchAll(/(?<![\p{L}\p{N}])\p{L}(?![\p{L}\p{N}\p{M}])/gu)].map((m) => m[0].toUpperCase()));
  const posts = letters.size === 0 ? [] : [i.quoted ?? "", ...i.history.filter((l) => l.mine).map((l) => l.text).reverse()];
  const choices = posts.map((p) => [...p.matchAll(/^[\s«]*(\p{L})[.):]\s+(\S.*?)»?$/gmu)].map((m) => ({ letter: (m[1] ?? "").toUpperCase(), text: m[2] ?? "" }))).find((c) => c.length > 1) ?? [];
  return choices.filter((c) => letters.has(c.letter)).map((c) => `Nếu “${c.letter}” là họ chọn trong tin em hỏi thì ý đó là: «${c.text}»`);
}

/** What he wrote is his own thinking and not for them: English to a person who writes Vietnamese. */
const toHimself = (i: TurnInput, text: string): boolean => i.lang === "vi" && thinksAloud(text);

/** What they wrote, for the two small calls, which see only the beginning of a long post. */
const saidBy = (i: TurnInput): string => [i.text, ...chosenIn(i)].join("\n");

/** The same thing asked for again, spelling and the order of a list aside: nobody is asked twice about it. */
function sameCall(a: { action: string; args?: unknown }, b: { action: string; args: unknown }): boolean {
  const plain = (x: unknown): string => foldVi(JSON.stringify(Object.entries((x ?? {}) as Record<string, unknown>).filter(([k, v]) => !NEVER_FROM_AI.has(k) && v !== null && v !== undefined)
    .map(([k, v]) => [k, Array.isArray(v) ? v.map((y) => foldVi(JSON.stringify(y))).sort() : v] as const).sort(([p], [q]) => (p < q ? -1 : 1))));
  return a.action === b.action && plain(a.args) === plain(b.args);
}
/** A tool that came back with nothing at all: left empty, he took it for an answer. */
const NOTHING_KNOWN = "Không có dữ liệu nào về việc này: em chưa biết.";

/** `open`: a record he had in front of him, not something he looked up. `as` (what `status` leaves open), `given` and `ms` are for the record of the turn. */
type Result = { id?: string; action: string; status: string; as?: string; given?: string[]; ms?: number; text: string; data?: unknown; open?: true; images?: string[]; files?: string[]; final?: true; quiet?: true; unlessPhotoWithin?: number };

const pad = (n: number): string => String(n).padStart(2, "0");
const DAYS = ["", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];
const clockOf = (d: Date): string => {
  const p = vnParts(d);
  return `${pad(p.hh)}:${pad(p.mm)}`;
};
const nowLine = (d: Date): string => {
  const p = vnParts(d);
  return `${clockOf(d)} ${DAYS[p.weekday]}, ${pad(p.d)}/${pad(p.m)}/${p.y} (giờ Việt Nam)`;
};
const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max)}…`);

/** The names of what a tool was given. */
const namesOf = (args: Record<string, unknown>): string[] => Object.keys(args).filter((k) => !NEVER_FROM_AI.has(k));
const DONE_ALREADY = "Việc này em vừa làm ở trên rồi, không làm lại. Dùng kết quả đó, trả lời luôn.";
/** What was asked for, without what he adds himself: the same thing twice in one turn is one thing. */
const onceKey = (action: string, args: Record<string, unknown>): string => JSON.stringify([action, Object.fromEntries(Object.entries(args).filter(([k]) => !NEVER_FROM_AI.has(k)))]);
/** A tool he called, as the record of the turn keeps it. */
const stepOf = (r: Result): TurnStep => ({ tool: r.action, ...(r.given?.length ? { given: r.given } : {}), as: r.as ?? (refused(r.data) ? "refused" : r.status), ...(r.ms !== undefined ? { ms: r.ms } : {}) });
/** The tool that ended the turn: it waits for a yes, ran in the thread, or is asked for elsewhere. */
const lastOf = (o: TurnOutcome | undefined): TurnStep[] => (o !== undefined && "tool" in o ? [{ tool: o.tool.info.id, ...("args" in o ? { given: namesOf(o.args) } : {}), as: o.kind }] : []);

/** A result as the model reads it. */
const resultText = (r: Result): string =>
  `(${r.status}):\n«${r.text}»${r.images !== undefined ? `\n(${r.images.length} ảnh kết quả được gửi kèm ngay câu trả lời này.)` : ""}${r.files !== undefined ? `\n(Tệp ${r.files.map((f) => basename(f)).join(", ")} được gửi kèm ngay câu trả lời này.)` : ""}${r.data !== undefined ? `\nDữ liệu: ${cut(JSON.stringify(r.data), RESULT_CHARS)}` : ""}`;

/** Whether the message is for him: the last line before it, and the only one that says so (two that disagreed made him silent to every other question of a family). */
function forHim(i: TurnInput): string {
  if (i.onlyReminds === true) return "Ghi lại điều họ báo, chuyển điều họ hỏi, rồi just_like; không viết câu nào cho họ.";
  if (i.rest !== undefined) return `Trong tin này họ đồng ý việc em vừa hỏi: việc đó em ĐÃ làm và đã báo ở tin cuối của em ở trên. Tin còn phần này nói với em, em phải trả lời hay làm nốt: «${i.rest}». Đừng làm lại hay nói lại việc đã xong.`;
  if (i.mustAnswer) return `Tin này nói với em: ${i.note === undefined ? "trả lời, hay just_like khi không có gì mới để nói" : "phải trả lời"}.`;
  if (i.callsOther === true) return "Em vừa hỏi người này, và tin này gọi tên người khác. Người được gọi chính là điều em hỏi (nhắc ai, giao cho ai) thì đây là câu trả lời cho em: làm nốt việc còn dở. Còn họ nói với người được gọi thì im lặng (stay_silent).";
  if (i.goesOn === true) return "Người này đang nói chuyện với em, nên tin này nói tiếp với em: trả lời, hay làm luôn việc họ giao. Chỉ im lặng (stay_silent) khi họ gọi rõ một người khác (“chị Lan ơi”), hoặc tin không cần đáp.";
  if (i.overheard === true && i.afterHim === true) return "Tin này đến ngay sau tin của em ở trên, nên thường là trả lời em, hỏi em hay giao việc cho em: làm luôn (về ai, việc gì thì xem tin của em). Nhưng họ gọi người khác (“chị Lan ơi”, “… chị Lan ạ”) thì là chuyện giữa họ, còn báo đã làm xong việc em nhờ thì gọi công cụ ghi lại việc đó, nếu có, rồi just_like cho họ biết em đã thấy.";
  if (i.overheard === true) return "KHÔNG AI GỌI EM: tin này nói với cả phòng. Thường thì im lặng (stay_silent); chỉ lên tiếng khi rõ là có việc cho em.";
  if (i.familyAsks === true) return "Gia đình hỏi ở nhóm riêng này là hỏi trung tâm: em trả lời, kể cả khi họ hỏi em là ai. Chỉ im lặng (stay_silent) khi họ gọi rõ người khác, hay tin không cần ai đáp.";
  return "Chưa chắc tin này nói với em: không phải thì im lặng (stay_silent).";
}

/** What he starts from: stable context first (rules, notes, open records, history) and volatile timestamp/message last for prefix caching. */
function situationOf(i: TurnInput, now: Date, results: readonly Result[], notes: readonly string[], sent: boolean): string {
  const history = i.history.map((l) => `[${clockOf(l.at)}] ${l.mine ? i.self : i.nameOf(l)}: ${cut(l.text.replace(/\s*\n\s*/gu, " / "), 600)}`);
  return [
    ...(i.familyRules?.length ? [`QUẢN LÝ DẶN EM KHI NHẮN VỚI GIA ĐÌNH (làm theo, đừng kể lại):\n${i.familyRules.map((x) => `- ${x}`).join("\n")}`] : []),
    ...(i.standingNotes?.length ? [`ĐIỀU NGƯỜI TA DẶN EM NHỚ (để biết mà trả lời; không phải việc em tự làm, việc đó xem control.help):\n${i.standingNotes.map((x) => `- ${x}`).join("\n")}`] : []),
    ...(i.openQuestions?.length ? [`EM ĐANG CHỜ NGƯỜI NÀY TRẢ LỜI:\n${i.openQuestions.map((x) => `- ${x}`).join("\n")}`] : []),
    ...results.filter((r) => r.open === true).map((r) => `HỒ SƠ ĐANG MỞ (${r.action}):\n${cut(JSON.stringify(r.data), RESULT_CHARS)}`),
    `ĐOẠN CHAT TRƯỚC ĐÓ:\n${history.length > 0 ? history.join("\n") : "(chưa có gì)"}`,
    `THÔNG TIN:\n${[`Bây giờ: ${nowLine(now)}`, ...i.situation, forHim(i)].map((x) => `- ${x}`).join("\n")}`,
    ...(i.quoted !== undefined ? [`ĐANG TRẢ LỜI (QUOTE) TIN NÀY ${cut(i.quoted, 1700)}`] : []),
    ...(i.taken !== undefined ? [`VIỆC NÀY ĐÃ CÓ PHẦN KHÁC CỦA HỆ THỐNG LO${i.taken.length > 0 ? `, vừa nhắn: ${cut(i.taken.join(" / "), 800)}` : ", sẽ tự trả lời ở đây sau ít phút"}. Đừng làm lại hay nói lại. Chỉ trả lời nếu tin mới còn ý khác chưa ai trả lời; không thì im lặng (stay_silent).`] : []),
    `${NEW_MESSAGE}:\n${[i.text, i.attached ?? ""].filter((x) => x !== "").join(" ")}`,
    ...(i.images.length === 0 ? [] : [sent
      ? `(Kèm ${i.images.length} ảnh để em xem${i.again !== undefined ? `, ${i.again} ảnh đầu họ gửi từ trước` : ""}. Chỗ gạch xóa, không đọc rõ thì nói là không đọc được, đừng đoán.)`
      : `(Kèm ${i.images.length} ảnh, em đã xem.)`]),
    ...((i.lostPhotos ?? 0) > 0 ? [`(Có ${i.lostPhotos} ảnh em không mở được: nói thật và nhờ gửi lại.)`] : []),
    ...notes.map((n) => `LƯU Ý: ${n}`),
  ].join("\n\n");
}

const errorKind = (err: unknown): Extract<TurnOutcome, { kind: "failed" }>["why"] => {
  const name = err instanceof Error ? err.name : "";
  // A provider was asked and gave an error: that is a fault, not something switched off.
  return name === "AiUnavailableError" ? ((err as { called?: boolean }).called === true ? "failed" : "unavailable") : name === "AiBudgetError" ? "budget" : "failed";
};

/** His answer with what the tools made on the way to it. */
function withMade(i: TurnInput, said: TurnOutcome, results: readonly Result[]): TurnOutcome {
  if (said.kind !== "reply" && said.kind !== "confirm") return said;
  const wait = results.findLast((r) => r.unlessPhotoWithin !== undefined)?.unlessPhotoWithin;
  const images = i.audience === "staff" ? [...new Set(results.flatMap((r) => r.images ?? []))] : [];
  const files = i.audience === "staff" ? [...new Set(results.flatMap((r) => r.files ?? []))] : [];
  // Of a tool asked twice the last answer counts: what it lacked at first it may have been given.
  const last = [...new Map(results.filter((r) => r.open !== true).map((r) => [r.action, r.data])).values()];
  return {
    ...said,
    ...(said.kind === "reply" && last.some(lacking) ? { lacks: true as const } : {}),
    ...(said.kind === "reply" && wait !== undefined ? { unlessPhotoWithin: wait } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(files.length > 0 ? { files } : {}),
  };
}

export class Conversation {
  constructor(private readonly d: ConversationDeps) {}

  enabled(): boolean {
    return this.d.enabled?.() ?? true;
  }

  async turn(i: TurnInput): Promise<TurnOutcome> {
    const used: string[] = [];
    const results: Result[] = [];
    const steps: TurnStep[] = [];
    const began = this.now();
    const record = (outcome: string, tool = used.at(-1)): void => this.d.record?.({ kind: "turn", ...(tool !== undefined ? { action: tool } : {}), outcome, ...(i.msgId !== undefined ? { msgId: i.msgId } : {}), ms: this.now() - began, steps });
    let out: TurnOutcome;
    try {
      out = (await this.agreedTo(i)) ?? withMade(i, await this.loop(i, used, results, steps), results);
    } catch (err) {
      record("error");
      throw err;
    }
    if (out.kind === "reply" && out.template === true) steps.push({ back: "tool-words" });
    if (i.replaced?.() === true) steps.push({ back: "replaced" });
    const outcome = out.kind === "failed" ? `failed:${out.why}` : out.kind === "reply" ? (used.length > 0 ? "run" : "reply") : out.kind;
    record(outcome, "tool" in out ? out.tool.info.id : undefined);
    this.d.log.info({ outcome, tools: used }, "conversation turn");
    return out;
  }

  /**
   * A yes in other words than “ừ”, read by itself first. In one step with everything else it was lost beside what the message asks for besides
   * (“Bắt đầu luôn, em đã vào được file chưa? Nhắc bài cho các bạn nhé”): he answered that, and what they had agreed to was never done. It counts
   * with the words that say it, and only when nothing is wanted otherwise: “tên bạn nào thiếu thì in đậm nhé” was once taken for a yes, and what he
   * had asked about went out as it was. Unread, or no clear yes, the turn judges it as any other message.
   */
  private async agreedTo(i: TurnInput): Promise<TurnOutcome | undefined> {
    if (i.offered === undefined || i.offered.aside === true || i.text.trim() === "") return undefined;
    // Put on another message, it is about that one.
    if (i.quoted !== undefined && !foldVi(i.quoted).includes(foldVi(i.offered.asked).slice(0, 40))) return undefined;
    try {
      const text = `ASKED:\n${cut(i.offered.asked, 1_500)}\n\nMESSAGE:\n${cut(saidBy(i), 1_000)}`;
      const { change, yes, rest } = await this.d.ai.extract(z.object({ change: z.string(), yes: z.string(), rest: z.string() }), { text }, { tier: "fast", feature: CONVERSATION_FEATURE, prompt: YES_PROMPT, effort: "none", maxTokens: 512, timeoutMs: 12_000 });
      // Its words must stand in the message as words; a yes without any is an emoji. A dash is how a model writes that there is none.
      const words = (s: string): string => ` ${foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "").join(" ")} `;
      const said = words(yes).trim() !== "" ? words(saidBy(i)).includes(words(yes)) : /\p{Extended_Pictographic}/u.test(yes) && saidBy(i).includes(yes.trim());
      return said && compactVi(change) === "" ? { kind: "agreed", ...(rest.trim() !== "" ? { more: rest.trim() } : {}) } : undefined;
    } catch (err) {
      this.d.log.info({ err: err instanceof Error ? err.name : "Error" }, "conversation: the answer to his question was not read by itself");
      return undefined;
    }
  }

  private now(): number {
    return this.d.clock.now().getTime();
  }

  /** What a tool came back with, and how long it took. */
  private async timed<T>(work: () => Promise<T>): Promise<[T, number]> {
    const from = this.now();
    const back = await work();
    return [back, this.now() - from];
  }

  private async loop(i: TurnInput, used: string[], results: Result[], did: TurnStep[]): Promise<TurnOutcome> {
    results.push(...(await this.opened(i)));
    did.push(...results.map(stepOf));
    const ran = new Set<string>();
    const steps: AiStep[] = [];
    let shown: Tool[] = toolsFor(i.tools, [[i.text, i.quoted ?? ""].join(" "), i.history.slice(-4).map((l) => l.text).join(" ")], this.d.skills, i.atHand);
    const first: string[] = [...guidesFor(shown, this.d.skills), ...(i.files ?? []), ...(i.note !== undefined ? [i.note] : []), ...(i.offered !== undefined ? [offeredNote(i.offered)] : []), ...chosenIn(i)];
    let refused = false;
    let rephrased = false;
    let searched = false;
    let doubted: "no" | "noted" | "not_done" = "no";
    let mustCall: "no" | "now" | "asked" = "no";
    for (let round = 0; ; round++) {
      let answer: Step;
      try {
        answer = await this.ask(i, shown, results, first, steps, did, mustCall === "now");
      } catch (err) {
        const why = errorKind(err);
        this.d.log[why === "failed" ? "warn" : "info"]({ err: err instanceof Error ? err.name : "Error" }, "conversation: the AI gave no answer");
        // What a tool already found is still worth saying in its own plain words.
        if (results.some((r) => r.status === "done" && r.open !== true)) return this.plain(i, results, used);
        if (why !== "failed" || i.images.length === 0) return { kind: "failed", why: why === "failed" && aiIsAway(err) ? "unavailable" : why };
        // Nobody could look at the pictures: he goes on without them and says so.
        i = { ...i, images: [], lostPhotos: (i.lostPhotos ?? 0) + i.images.length };
        continue;
      }
      if (mustCall === "now") mustCall = "asked";
      const offered = i.offered;
      if (offered !== undefined) {
        // Asked for again, all of it and nothing else: that is its yes. A part of it, or more than it, is another order.
        const put = [offered.args, ...(offered.also ?? [])].map((args) => ({ action: offered.action, args }));
        const again = put.every((p) => answer.asked.some((a) => sameCall(a, p))) && answer.asked.every((a) => put.some((p) => sameCall(a, p)));
        if (answer.agreed || again) return { kind: "agreed" };
      }
      const note = (why: string, text: string): void => {
        did.push({ back: why });
        steps.push({ kind: "note", text: `LƯU Ý: ${text}` });
      };
      if (answer.asked.length > 0) {
        if (round >= TOOL_ROUNDS + (refused ? 1 : 0)) return this.plain(i, results, used);
        const from = results.length;
        const look = answer.asked.find((a) => a.action === LOOK_AGAIN);
        const { lookAgain, ...once } = i;
        if (lookAgain !== undefined && look !== undefined) {
          const [seen, ms] = await this.timed(lookAgain);
          i = once;
          did.push({ tool: LOOK_AGAIN, as: seen.images.length > 0 ? "opened" : "nothing", ms });
          if (seen.images.length === 0) {
            steps.push(resultsStep(answer.calls, new Map([[look.id, "Ảnh đó em không mở lại được: nói thật và nhờ gửi lại."]])));
            continue;
          }
          // With the photo he starts anew; what he had looked up without it he reads in words.
          i = { ...i, images: [...seen.images, ...i.images], again: seen.images.length };
          first.push(...(seen.files ?? []), ...results.filter((r) => r.open !== true).map((r) => `Em vừa dùng ${r.action} ${resultText(r)}`));
          steps.length = 0;
          continue;
        }
        const find = answer.asked.filter((a) => a.action === FIND_ACTION || a.action === OPEN_SKILL);
        for (const a of find) {
          const { found, text } = a.action === OPEN_SKILL ? openSkill(i.tools, this.d.skills, a.args.skill) : foundTools(i.tools, a.args.what);
          shown = [...shown, ...found.filter((t) => !shown.includes(t))];
          results.push({ id: a.id, action: a.action, status: "đã tìm", as: found.length === 0 ? "nothing" : a.action === OPEN_SKILL ? String(a.args.skill) : "found", text });
        }
        // About to say he cannot: the tools he has not seen are looked through first, once.
        for (const a of searched || round >= TOOL_ROUNDS - 1 ? [] : answer.asked) {
          const what = i.tools.find((t) => t.info.id === a.action)?.info.cannot?.(a.args);
          const { found, text } = what === undefined ? { found: [], text: "" } : foundTools(i.tools.filter((t) => !shown.includes(t)), `${what} ${i.text}`);
          if (found.length === 0) continue;
          searched = true;
          shown = [...shown, ...found];
          find.push(a);
          results.push({ id: a.id, action: a.action, status: "chưa ghi", as: "look-again", text: `Khoan nói là chưa làm được. ${text}. Cái nào làm đúng việc họ nhờ thì gọi luôn; không có cái nào thì gọi lại ${a.action}.` });
        }
        const before = results.length;
        const step = await this.use(i, await this.onlyTold(i, answer.asked.filter((a) => !find.includes(a)).slice(0, TOOLS_PER_ROUND), results), answer.reply, results, used, ran);
        did.push(...results.slice(from).map(stepOf), ...lastOf(step));
        const undone = results.findLast((r) => r.final === true && r.text !== "");
        if (undone !== undefined) return { kind: "reply", text: undone.text, tools: [...used], template: true };
        const back = (): void => void steps.push(resultsStep(answer.calls, new Map(results.flatMap((r) => (r.id !== undefined ? [[r.id, resultText(r)] as const] : [])))));
        if (step?.kind === "confirm" && step.text === undefined && !rephrased && round < TOOL_ROUNDS - 1) {
          // He offered it without a sentence of his own: once more, so nobody is asked with the bare command.
          rephrased = true;
          back();
          note("no-question", `Em định làm việc này: ${step.command.vi}. Gọi lại đúng công cụ đó, kèm trong "ask" một câu hỏi lại tự nhiên của em, nêu đủ nơi nhận hoặc đối tượng và nguyên văn lời sẽ gửi.`);
          continue;
        }
        if (step) return step;
        if (answer.liked && answer.asked.length <= TOOLS_PER_ROUND && results.filter((r) => r.open !== true).every((r) => r.status === "done" && r.unlessPhotoWithin === undefined && (i.audience !== "staff" || r.quiet === true))) return { kind: "like", tools: [...used] };
        // A tool an answer sends him to is at hand in the next step, whatever part it belongs to.
        const read = results.slice(before).map(resultText).join("\n");
        shown = [...shown, ...i.tools.filter((t) => !shown.includes(t) && read.includes(t.info.id))];
        back();
        if (round === TOOL_ROUNDS - 1) note("last-round", "Đủ thông tin rồi, giờ trả lời, không gọi thêm công cụ.");
        continue;
      }
      const said = (why: string, problem: string): void => {
        // His own words go back with it; an empty step is no message a provider takes.
        if (answer.calls.length > 0) steps.push(resultsStep(answer.calls, new Map()));
        note(why, problem);
      };
      if (answer.liked) {
        // To a colleague a 👍 says that it is done: never where something was not, or was asked for and nobody did it.
        const own = results.filter((r) => r.open !== true);
        // A picture or file goes out with the words of the tool that made it.
        if (i.audience === "staff" && own.some((r) => r.images !== undefined || r.files !== undefined)) return this.plain(i, results, used);
        // The small check may be wrong: when he likes it once more, that stands.
        const short = i.audience === "staff" && (leftUndone(own) || goesOn(own.at(-1)?.data) || (!refused && (await this.claimOf(ONLY_LIKED, i, results)) !== "fine"));
        if (!short) return { kind: "like", tools: [...used] };
        if (refused) return this.plain(i, results, used);
        refused = true;
        said("only-liked", "Thả 👍 là nói đã rõ, đã xong, mà điều họ hỏi chưa ai trả lời, hay việc họ nhờ, lời họ dặn chưa có công cụ nào làm, ghi lại. Làm được thì gọi công cụ làm luôn; họ hỏi thì trả lời; không làm được thì viết một câu nói thật là chưa, và vướng gì.");
        continue;
      }
      const text = tidy(cut(answer.reply, 6_000), i.lang);
      if (answer.silent && !i.mustAnswer) {
        // They answered a question of his: what a tool did with it, or still has to know, is said in its own words.
        const acted = i.offered === undefined ? undefined : results.findLast((r) => r.open !== true && r.status === "done" && r.text !== "" && i.tools.some((t) => t.info.id === r.action && t.info.readOnly !== true));
        return acted === undefined ? { kind: "silent" } : acted.quiet === true ? { kind: "like", tools: [...used] } : { kind: "reply", text: acted.text, tools: [...used], template: true };
      }
      if (text === "") {
        if (refused) return this.plain(i, results, used);
        refused = true;
        said("empty", "Tin này nói với em, em phải trả lời một câu.");
        continue;
      }
      // A line that names one of his tools is a note to himself, and so is his thinking: it is written again, and what he cannot write goes out in the tools' own words.
      const aloud = toHimself(i, answer.reply);
      if (aloud || i.tools.some((t) => text.includes(t.info.id))) {
        if (refused) return this.plain(i, results, used);
        refused = true;
        said(aloud ? "own-thoughts" : "own-note", aloud
          ? "Câu em vừa viết là suy nghĩ của riêng em, không phải tin nhắn cho họ. Đừng nghĩ tiếp ở đây: viết đúng câu em nói với họ, mở đầu bằng tiếng Việt."
          : "Câu em vừa viết là ghi chú của riêng em (có tên công cụ), không phải tin nhắn cho họ. Viết lại đúng câu em nói với họ.");
        continue;
      }
      // Overheard talk moves him to speak only through something he did or looked up. Right under a line of his own it is mostly for him: there his words alone will do.
      if (i.overheard === true && i.afterHim !== true && !results.some((r) => r.status === "done" && r.open !== true)) return { kind: "silent" };
      // Nobody will read it: only what he did with the message counts.
      if (i.onlyReminds === true) return { kind: "reply", text, tools: used };
      const claim = await this.claimOf(text, i, results);
      if (claim !== "fine" && doubted === "no" && round >= TOOL_ROUNDS - 1) {
        doubted = claim;
        said(claim, `Câu em vừa viết (“${cut(text, 300)}”) không khớp việc thật: chưa công cụ nào làm việc đó, và em hết lượt gọi công cụ cho tin này. Viết lại cho họ, chỉ kể điều em đã làm hay đã thấy; việc chưa làm thì nói thật là chưa làm được, đừng hứa.`);
        continue;
      }
      if (claim !== "fine" && doubted === "no") {
        doubted = claim;
        // The tool for it may be one he has not seen: those that fit their words come along.
        const fit = searchTools(i.tools.filter((t) => !shown.includes(t)), [i.text, text], MAY_FIT);
        shown = [...shown, ...fit];
        said(claim, `${fit.length > 0 ? `Công cụ vừa thêm, có thể đúng việc này: ${fit.map((t) => t.info.id).join(", ")}. ` : ""}Câu em vừa viết (“${cut(text, 300)}”) không khớp việc thật: em nhận hay kể một việc mà lượt này chưa công cụ nào làm, hoặc nói chưa làm việc mà hồ sơ ghi đã làm. Trả lời xong là em dừng, nên chỉ hứa là việc bị bỏ quên. Đọc lại HỒ SƠ ĐANG MỞ: đã làm rồi thì nói đã làm, lúc nào. Chưa làm mà họ NHỜ, DẶN hay hẹn thì gọi NGAY công cụ làm đúng việc đó, dù chỉ làm được một phần; vừa nhờ làm vừa dặn cách làm thì làm việc được nhờ trước. Dặn cách làm, giờ nhắc thì đổi cài đặt; dặn cách gọi ai thì nhớ về người đó; hẹn thì đặt hẹn. Không công cụ nào làm được thì nói thật là chưa làm. Họ chỉ HỎI hay kể thì đừng tự làm: trả lời đúng điều họ hỏi, thấy nên làm thì hỏi họ có muốn không. Đã làm rồi hay chưa mà không rõ thì tra lại, đừng đoán. Viết lại thì đừng nói đã làm hay sẽ làm điều chưa có. Họ chưa thấy câu đó, và đây là máy soát câu của em, không phải họ sửa em: trả lời như lần đầu, đừng nói là sửa lại, đừng ghi lại lỗi này.`);
        continue;
      }
      // Told that nothing was done, he promises it once more or only says that he heard it: an order of cô Hà's was lost so (25/12). Now words alone will not do.
      if (claim !== "fine" && (claim === "not_done" || doubted === "not_done") && i.audience === "staff" && mustCall === "no" && round < TOOL_ROUNDS - 1) {
        mustCall = "now";
        said(`${claim}, must-call`, `Em lại chỉ nói (“${cut(text, 300)}”), chưa công cụ nào làm gì. Bước này gọi công cụ: họ nhờ hay dặn thì công cụ làm đúng việc đó (việc nào phải hỏi họ trước thì công cụ tự hỏi), họ chỉ hỏi thì công cụ tra lại cho đúng. Đây vẫn là máy soát câu của em: đừng ghi lại lỗi này, đừng xin lỗi họ vì nó.`);
        continue;
      }
      // Twice he says that he wrote it down, and no tool did: then it is written down here.
      if (claim === "noted" && i.replaced?.() !== true) i.noteDown?.();
      const problem = i.audience === "staff" ? undefined : this.problemOf(text, i, results);
      if (problem === undefined) return { kind: "reply", text, tools: [...used] };
      if (!refused) {
        refused = true;
        said("family-check", `Câu em vừa viết (“${cut(text, 300)}”) chưa đúng: ${problem}. Gọi công cụ cần thiết trước, hoặc viết lại chỉ với điều đã có.`);
        continue;
      }
      this.d.log.warn({ problem }, "conversation: the reply did not pass its check");
      // What is true in it is still said; the tools' own words only when nothing is left.
      const kept = sentencesOf(text).filter((s) => this.problemOf(s, i, results) === undefined).join("").trim();
      return /\p{L}/u.test(kept) ? { kind: "reply", text: kept, tools: [...used] } : this.plain(i, results, used);
    }
  }

  /** The records of what is being talked about, read before he starts. One that cannot be read is left out: he can still look. */
  private async opened(i: TurnInput): Promise<Result[]> {
    const read = async (o: { action: string; args: Record<string, unknown> }): Promise<Result[]> => {
      try {
        const [out, ms] = await this.timed(() => i.run(o.action, o.args));
        return out.status === "done" && out.result?.data !== undefined && !refused(out.result.data) ? [{ action: o.action, status: "done", as: "open", given: namesOf(o.args), ms, text: "", data: out.result.data, open: true }] : [];
      } catch (err) {
        this.d.log.warn({ action: o.action, err: err instanceof Error ? err.message : "error" }, "conversation: a record could not be opened");
        return [];
      }
    };
    return (await Promise.all((i.overheard === true ? [] : (i.open ?? [])).map(read))).flat();
  }

  /** The tools' own plain answers, when his words could not be used; nothing without any. */
  private plain(i: TurnInput, results: readonly Result[], used: readonly string[]): TurnOutcome {
    const done = results.filter((r) => r.open !== true && r.text !== NOTHING_KNOWN && r.status === "done" && r.text !== "");
    // What he did counts; what he only looked up on the way there answers something else (a whole page of the guide once stood under it).
    const did = done.filter((r) => i.tools.some((t) => t.info.id === r.action && t.info.readOnly !== true));
    const said = [...new Set((did.length > 0 ? did : done).map((r) => r.text))];
    if (said.length === 0) return { kind: "failed", why: i.audience === "staff" ? "failed" : "unchecked" };
    return { kind: "reply", text: said.join("\n"), tools: [...used], template: true };
  }

  /** The chat before the message, as the two small calls read it. */
  private chatOf(i: TurnInput): string {
    return i.history.slice(-8).map((l) => `[${clockOf(l.at)}] ${l.mine ? i.self : i.nameOf(l)}: ${cut(l.text, 300)}`).join("\n") || "(nothing)";
  }

  /**
   * The calls that may run. A step nobody can take back is left out, with the reason, when the person did not tell him to take it: “em gỡ tin đó
   * chưa” is a question. Unread, it is not taken: asking them is no harm.
   */
  private async onlyTold(i: TurnInput, asked: Asked[], results: Result[]): Promise<Asked[]> {
    const steps = asked.flatMap((a) => { const tool = i.tools.find((t) => t.info.id === a.action); return tool?.info.onlyWhenTold === true ? [{ a, line: commandOf(tool, a.args).vi }] : []; });
    if (steps.length === 0) return asked;
    // What they reply to stands apart: “thầy cô nhắn bạn ấy giúp em nhé” in a post of his own is no order of theirs.
    const to = i.quoted === undefined ? "" : `\n\nREPLIES TO:\n${cut(i.quoted, 700)}`;
    const heard = `CHAT:\n${this.chatOf(i)}\n\nMESSAGE:\n${cut(saidBy(i), 1000)}${to}\n\nSTEPS:\n${steps.map((s, n) => `${n + 1}. ${s.line}`).join("\n")}`;
    let told: number[] = [];
    try {
      told = (await this.d.ai.extract(z.object({ told: z.array(z.number().int()) }), { text: heard }, { tier: "fast", feature: CONVERSATION_FEATURE, prompt: TOLD_PROMPT, effort: "none", maxTokens: 256, timeoutMs: 12_000 })).told;
    } catch (err) {
      this.d.log.warn({ err: err instanceof Error ? err.name : "Error" }, "conversation: a step was not taken, its order went unread");
    }
    const not = steps.filter((_, n) => !told.includes(n + 1)).map((s) => s.a);
    for (const a of not) results.push({ id: a.id, action: a.action, status: NOT_RUN, as: "not-told", given: namesOf(a.args), text: "Họ không bảo em làm việc này: họ hỏi, kể, hay nhờ việc khác. Em chưa làm, đừng nói là đã làm. Trả lời đúng điều họ hỏi; thấy nên làm thì hỏi họ có muốn không." });
    return asked.filter((a) => !not.includes(a));
  }

  /**
   * What the answer tells a colleague that nobody did: `not_done`, “em thu hồi ngay đây ạ” with nothing taken back; `noted`, “em ghi lại rồi ạ” with
   * nothing written down. Judged by meaning, against what he had before him and what the tools did; not asked when they did all they were asked
   * for: one thing done does not speak for another that was not. Unread, the answer goes out as it is.
   */
  private async claimOf(text: string, i: TurnInput, results: readonly Result[]): Promise<"fine" | "noted" | "not_done"> {
    const own = results.filter((r) => r.open !== true);
    // Asked for twice, or held back for a better tool, it says nothing of its own.
    const writes = own.filter((r) => r.as !== "again" && r.as !== "look-again" && i.tools.some((t) => t.info.id === r.action && t.info.readOnly !== true));
    if (writes.length > 0 && writes.every((r) => r.status === "done" && !refused(r.data) && !onlyWritten(r.data) && !partly(r.data))) return "fine";
    const did = own.map((r) => `${r.action} (${undone(r) ? "not done" : onlyWritten(r.data) ? "only written down" : r.status}): ${r.text === "" ? "(only looked up)" : cut(r.text, 400)}`);
    const deeds = (d: unknown): string => cut(JSON.stringify((d as { iDid?: unknown } | null | undefined)?.iDid ?? d), 1_500);
    const known = [...i.situation, ...results.filter((r) => r.open === true).map((r) => deeds(r.data))];
    const pictures = results.flatMap((r) => r.images ?? []).length;
    const files = results.flatMap((r) => r.files ?? []).length;
    const heard = `KNOWN:\n${known.join("\n") || "(nothing)"}\n\nCHAT:\n${this.chatOf(i)}\n\nMESSAGE:\n${cut(saidBy(i), 1000)}\n\nRESULTS:\n${did.join("\n") || "(no tool was used)"}\n(${pictures === 0 ? "no picture goes" : `${pictures} pictures go`} with the answer${files === 0 ? "" : `, and ${files} file(s)`})\n\nANSWER:\n${text}`;
    try {
      const { choice } = await this.d.ai.classify(["fine", "noted", "not_done"], { text: heard }, { tier: "fast", feature: CONVERSATION_FEATURE, prompt: CLAIM_PROMPT, effort: "none", maxTokens: 128, timeoutMs: 12_000 });
      return choice === "noted" && own.some((r) => partly(r.data) || onlyWritten(r.data)) ? "fine" : choice; // the tool wrote it down itself
    } catch (err) {
      this.d.log.info({ err: err instanceof Error ? err.name : "Error" }, "conversation: an answer went out unread");
      return "fine";
    }
  }

  /** Why a reply to a family may not go out: it states a fact that nobody showed him. */
  private problemOf(text: string, i: TurnInput, results: readonly Result[]): string | undefined {
    const done = results.filter((r) => r.status === "done");
    const data = done.map((r) => r.data).filter((x): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x));
    return this.d.familyCheck?.({
      reply: text,
      facts: data.length === 0 ? undefined : data,
      said: done.map((r) => r.text).join("\n"),
      heard: [i.text, i.quoted ?? "", ...i.history.map((l) => l.text)].join("\n"),
    });
  }

  /**
   * Runs the read-only tools asked for. A command that changes something ends the turn with its read-back (only when
   * nothing else has to be looked up first). Undefined: go on with the results.
   */
  private async use(i: TurnInput, asked: readonly Asked[], reply: string, results: Result[], used: string[], ran: Set<string>): Promise<TurnOutcome | undefined> {
    const tools = asked.map((a) => ({ a, tool: i.tools.find((t) => t.info.id === a.action) }));
    const reads = tools.some((x) => x.tool !== undefined && !asksBack(x.tool) && x.tool.where !== "redirect");
    for (const { a, tool } of tools) {
      if (!tool) {
        results.push({ id: a.id, action: a.action, status: "không có", as: "unknown", text: "Không có công cụ này, hoặc người này không được dùng ở đây." });
        continue;
      }
      if (tool.where === "redirect") return { kind: "redirect", tool };
      const changes = asksBack(tool);
      if (changes && reads) continue; // asked again once the look-ups are in
      if (tool.info.readBack !== undefined) {
        const step = await this.askOwn(i, tool, tools.filter((x) => x.tool === tool).map((x) => x.a), results, used, ran);
        if (step !== undefined) return step;
        continue;
      }
      const args = this.argsOf(i, tool, a.args);
      if (typeof args === "string") {
        results.push({ id: a.id, action: a.action, status: NOT_RUN, as: "invalid", given: namesOf(a.args), text: args });
        continue;
      }
      // The same thing asked for twice in one turn is one thing.
      const once = onceKey(a.action, args);
      if (!changes && ran.has(once)) {
        results.push({ id: a.id, action: a.action, status: "đã làm", as: "again", text: DONE_ALREADY });
        continue;
      }
      if (!changes) {
        if (tool.info.readOnly !== true && i.replaced?.() === true) return { kind: "silent" };
        ran.add(once);
        const [o, ms] = await this.timed(() => i.run(a.action, args));
        used.push(a.action);
        results.push({ id: a.id, action: a.action, status: o.status, given: namesOf(args), ms, text: i.fill(o.messageVi ?? (o.result?.data === undefined ? NOTHING_KNOWN : "")), ...(o.result?.data !== undefined ? { data: o.result.data } : {}), ...(o.result?.images?.length ? { images: o.result.images } : {}), ...(o.result?.files?.length ? { files: o.result.files } : {}), ...(o.result?.final === true ? { final: true as const } : {}), ...(o.result?.quiet === true ? { quiet: true as const } : {}), ...(o.result?.unlessPhotoWithin !== undefined ? { unlessPhotoWithin: o.result.unlessPhotoWithin } : {}) });
        continue;
      }
      // A staff request that touches only its own class's thread runs there at once, with no read-back in front of families.
      if (i.quietThread === true && tool.summary.quietInThread === true && tool.where === "run") {
        const o = await i.run(a.action, args, true);
        used.push(a.action);
        return { kind: "ran", tool, ...(o.messageVi ? { said: { vi: o.messageVi, en: o.messageEn ?? o.messageVi } } : {}) };
      }
      const command = commandOf(tool, args);
      // His own question; a reply without one asks nothing, so the exact command is asked instead.
      const sentence = a.ask ?? (reply.includes("?") && !toHimself(i, reply) ? reply : undefined);
      if (sentence === undefined) return { kind: "confirm", tool, args, command };
      const text = tidy(sentence, i.lang);
      const exact = i.lang === "en" ? `Exactly: ${command.en}` : `Cụ thể là: ${command.vi}`;
      return { kind: "confirm", tool, args, command, text: showsAll(text, tool, args) ? text : `${text}\n${exact}` };
    }
    return undefined;
  }

  /**
   * A tool with a question of its own (`ActionDef.readBack`), asked for once or for several (two students' work): one question names them all,
   * and one yes is for all of it. Where it finds nothing to ask about it changes nothing, and says why.
   */
  private async askOwn(i: TurnInput, tool: Tool, asked: readonly Asked[], results: Result[], used: string[], ran: Set<string>): Promise<TurnOutcome | undefined> {
    const put: { args: Record<string, unknown>; text: string }[] = [];
    const said: string[] = [];
    for (const a of asked) {
      if (results.some((r) => r.id === a.id)) continue;
      const args = this.argsOf(i, tool, a.args);
      if (typeof args === "string") {
        results.push({ id: a.id, action: a.action, status: NOT_RUN, as: "invalid", given: namesOf(a.args), text: args });
        continue;
      }
      const once = onceKey(a.action, args);
      if (ran.has(once)) {
        results.push({ id: a.id, action: a.action, status: "đã làm", as: "again", text: DONE_ALREADY });
        continue;
      }
      // A slow connection does not keep a person waiting for a question: it goes on reading behind it.
      if (tool.info.prepare !== undefined) await Promise.race([tool.info.prepare(args), new Promise<void>((done) => setTimeout(done, PREPARE_MS).unref())]).catch((err: unknown) => this.d.log.warn({ err: err instanceof Error ? err.message : String(err), action: a.action }, "conversation: what a question rests on could not be read"));
      const own = tool.info.readBack?.(args);
      if (own !== undefined) {
        const text = i.fill(own[i.lang]);
        if (!put.some((p) => p.text === text)) put.push({ args, text });
        continue;
      }
      ran.add(once);
      const [o, ms] = await this.timed(() => i.run(a.action, args));
      used.push(a.action);
      const text = i.fill(o.messageVi ?? NOTHING_KNOWN);
      said.push(text);
      results.push({ id: a.id, action: a.action, status: o.status, given: namesOf(args), ms, text, ...(o.result?.data !== undefined ? { data: o.result.data } : {}), ...(o.result?.final === true ? { final: true as const } : {}) });
    }
    const [first, ...also] = put;
    if (first === undefined) return undefined;
    return { kind: "confirm", tool, args: first.args, ...(also.length > 0 ? { also: also.map((p) => p.args) } : {}), command: commandOf(tool, first.args), text: [...said, ...inOne(put.map((p) => ({ vi: p.text, en: p.text }))).map((q) => q[i.lang])].join("\n") };
  }

  /** The arguments as the action's own schema accepts them, or why not, in words for the model. */
  private argsOf(i: TurnInput, tool: Tool, given: Record<string, unknown>): Record<string, unknown> | string {
    const raw: Record<string, unknown> = Object.fromEntries(Object.entries(given).filter(([k, v]) => !NEVER_FROM_AI.has(k) && v !== null && v !== ""));
    const withClass = i.ownClass !== undefined && raw.classId === undefined ? tool.info.args.safeParse({ ...raw, classId: i.ownClass }) : undefined;
    const parsed = withClass?.success === true ? withClass : tool.info.args.safeParse(raw);
    if (!parsed.success || parsed.data === null || typeof parsed.data !== "object") {
      const where = parsed.success ? "" : parsed.error.issues.map((x) => `${x.path.join(".") || "args"}: ${x.message}`).join("; ");
      return `Thiếu hoặc sai thông tin (${cut(where, 300)}). Tự điền nếu đoán được từ đoạn chat, không thì hỏi lại một câu ngắn.`;
    }
    const args = parsed.data as Record<string, unknown>;
    const heard = [i.text, ...i.history.filter((l) => !l.mine).map((l) => l.text), ...(tool.info.bookkeeping === true ? [i.quoted ?? ""] : [])].join("\n");
    for (const field of tool.info.verbatim ?? []) {
      const v = args[field];
      if (typeof v !== "string") continue;
      args[field] = unquote(v);
      // A family's notice carries their own words: what the model shortened or rephrased is replaced by the message itself.
      if ((tool.info.family === "notice" || tool.info.bookkeeping === true) && !isVerbatim(v, heard)) args[field] = i.text.normalize("NFC").trim();
    }
    return args;
  }

  /** One step of the model, tried twice; a missing key or a spent budget is not tried again. What it asked for is kept in `steps`. */
  private async ask(turn: TurnInput, shown: readonly Tool[], results: readonly Result[], first: readonly string[], steps: AiStep[], did: TurnStep[], mustCall = false): Promise<Step> {
    // A tool made the pictures of this answer: the photos he was sent are not looked at (and paid for) again.
    const i = results.some((r) => r.images !== undefined) ? { ...turn, images: [] } : turn;
    const sent = i.images.length > 0;
    const input = {
      text: situationOf(turn, this.d.clock.now(), results, first, sent), ...(i.sheet === "" ? {} : { system: `EM LÀM ĐƯỢC GÌ:\n${i.sheet}` }), ...(sent ? { images: i.images } : {}),
      tools: aiTools(shown, { all: i.tools.length, maySilent: !i.mustAnswer, mayLike: i.note === undefined, staff: i.audience === "staff", offered: i.offered !== undefined, lookAgain: i.lookAgain !== undefined, skills: i.tools.length > shown.length ? skillsOf(i.tools, this.d.skills) : [] }), steps, ...(mustCall ? { mustCall } : {}),
    };
    // One model for the whole talk, with a picture or without. Low reasoning keeps chat fast and cheap while picking tools reliably.
    const opts = { tier: "writer", feature: CONVERSATION_FEATURE, prompt: promptOf(i), effort: "low", maxTokens: THINKING_ROOM } as const;
    const once = async (): Promise<AiAnswer> => {
      const ms = this.d.timeoutMs();
      const from = this.now();
      try {
        const answer = await within(this.d.clock, ms, this.d.ai.converse(input, opts));
        if (answer === TIMED_OUT) throw new TurnTimeoutError(ms);
        did.push({ ai: this.now() - from });
        return answer;
      } catch (err) {
        did.push({ ai: this.now() - from, as: err instanceof TurnTimeoutError ? "timeout" : errorKind(err) });
        throw err;
      }
    };
    let answer: AiAnswer;
    try {
      answer = await once();
    } catch (err) {
      if (errorKind(err) !== "failed" || err instanceof TurnTimeoutError) throw err;
      // Fast transient provider failure: try once more.
      answer = await once();
    }
    const inText = answer.calls.length === 0 ? callsInText(answer.text, [STAY_SILENT, JUST_LIKE, THEY_AGREE, ...turn.tools.map((t) => t.info.id)]) : undefined;
    if (inText !== undefined) answer = inText;
    if (answer.text !== "" || answer.calls.length > 0) steps.push({ kind: "asked", ...answer });
    const has = (name: string): boolean => answer.calls.some((c) => c.name === name);
    return { reply: answer.text, calls: answer.calls, asked: answer.calls.filter((c) => c.name !== STAY_SILENT && c.name !== THEY_AGREE && c.name !== JUST_LIKE).map(askedOf), silent: has(STAY_SILENT), agreed: has(THEY_AGREE), liked: has(JUST_LIKE) };
  }
}
