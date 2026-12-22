import type { AiAnswer, AiClient, AiStep, AiToolCall } from "../ai/types.js";
import type { CommandOutcome } from "../commands/bus.js";
import type { ActionResult } from "../commands/types.js";
import type { Bi } from "../i18n/lang.js";
import type { ToneAudience } from "../i18n/persona.js";
import type { Logger } from "../log/logger.js";
import type { Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";
import { TIMED_OUT, within } from "../time/within.js";
import { aiTools, askedOf, FIND_ACTION, foundTools, resultsStep, STAY_SILENT, THEY_AGREE, toolsFor, type Asked } from "./agent.js";
import { inventedForStaff, sentencesOf, tidy, withoutInvented } from "./checks.js";
import type { Line } from "./memory.js";
import { onlyClaimsToKeep, unkeptClaim } from "./notebook.js";
import { foldVi } from "../time/normalize-vi.js";
import { commandOf, isGrounded, isVerbatim, NEVER_FROM_AI, readBackFit, runsAtOnce, unquote, type IntentLogRow, type Tool } from "./tools.js";
import { admitsAutomated, asksIfAutomated } from "./words.js";

/**
 * One turn of conversation: the model reads the situation, calls the person's own tools by itself (looks,
 * reads what came back, looks elsewhere), and writes the answer itself. Code keeps the promises the model cannot: tools run only through the
 * command bus; a command that changes or sends something never runs here but comes back as a read-back for the person's
 * yes; staff never read a class or a score nobody gave him; a family reads only what a tool returned.
 */

/** How long what a question rests on may be read before the question is asked anyway. */
const PREPARE_MS = 45_000;
/** The prompt file (`packages/ai/prompts/conversation.v<N>.md`) and the feature name the AI ledger records. */
const CONVERSATION_PROMPT = "conversation";
const CONVERSATION_FEATURE = "core-conversation";
/** He looks, sees what is still missing and looks elsewhere, this many times at most. */
const TOOL_ROUNDS = 7;
const TOOLS_PER_ROUND = 4;
const RESULT_CHARS = 14_000;

/** Headings of the text the model reads. The scripted AI of the tests finds the new message by them. */
export const NEW_MESSAGE = "TIN MỚI";
export const TOOL_RESULT = "KẾT QUẢ";

/** What one step of the model came to. */
type Step = { reply: string; asked: Asked[]; calls: AiToolCall[]; silent: boolean; agreed: boolean };

export type FamilyCheckInput = {
  reply: string;
  /** What the tools returned as data, merged; undefined when none returned any. */
  facts: Record<string, unknown> | undefined;
  /** The tools' own plain answers. */
  said: string;
  /** The person's message and the earlier lines. */
  heard: string;
  /** His own name. */
  self: string;
};

export type TurnInput = {
  text: string;
  /** What the message carries ("[1 ảnh]"), in words. */
  attached?: string;
  /** Local files of the photos the message is about. */
  images: string[];
  /** Photos that could not be fetched. */
  lostPhotos?: number;
  quoted?: string;
  /** He may not stay silent: a tag, a reply to him, a direct message, a follow-up from staff. */
  mustAnswer: boolean;
  audience: ToneAudience;
  lang: "vi" | "en";
  /** Lines about who writes and where, in Vietnamese. */
  situation: string[];
  history: Line[];
  /** How a line's speaker is shown ("Cô Lan (quản lý)"). */
  nameOf: (l: Line) => string;
  self: string;
  tools: Tool[];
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
  /** Set when a person was already told about this message: he only says so. */
  note?: string;
  /** What he asked this person to agree to, when their answer is no plain yes or no: he judges it, and agreed it runs as it was asked. */
  offered?: { action: string; args: unknown; asked: string };
  /** `agreed`: the person asked for exactly this, in words that leave nothing open. */
  run: (action: string, args: unknown, agreed?: boolean) => Promise<CommandOutcome>;
  /** Said to the room, not to him. He answers only when he did or looked up something for it; else he keeps quiet. */
  overheard?: boolean;
  /** Another part of the system takes this message and answers it; the lines it has already sent. */
  taken?: string[];
  /** Persona words ({{me}}, {{you}}) of a tool's text, filled in for the reader. */
  fill: (text: string) => string;
};

export type TurnOutcome =
  /** `template`: the plain text of the tools, used because his own words did not pass the family check. */
  | { kind: "reply"; text: string; tools: string[]; template?: boolean; /** Pictures a tool made, sent with the answer (staff only). */ images?: string[]; /** The same for the family's group it was asked in. */ forFamily?: ActionResult["forFamily"] }
  /** Waits for the person's yes. `text`: his own sentence, with the exact command after it when the sentence leaves something open. */
  | { kind: "confirm"; tool: Tool; args: Record<string, unknown>; command: Bi; text?: string }
  /** A staff member's quiet request in their own class's thread: it ran, and its message goes to the thread. */
  | { kind: "ran"; tool: Tool; said?: Bi }
  /** The access table wants this asked in the shared group. */
  | { kind: "redirect"; tool: Tool }
  | { kind: "silent" }
  /** The person agrees to what he had asked: that very command runs. */
  | { kind: "agreed" }
  /** `why`: "unavailable" (no key), "budget", "failed" (an error or no answer in time), "unchecked" (a family reply that did not pass). */
  | { kind: "failed"; why: "unavailable" | "budget" | "failed" | "unchecked" };

type ConversationDeps = {
  ai: Pick<AiClient, "converse">;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn">;
  timeoutMs: () => number;
  enabled?: () => boolean;
  knownClass?: (code: string) => boolean;
  /** The pack's check of a family reply: why it states something the tools did not return, or undefined. */
  familyCheck?: (i: FamilyCheckInput) => string | undefined;
  /** The tool that keeps what a colleague told him, called with `{ text }`: used when he says he will remember and did not. */
  keepWith?: string;
  record?: (r: IntentLogRow) => void;
};

class TurnTimeoutError extends Error {
  constructor(ms: number) {
    super(`no answer within ${ms} ms`);
    this.name = "TurnTimeoutError";
  }
}

/** A tool that ran but changed nothing (`data.ok` false), unless it wrote that down (`data.noted`). */
const refused = (d: unknown): boolean => d !== null && typeof d === "object" && (d as { ok?: unknown }).ok === false && (d as { noted?: unknown }).noted !== true;

/** Room for an answer and the thinking before it: with less the answer was cut off, and everything done twice. */
const THINKING_ROOM = 8192;

/** What he had asked, for him to judge the answer to. */
const offeredNote = (o: NonNullable<TurnInput["offered"]>): string =>
  `Em vừa hỏi: «${cut(o.asked, 700)}». Nếu ý họ là đồng ý thì gọi ${THEY_AGREE}, việc đó được làm luôn. Không thì cứ trả lời tự nhiên theo ý họ.`;

/** The same thing asked for again, spelling aside: nobody is asked twice about it. */
function sameCall(a: { action: string; args?: unknown }, b: { action: string; args: unknown }): boolean {
  const plain = (x: unknown): string => foldVi(JSON.stringify(Object.entries((x ?? {}) as Record<string, unknown>).filter(([k, v]) => !NEVER_FROM_AI.has(k) && v !== null && v !== undefined).sort(([p], [q]) => (p < q ? -1 : 1))));
  return a.action === b.action && plain(a.args) === plain(b.args);
}
/** A tool that came back with nothing at all: left empty, he took it for an answer. */
const NOTHING_KNOWN = "Không có dữ liệu nào về việc này: em chưa biết.";

/** `open`: a record he had in front of him, not something he looked up. */
type Result = { id?: string; action: string; status: string; text: string; data?: unknown; open?: true; images?: string[]; forFamily?: ActionResult["forFamily"] };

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

/** A result as the model reads it. */
const resultText = (r: Result): string =>
  `(${r.status}):\n«${r.text}»${r.images !== undefined ? `\n(${r.images.length} ảnh kết quả được gửi kèm ngay câu trả lời này.)` : ""}${r.data !== undefined ? `\nDữ liệu: ${cut(JSON.stringify(r.data), RESULT_CHARS)}` : ""}`;

/** What he starts from: who, where, the conversation so far, the records opened for him, the message. It stays the same through the turn. */
function situationOf(i: TurnInput, now: Date, results: readonly Result[], notes: readonly string[]): string {
  const history = i.history.map((l) => `[${clockOf(l.at)}] ${l.mine ? i.self : i.nameOf(l)}: ${cut(l.text.replace(/\s*\n\s*/gu, " / "), 600)}`);
  return [
    `THÔNG TIN:\n${[`Bây giờ: ${nowLine(now)}`, ...i.situation, i.mustAnswer ? "Tin này nói với em: phải trả lời." : i.overheard === true ? "KHÔNG AI GỌI EM: tin này nói với cả phòng. Thường thì im lặng (stay_silent); chỉ lên tiếng khi rõ là có việc cho em." : "Chưa chắc tin này nói với em: không phải thì im lặng (stay_silent)."].map((x) => `- ${x}`).join("\n")}`,
    ...(i.openQuestions?.length ? [`EM ĐANG CHỜ NGƯỜI NÀY TRẢ LỜI:\n${i.openQuestions.map((x) => `- ${x}`).join("\n")}`] : []),
    ...(i.standingNotes?.length ? [`ĐIỀU NGƯỜI TA DẶN EM NHỚ:\n${i.standingNotes.map((x) => `- ${x}`).join("\n")}`] : []),
    ...results.filter((r) => r.open === true).map((r) => `HỒ SƠ ĐANG MỞ (${r.action}):\n${cut(JSON.stringify(r.data), RESULT_CHARS)}`),
    `ĐOẠN CHAT TRƯỚC ĐÓ:\n${history.length > 0 ? history.join("\n") : "(chưa có gì)"}`,
    ...(i.quoted !== undefined ? [`ĐANG TRẢ LỜI (QUOTE) TIN NÀY ${cut(i.quoted, 1700)}`] : []),
    ...(i.taken !== undefined ? [`VIỆC NÀY ĐÃ CÓ PHẦN KHÁC CỦA HỆ THỐNG LO${i.taken.length > 0 ? `, vừa nhắn: ${cut(i.taken.join(" / "), 800)}` : ", sẽ tự trả lời ở đây sau ít phút"}. Đừng làm lại hay nói lại. Chỉ trả lời nếu tin mới còn ý khác chưa ai trả lời; không thì im lặng (stay_silent).`] : []),
    `${NEW_MESSAGE}:\n${[i.text, i.attached ?? ""].filter((x) => x !== "").join(" ")}`,
    ...(i.images.length > 0 ? [`(Kèm ${i.images.length} ảnh để em xem.)`] : []),
    ...((i.lostPhotos ?? 0) > 0 ? [`(Có ${i.lostPhotos} ảnh em không tải về được: nói thật và nhờ gửi lại.)`] : []),
    ...notes.map((n) => `LƯU Ý: ${n}`),
  ].join("\n\n");
}

const errorKind = (err: unknown): Extract<TurnOutcome, { kind: "failed" }>["why"] => {
  const name = err instanceof Error ? err.name : "";
  // A provider was asked and gave an error: that is a fault, not something switched off.
  return name === "AiUnavailableError" ? ((err as { called?: boolean }).called === true ? "failed" : "unavailable") : name === "AiBudgetError" ? "budget" : "failed";
};

export class Conversation {
  constructor(private readonly d: ConversationDeps) {}

  enabled(): boolean {
    return this.d.enabled?.() ?? true;
  }

  async turn(i: TurnInput): Promise<TurnOutcome> {
    const used: string[] = [];
    const pictures: string[] = [];
    const shown: { forFamily?: ActionResult["forFamily"] } = {};
    const answer = await this.loop(i, used, pictures, shown);
    const out: TurnOutcome = answer.kind === "reply" && pictures.length > 0 && i.audience === "staff" ? { ...answer, images: pictures, ...shown } : answer;
    const tool = out.kind === "confirm" || out.kind === "ran" || out.kind === "redirect" ? out.tool.info.id : used.at(-1);
    const outcome = out.kind === "failed" ? `failed:${out.why}` : out.kind === "reply" ? (used.length > 0 ? "run" : "reply") : out.kind;
    this.d.record?.({ kind: "turn", ...(tool !== undefined ? { action: tool } : {}), outcome });
    this.d.log.info({ outcome, tools: used }, "conversation turn");
    return out;
  }

  private async loop(i: TurnInput, used: string[], pictures: string[], told: { forFamily?: ActionResult["forFamily"] }): Promise<TurnOutcome> {
    const results: Result[] = await this.opened(i);
    const ran = new Set<string>();
    const steps: AiStep[] = [];
    let shown: Tool[] = toolsFor(i.tools, [[i.text, i.quoted ?? ""].join(" "), i.history.slice(-4).map((l) => l.text).join(" ")]);
    const first: string[] = [...(i.note !== undefined ? [i.note] : []), ...(i.offered !== undefined ? [offeredNote(i.offered)] : [])];
    let refused = false;
    let rephrased = false;
    for (let round = 0; ; round++) {
      let answer: Step;
      try {
        answer = await this.ask(i, shown, results, first, steps);
      } catch (err) {
        const why = errorKind(err);
        this.d.log[why === "failed" ? "warn" : "info"]({ err: err instanceof Error ? err.name : "Error" }, "conversation: the AI gave no answer");
        // What a tool already found is still worth saying in its own plain words.
        return results.some((r) => r.status === "done" && r.open !== true) ? this.plain(i, results, used) : { kind: "failed", why };
      }
      const offered = i.offered;
      if (offered !== undefined && (answer.agreed || answer.asked.some((a) => sameCall(a, offered)))) return { kind: "agreed" };
      const note = (text: string): void => void steps.push({ kind: "note", text: `LƯU Ý: ${text}` });
      if (answer.asked.length > 0) {
        if (round >= TOOL_ROUNDS + (refused ? 1 : 0)) return this.plain(i, results, used);
        const find = answer.asked.filter((a) => a.action === FIND_ACTION);
        for (const a of find) {
          const { found, text } = foundTools(i.tools, a.args.what);
          shown = [...shown, ...found.filter((t) => !shown.includes(t))];
          results.push({ id: a.id, action: a.action, status: "đã tìm", text });
        }
        const step = await this.use(i, answer.asked.filter((a) => !find.includes(a)).slice(0, TOOLS_PER_ROUND), answer.reply, results, used, ran);
        for (const p of results.flatMap((r) => r.images ?? [])) if (!pictures.includes(p)) pictures.push(p);
        const family = results.findLast((r) => r.forFamily !== undefined)?.forFamily;
        if (family !== undefined) told.forFamily = family;
        const back = (): void => void steps.push(resultsStep(answer.calls, new Map(results.flatMap((r) => (r.id !== undefined ? [[r.id, resultText(r)] as const] : [])))));
        if (step?.kind === "confirm" && step.text === undefined && !rephrased && round < TOOL_ROUNDS - 1) {
          // He offered it without a sentence of his own: once more, so nobody is asked with the bare command.
          rephrased = true;
          back();
          note(`Em định làm việc này: ${step.command.vi}. Gọi lại đúng công cụ đó, kèm trong "ask" một câu hỏi lại tự nhiên của em, nêu đủ nơi nhận hoặc đối tượng và nguyên văn lời sẽ gửi.`);
          continue;
        }
        if (step) return step;
        back();
        if (round === TOOL_ROUNDS - 1) note("Đủ thông tin rồi, giờ trả lời, không gọi thêm công cụ.");
        continue;
      }
      const said = (problem: string): void => {
        // His own words go back with it; an empty step is no message a provider takes.
        if (answer.calls.length > 0) steps.push(resultsStep(answer.calls, new Map()));
        note(problem);
      };
      const text = tidy(cut(answer.reply, 6_000), i.lang);
      if (answer.silent && !i.mustAnswer) return { kind: "silent" };
      if (text === "") {
        if (refused) return this.plain(i, results, used);
        refused = true;
        said("Tin này nói với em, em phải trả lời một câu.");
        continue;
      }
      // Overheard talk moves him to speak only through something he did or looked up.
      if (i.overheard === true && !results.some((r) => r.status === "done" && r.open !== true)) return { kind: "silent" };
      const problem = this.problemOf(text, i, results);
      if (problem === undefined) return { kind: "reply", text, tools: [...used] };
      if (!refused) {
        refused = true;
        said(`Câu em vừa viết (“${cut(text, 300)}”) chưa đúng sự thật: ${problem}. Gọi công cụ cần thiết trước, hoặc viết lại chỉ với điều đã có.`);
        continue;
      }
      this.d.log.warn({ problem }, "conversation: the reply did not pass its check");
      if (i.audience !== "staff") {
        // What is true in it is still said; the tools' own words only when nothing is left.
        const kept = sentencesOf(text).filter((s) => this.problemOf(s, i, results) === undefined).join("").trim();
        return /\p{L}/u.test(kept) ? { kind: "reply", text: kept, tools: [...used] } : this.plain(i, results, used);
      }
      // He says he keeps it: then it is kept, in the person's own words, rather than leaving them without an answer.
      const kept = await this.keepIt(i, text, results, used);
      if (kept !== undefined) return kept;
      const rest = withoutInvented(text, this.corpus(i, results), (s) => this.unkept(s, i, results) === undefined);
      if (rest !== "") return { kind: "reply", text: rest, tools: [...used] };
      const plain = this.plain(i, results, used);
      return plain.kind === "failed" ? { kind: "reply", text: i.lang === "en" ? "Okay, got it." : "Dạ vâng ạ.", tools: [...used] } : plain;
    }
  }

  /** The records of what is being talked about, read before he starts. One that cannot be read is left out: he can still look. */
  private async opened(i: TurnInput): Promise<Result[]> {
    const read = async (o: { action: string; args: Record<string, unknown> }): Promise<Result[]> => {
      try {
        const out = await i.run(o.action, o.args);
        return out.status === "done" && out.result?.data !== undefined && !refused(out.result.data) ? [{ action: o.action, status: "done", text: "", data: out.result.data, open: true }] : [];
      } catch (err) {
        this.d.log.warn({ action: o.action, err: err instanceof Error ? err.message : "error" }, "conversation: a record could not be opened");
        return [];
      }
    };
    return (await Promise.all((i.overheard === true ? [] : (i.open ?? [])).map(read))).flat();
  }

  private async keepIt(i: TurnInput, text: string, results: Result[], used: string[]): Promise<TurnOutcome | undefined> {
    const tool = i.tools.find((t) => t.info.id === this.d.keepWith);
    if (tool === undefined || !runsAtOnce(tool) || i.text.trim() === "" || !onlyClaimsToKeep(text) || this.unkept(text, i, results) === undefined) return undefined;
    const trial: Result = { action: tool.info.id, status: "done", text: "" };
    if (this.problemOf(text, i, [...results, trial]) !== undefined) return undefined; // something else is wrong with it too
    const args = this.argsOf(i, tool, { text: i.text.trim() }, results);
    if (typeof args === "string") return undefined;
    const o = await i.run(tool.info.id, args);
    used.push(tool.info.id);
    const done: Result = { action: tool.info.id, status: o.status, text: i.fill(o.messageVi ?? ""), ...(o.result?.data !== undefined ? { data: o.result.data } : {}) };
    results.push(done);
    return this.problemOf(text, i, results) === undefined ? { kind: "reply", text, tools: [...used] } : undefined;
  }

  /** The tools' own plain answers, when his words could not be used; nothing without any. */
  private plain(i: TurnInput, results: readonly Result[], used: readonly string[]): TurnOutcome {
    const said = [...new Set(results.filter((r) => r.open !== true && r.text !== NOTHING_KNOWN && r.status === "done" && r.text !== "").map((r) => r.text))];
    if (said.length === 0) return { kind: "failed", why: i.audience === "staff" ? "failed" : "unchecked" };
    return { kind: "reply", text: said.join("\n"), tools: [...used], template: true };
  }

  private corpus(i: TurnInput, results: readonly Result[]): { seen: string; knownClass: (c: string) => boolean; photos: boolean } {
    const seen = [i.text, i.quoted ?? "", i.ownClass ?? "", ...i.situation, ...(i.openQuestions ?? []), ...(i.standingNotes ?? []), i.sheet, ...i.history.map((l) => l.text), ...results.flatMap((r) => [r.text, JSON.stringify(r.data ?? "")])].join("\n");
    return { seen, knownClass: this.d.knownClass ?? (() => false), photos: i.images.length > 0 };
  }

  /** A claim to have asked, noted or told someone that no tool of this turn did ("để em hỏi cô …" must be true). */
  private unkept(text: string, i: TurnInput, results: readonly Result[]): string | undefined {
    if (i.note !== undefined) return undefined; // a person was told before the turn began
    const done = results.filter((r) => r.status === "done").map((r) => ({ action: r.action, records: i.tools.find((t) => t.info.id === r.action)?.info.readOnly !== true && !refused(r.data) }));
    return unkeptClaim(text, done);
  }

  private problemOf(text: string, i: TurnInput, results: readonly Result[]): string | undefined {
    if (asksIfAutomated(i.text) && !admitsAutomated(text)) return "họ hỏi em có phải máy trả lời không, phải nói thật là trợ lý tự động";
    const unkept = this.unkept(text, i, results);
    if (unkept !== undefined) return unkept;
    if (i.audience === "staff") {
      const what = inventedForStaff(text, this.corpus(i, results));
      return what === undefined ? undefined : `${what} không có trong thông tin`;
    }
    const done = results.filter((r) => r.status === "done");
    const data = done.map((r) => r.data).filter((x): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x));
    return this.d.familyCheck?.({
      reply: text,
      facts: data.length === 0 ? undefined : (Object.assign({}, ...data) as Record<string, unknown>),
      said: done.map((r) => r.text).join("\n"),
      heard: [i.text, i.quoted ?? "", ...i.history.map((l) => l.text)].join("\n"),
      self: i.self,
    });
  }

  /**
   * Runs the read-only tools asked for. A command that changes something ends the turn with its read-back (only when
   * nothing else has to be looked up first). Undefined: go on with the results.
   */
  private async use(i: TurnInput, asked: readonly Asked[], reply: string, results: Result[], used: string[], ran: Set<string>): Promise<TurnOutcome | undefined> {
    const tools = asked.map((a) => ({ a, tool: i.tools.find((t) => t.info.id === a.action) }));
    const reads = tools.some((x) => x.tool !== undefined && runsAtOnce(x.tool) && x.tool.where !== "redirect");
    for (const { a, tool } of tools) {
      if (!tool) {
        results.push({ id: a.id, action: a.action, status: "không có", text: "Không có công cụ này, hoặc người này không được dùng ở đây." });
        continue;
      }
      if (tool.where === "redirect") return { kind: "redirect", tool };
      const changes = !runsAtOnce(tool);
      if (changes && reads) continue; // asked again once the look-ups are in
      const args = this.argsOf(i, tool, a.args, results);
      if (typeof args === "string") {
        results.push({ id: a.id, action: a.action, status: "chưa chạy", text: args });
        continue;
      }
      // The same thing asked for twice in one turn is one thing: a page marked three times came back with three answers.
      const once = JSON.stringify([a.action, Object.fromEntries(Object.entries(args).filter(([k]) => !NEVER_FROM_AI.has(k)))]);
      if (!changes && ran.has(once)) {
        results.push({ id: a.id, action: a.action, status: "đã làm", text: "Việc này em vừa làm ở trên rồi, không làm lại. Dùng kết quả đó, trả lời luôn." });
        continue;
      }
      if (!changes) {
        ran.add(once);
        const o = await i.run(a.action, args);
        used.push(a.action);
        results.push({ id: a.id, action: a.action, status: o.status, text: i.fill(o.messageVi ?? (o.result?.data === undefined ? NOTHING_KNOWN : "")), ...(o.result?.data !== undefined ? { data: o.result.data } : {}), ...(o.result?.images?.length ? { images: o.result.images } : {}), ...(o.result?.forFamily !== undefined ? { forFamily: o.result.forFamily } : {}) });
        continue;
      }
      // A slow connection does not keep a person waiting for a question: it goes on reading behind it.
      if (tool.info.prepare !== undefined) await Promise.race([tool.info.prepare(args), new Promise<void>((done) => setTimeout(done, PREPARE_MS).unref())]).catch((err: unknown) => this.d.log.warn({ err: err instanceof Error ? err.message : String(err), action: a.action }, "conversation: what a question rests on could not be read"));
      const own = tool.info.readBack?.(args);
      if (own !== undefined) return { kind: "confirm", tool, args, command: commandOf(tool, args), text: i.fill(own[i.lang]) };
      // A staff request that touches only its own class's thread runs there at once, with no read-back in front of families.
      if (i.quietThread === true && tool.summary.quietInThread === true && tool.where === "run") {
        const o = await i.run(a.action, args);
        used.push(a.action);
        return { kind: "ran", tool, ...(o.messageVi ? { said: { vi: o.messageVi, en: o.messageEn ?? o.messageVi } } : {}) };
      }
      const command = commandOf(tool, args);
      const sentence = a.ask ?? (reply.trim() === "" ? undefined : reply);
      const text = sentence !== undefined ? tidy(sentence, i.lang) : undefined;
      const { fit, why } = text === undefined ? { fit: "drop" as const, why: "no sentence" } : readBackFit(text, tool, args, this.d.clock.now());
      if (why !== undefined) this.d.log.info({ action: a.action, fit, why }, "conversation: the read-back was completed in plain words");
      const exact = i.lang === "en" ? `Exactly: ${command.en}` : `Cụ thể là: ${command.vi}`;
      // The exact words matter when somebody else will read them; otherwise his own question is clear enough.
      const words = (tool.info.verbatim?.length ?? 0) > 0;
      return { kind: "confirm", tool, args, command, ...(fit === "drop" || text === undefined ? {} : { text: fit === "ok" || !words ? text : `${text}\n${exact}` }) };
    }
    return undefined;
  }

  /** The arguments as the action's own schema accepts them, or why not, in words for the model. */
  private argsOf(i: TurnInput, tool: Tool, given: Record<string, unknown>, results: readonly Result[]): Record<string, unknown> | string {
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
    // His bookkeeping runs without a read-back, so a class nobody mentioned is caught here too.
    if (!runsAtOnce(tool) || tool.info.bookkeeping === true) {
      const seen = this.corpus(i, results).seen;
      for (const field of tool.info.grounded ?? []) {
        const v = args[field];
        if (typeof v !== "string" || v === i.ownClass || isGrounded(v, seen)) continue;
        return `“${v}” chưa ai nhắc tới trong đoạn chat: hỏi lại xem là lớp hay nhóm nào.`;
      }
    }
    return args;
  }

  /** One step of the model, tried twice; a missing key or a spent budget is not tried again. What it asked for is kept in `steps`. */
  private async ask(turn: TurnInput, shown: readonly Tool[], results: readonly Result[], first: readonly string[], steps: AiStep[]): Promise<Step> {
    // A tool looked at the pages and says what is on them: they are not sent (and paid for) again.
    const i = results.some((r) => r.images !== undefined) ? { ...turn, images: [] } : turn;
    const input = {
      text: situationOf(turn, this.d.clock.now(), results, first), system: `EM LÀM ĐƯỢC GÌ:\n${i.sheet}`, ...(i.images.length > 0 ? { images: i.images } : {}),
      tools: aiTools(shown, { all: i.tools.length, maySilent: !i.mustAnswer, offered: i.offered !== undefined }), steps,
    };
    const opts = { tier: i.images.length > 0 ? ("vision" as const) : ("writer" as const), feature: CONVERSATION_FEATURE, prompt: CONVERSATION_PROMPT, effort: "medium" as const, maxTokens: THINKING_ROOM, timeoutMs: 60_000 };
    const once = async (): Promise<AiAnswer> => {
      const ms = this.d.timeoutMs();
      const answer = await within(this.d.clock, ms, this.d.ai.converse(input, opts));
      if (answer === TIMED_OUT) throw new TurnTimeoutError(ms);
      return answer;
    };
    let answer: AiAnswer;
    try {
      answer = await once();
    } catch (err) {
      if (errorKind(err) !== "failed") throw err;
      // The model is not answering: once more.
      answer = await once();
    }
    if (answer.text !== "" || answer.calls.length > 0) steps.push({ kind: "asked", ...answer });
    const has = (name: string): boolean => answer.calls.some((c) => c.name === name);
    return { reply: answer.text, calls: answer.calls, asked: answer.calls.filter((c) => c.name !== STAY_SILENT && c.name !== THEY_AGREE).map(askedOf), silent: has(STAY_SILENT), agreed: has(THEY_AGREE) };
  }
}
