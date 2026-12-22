import type { AiStep, AiTool, AiToolCall } from "../ai/types.js";
import { foldVi } from "../time/normalize-vi.js";
import { argsSchemaFor, runsAtOnce, type Tool } from "./tools.js";

/**
 * What the model is handed as tools of its own (`AiClient.converse`), and which of them. A person of the management may
 * use about eighty actions; a model shown all of them picks the wrong one far more often than one shown the few that fit.
 * So the sources he reads from and his own notebook are always there, the rest is searched with the words of the
 * talk, and `find_action` searches again in his own words when what he needs is not among them.
 */

export const STAY_SILENT = "stay_silent";
export const THEY_AGREE = "they_agree";
export const FIND_ACTION = "find_action";
/** Actions shown beside the ones that are always there. */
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

/** Never searched for: the sources he reads from (one `<source>.open` each), and what he keeps or passes on by himself. */
const always = (t: Tool): boolean => t.info.id.endsWith(".open") || t.info.bookkeeping === true || t.info.family === "notice";

export function toolsFor(tools: readonly Tool[], queries: readonly string[]): Tool[] {
  const rest = tools.filter((t) => !always(t));
  return [...tools.filter(always), ...(rest.length <= SHOWN ? rest : searchTools(rest, queries, SHOWN))];
}

function asAiTool(t: Tool): AiTool {
  const example = t.info.examples?.[0]?.vi ?? t.intent?.example.vi;
  const schema = argsSchemaFor(t.info.args);
  const changes = !runsAtOnce(t);
  const parameters = {
    ...schema, type: "object",
    properties: {
      ...((schema.properties ?? {}) as Record<string, unknown>),
      ...(changes ? { [ASK]: { type: "string", description: "Câu em hỏi lại người ta trước khi làm: tự nhiên, nêu đủ nơi nhận hay đối tượng và nguyên văn lời sẽ gửi." } } : {}),
    },
    ...(changes ? { required: [...((schema.required ?? []) as string[]), ASK] } : {}),
  };
  return {
    name: t.info.id,
    description: [t.info.description?.vi ?? t.intent?.label.vi ?? t.info.id, ...(example !== undefined ? [`Ví dụ: “${example}”.`] : []), ...(changes ? ["Có thay đổi: người ta đồng ý rồi mới làm."] : [])].join(" "),
    parameters,
  };
}

/** Everything the model may call in this step. */
export function aiTools(shown: readonly Tool[], o: { all: number; maySilent: boolean; offered: boolean }): AiTool[] {
  const none = { type: "object", properties: {} };
  return [
    ...shown.map(asAiTool),
    ...(o.all > shown.length ? [{ name: FIND_ACTION, description: "Tìm thêm công cụ khi những cái đang có không làm được việc này.", parameters: { type: "object", properties: { what: { type: "string", description: "Việc cần làm, nói bằng lời." } }, required: ["what"] } }] : []),
    ...(o.maySilent ? [{ name: STAY_SILENT, description: "Im lặng: tin này không nói với em, hay không cần ai trả lời.", parameters: none }] : []),
    ...(o.offered ? [{ name: THEY_AGREE, description: "Người ta đồng ý với việc em vừa hỏi: việc đó được làm luôn.", parameters: none }] : []),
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
