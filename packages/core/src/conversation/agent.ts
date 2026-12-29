import type { AiStep, AiTool, AiToolCall } from "../ai/types.js";
import { foldVi } from "../time/normalize-vi.js";
import { argsSchemaFor, runsAtOnce, type Tool } from "./tools.js";

/**
 * What the model is handed as tools of its own (`AiClient.converse`), and which of them. A person of the management may
 * use about a hundred actions; a model shown all of them picks the wrong one far more often than one shown the few that fit,
 * and every description is paid for again with each message. So a short fixed list is always there, the few others that fit the
 * words of the talk stand beside it, and the rest is in parts (`SkillSet`, listed by the pack) that he opens with `open_skill`.
 * Without parts, `find_action` searches in his own words.
 */

export type SkillSet = {
  /** Tools of nearly every talk, always there. */
  always: readonly string[];
  skills: readonly {
    id: string;
    /** What it is for, in Vietnamese: one line of the list he chooses from. */
    what: string;
    /** How to do this kind of work, read only when it is opened or one of its tools is on the table. */
    guide?: string;
    tools: readonly string[];
  }[];
};

export const STAY_SILENT = "stay_silent";
/** A family only told him something: a 👍 on their message is the whole answer. */
export const JUST_LIKE = "just_like";
export const THEY_AGREE = "they_agree";
export const FIND_ACTION = "find_action";
export const OPEN_SKILL = "open_skill";
/** The photos he has answered already, once more (`TurnInput.lookAgain`). */
export const LOOK_AGAIN = "look_again";
/** Actions shown beside the ones that are always there when no SkillSet is given. */
const SHOWN = 12;
const FOUND = 6;
/** The argument that carries his question before something is changed or sent. */
const ASK = "ask";

const words = (s: string): string[] => {
  const w = foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((x) => x !== "");
  // Most Vietnamese words are two syllables: "bai tap" says more than "bai" and "tap".
  return [...w, ...w.slice(1).map((x, k) => `${w[k]!} ${x}`)];
};

const textOf = (t: Tool): string =>
  [t.info.id.replace(/\./gu, " "), t.info.description?.vi, t.info.description?.en, t.intent?.label.vi, t.intent?.label.en, t.intent?.example.vi, t.intent?.example.en, ...(t.info.examples ?? []).flatMap((x) => [x.vi, x.en])].filter((x) => x !== undefined).join(" . ");

/** The tools whose descriptions fit `queries` best (BM25), the first query counting most. */
export function searchTools(tools: readonly Tool[], queries: readonly string[], max: number): Tool[] {
  const docs = tools.map((t) => words(textOf(t)));
  const mean = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  const holding = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) holding.set(w, (holding.get(w) ?? 0) + 1);
  const scored = tools.map((tool, k) => {
    const doc = docs[k]!;
    const count = new Map<string, number>();
    for (const w of doc) count.set(w, (count.get(w) ?? 0) + 1);
    const score = queries.reduce((sum, q, n) => sum + [...new Set(words(q))].reduce((s, w) => {
      const f = count.get(w) ?? 0;
      const have = holding.get(w) ?? 0;
      return f === 0 ? s : s + Math.log(1 + (docs.length - have + 0.5) / (have + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + (0.75 * doc.length) / mean)));
    }, 0) / (n + 1), 0);
    return { tool, score };
  });
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).map((x) => x.tool);
}

/** Never searched for without a list of the pack: the sources he reads from (one `<source>.open` each), and what he keeps or passes on by himself. */
const kept = (t: Tool): boolean => t.info.id.endsWith(".open") || t.info.bookkeeping === true || t.info.family === "notice";

/**
 * The fixed ones first and in the same order each time so provider prefix caching hits across messages.
 * With a `SkillSet`, only `set.always` is sent initially and the model opens specialized buckets via `open_skill`.
 */
export function toolsFor(tools: readonly Tool[], queries: readonly string[], set?: SkillSet, atHand: readonly string[] = []): Tool[] {
  if (tools.length <= SHOWN) return [...tools];
  if (set !== undefined) {
    const byId = new Map(tools.map((t) => [t.info.id, t]));
    // Those at hand stand behind the ones that are always there, so that these stay in the provider's cache.
    return [...new Set([...set.always, ...atHand])].flatMap((id) => {
      const t = byId.get(id);
      return t === undefined ? [] : [t];
    });
  }
  const rest = tools.filter((t) => !kept(t));
  return [...tools.filter(kept), ...(rest.length <= SHOWN ? rest : searchTools(rest, queries, SHOWN))];
}

/** The parts this person has something in that is not on the table yet. */
export const skillsOf = (tools: readonly Tool[], set: SkillSet | undefined): SkillSet["skills"] =>
  (set?.skills ?? []).filter((s) => tools.some((t) => s.tools.includes(t.info.id)));

/** How the work of the tools on the table is done. */
export const guidesFor = (shown: readonly Tool[], set: SkillSet | undefined): string[] =>
  skillsOf(shown, set).flatMap((s) => (s.guide !== undefined ? [s.guide] : []));

/** `open_skill`: every tool of that part this person may use. */
export function openSkill(tools: readonly Tool[], set: SkillSet | undefined, id: unknown): { found: Tool[]; text: string } {
  const skill = skillsOf(tools, set).find((s) => s.id === id);
  if (skill === undefined) return { found: [], text: "Không có phần này." };
  const found = tools.filter((t) => skill.tools.includes(t.info.id));
  return { found, text: [`Dùng được từ giờ: ${found.map((t) => t.info.id).join(", ")}.`, ...(skill.guide !== undefined ? [skill.guide] : [])].join(" ") };
}

function asAiTool(t: Tool): AiTool {
  const example = t.info.examples?.[0]?.vi ?? t.intent?.example.vi;
  const schema = argsSchemaFor(t.info.args);
  const changes = !runsAtOnce(t);
  const parameters = {
    ...schema, type: "object",
    properties: {
      ...((schema.properties ?? {}) as Record<string, unknown>),
      ...(changes ? { [ASK]: { type: "string", description: "Câu em hỏi lại trước khi làm: tự nhiên, nêu nơi nhận hay đối tượng và nguyên văn lời sẽ gửi." } } : {}),
    },
    ...(changes ? { required: [...((schema.required ?? []) as string[]), ASK] } : {}),
  };
  return {
    name: t.info.id,
    description: [t.info.description?.vi ?? t.intent?.label.vi ?? t.info.id, ...(example !== undefined ? [`Ví dụ: “${example}”.`] : []), ...(changes ? ["Có thay đổi: người ta đồng ý rồi mới làm."] : [])].join(" ").replace(/\{\{me\}\}/giu, "em"),
    parameters,
  };
}

const LIKE_COLLEAGUE = "Thả 👍 vào tin này thay cho câu trả lời: họ dặn, báo một điều, cảm ơn, hay nhờ một việc đã làm xong mà không có gì mới để nói. Gọi cùng lúc với công cụ làm việc đó, hay sau khi nó xong. Họ hỏi, việc chưa làm được, còn thiếu gì, hay em làm khác lời họ thì viết, đừng thả.";

/** Everything the model may call in this step. */
export function aiTools(shown: readonly Tool[], o: { all: number; maySilent: boolean; mayLike?: boolean; /** He speaks with a colleague. */ staff?: boolean; offered: boolean; lookAgain?: boolean; skills?: SkillSet["skills"] }): AiTool[] {
  const none = { type: "object", properties: {} };
  const skills = o.skills ?? [];
  return [
    // First, so it stands in the part of the request that stays the same.
    ...(skills.length > 0 ? [{
      name: OPEN_SKILL, description: `Mở thêm công cụ của một phần việc khi những cái đang có không làm đúng việc này, cả khi họ chỉ báo một điều cần ghi lại:\n${skills.map((s) => `${s.id}: ${s.what}`).join("\n")}`,
      parameters: { type: "object", properties: { skill: { type: "string", enum: skills.map((s) => s.id) } }, required: ["skill"] },
    }] : []),
    ...shown.map(asAiTool),
    ...(skills.length === 0 && o.all > shown.length ? [{ name: FIND_ACTION, description: "Tìm thêm công cụ khi những cái đang có không làm được việc này.", parameters: { type: "object", properties: { what: { type: "string", description: "Việc cần làm, nói bằng lời." } }, required: ["what"] } }] : []),
    ...(o.maySilent ? [{ name: STAY_SILENT, description: "Im lặng: tin này không nói với em, hay không cần ai trả lời.", parameters: none }] : []),
    ...(o.mayLike === true ? [{ name: JUST_LIKE, description: o.staff === true ? LIKE_COLLEAGUE : "Thả 👍 vào tin này thay cho câu trả lời: khi họ chỉ báo một điều, không hỏi gì. Thả 👍 không ghi lại gì: họ nói lý do nộp muộn, xin nghỉ, hay đã làm xong thì PHẢI gọi công cụ ghi việc đó cùng lúc với cái này.", parameters: none }] : []),
    ...(o.offered ? [{ name: THEY_AGREE, description: "CHỈ khi tin mới trả lời đúng câu em vừa hỏi, và ý là đồng ý: việc đó được làm luôn. Muốn khác đi ở chỗ nào đó, nhờ một việc khác hay hỏi chuyện khác thì không phải đồng ý: làm điều tin mới nói.", parameters: { type: "object", properties: { words: { type: "string", description: "Những chữ trong tin mới cho thấy họ đồng ý với đúng việc đó." } }, required: ["words"] } }] : []),
    ...(o.lookAgain === true ? [{ name: LOOK_AGAIN, description: "Xem lại ảnh họ gửi lúc nãy: em đã xem và trả lời rồi, giờ không còn thấy ảnh nữa. Tin mới hỏi thêm, nhờ thêm hay nói khác đi về điều trong ảnh thì gọi cái này trước, đừng trả lời theo trí nhớ. Tin mới nói chuyện khác thì không gọi.", parameters: none }] : []),
  ];
}

export type Asked = { id: string; action: string; args: Record<string, unknown>; ask?: string };

/** A call with his question taken out of the arguments. */
export function askedOf(c: AiToolCall): Asked {
  const { [ASK]: ask, ...args } = c.args;
  return { id: c.id, action: c.name, args, ...(typeof ask === "string" && ask.trim() !== "" ? { ask } : {}) };
}

/** `find_action`: the tools that fit his own words, in words; they are handed to him with the next step. */
export function foundTools(tools: readonly Tool[], what: unknown): { found: Tool[]; text: string } {
  const found = searchTools(tools, [typeof what === "string" ? what : ""], FOUND);
  return { found, text: found.length > 0 ? `Dùng được từ giờ: ${found.map((t) => `${t.info.id} (${t.info.description?.vi ?? t.intent?.label.vi ?? ""})`).join("; ")}` : "Không có công cụ nào cho việc này ở đây." };
}

/** What a call that was not run comes back with. */
export const LATER = "(để sau): chưa làm, cần thì gọi lại.";

/** One result for each call, as the providers demand; a call that was put off says so. */
export function resultsStep(calls: readonly AiToolCall[], texts: ReadonlyMap<string, string>): AiStep {
  return { kind: "results", results: calls.map((c) => ({ id: c.id, name: c.name, text: texts.get(c.id) ?? LATER })) };
}
