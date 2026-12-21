import type { Bi } from "../i18n/lang.js";
import { renderCore } from "../pipeline/pipeline.js";
import { foldVi } from "../time/normalize-vi.js";
import { PLACES, placeVerdict, type Place, type PlaceFacts, type Rank, type Reach } from "./access.js";
import type { IntentInfo } from "./intent.js";
import type { ActionInfo, ActionSummary } from "./types.js";

/**
 * "Vinh ơi em làm được gì?", "làm sao để gửi thông báo cho cả lớp?": the guide, built from the action registry so it
 * stays current as features add actions. It lists only what this person may use here (their permissions and the
 * access table), with each action's description, exact command, a natural example, what happens next and where it
 * works. Text lives in the core templates `guide-overview` and `guide-topic`.
 */
export type GuideInput = {
  /** The actions this person may attempt (CommandBus.summaries). */
  allowed: ActionSummary[];
  info: (id: string) => ActionInfo | undefined;
  intent: (id: string) => IntentInfo | undefined;
  rank: Rank;
  place: Place;
  /** What is known about the thread (a confirmed group, the person's own class); unset: nothing. */
  facts?: PlaceFacts;
  /** A feature or an action the person asks about, in their words. */
  topic?: string;
  /** The guide's own action, left out of the list. */
  self?: string;
  templatesDir?: string;
};

/** How many things the overview lists before "…and N more". */
const OVERVIEW_MAX = 6;

/** Words of a question that say nothing about which task it is. */
const FILLER = new Set([
  "lam", "sao", "de", "the", "nao", "cach", "huong", "dan", "lenh", "co", "ve", "em", "vinh", "oi", "gi", "duoc", "cho", "minh", "toi",
  "a", "ha", "nhe", "khong", "can", "muon", "phai", "how", "do", "i", "to", "an", "can", "you", "what", "is", "there", "any", "command",
  "commands", "about", "help", "use", "my", "me",
]);

const PLACE_NAMES: Record<Place, Bi> = {
  dm: { vi: "nhắn riêng", en: "direct message" },
  control: { vi: "nhóm điều hành", en: "control group" },
  test: { vi: "nhóm thử nghiệm", en: "test group" },
  staff: { vi: "nhóm nhân viên", en: "staff group" },
  teachers: { vi: "nhóm giáo viên của lớp", en: "class teacher group" },
  main: { vi: "nhóm chính của lớp", en: "class main group" },
  private: { vi: "nhóm riêng phụ huynh", en: "family private group" },
  one_to_one: { vi: "nhóm 1-1", en: "1-1 group" },
  unknown: { vi: "nhóm khác", en: "other groups" },
};

/** `names`: the action's label, example and trigger phrases, folded; `words`: every word that describes it. */
type Entry = { summary: ActionSummary; info: ActionInfo; label: Bi; example: Bi; names: string[]; words: Set<string>; nameWords: Set<string> };

const words = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");

function entries(i: GuideInput): Entry[] {
  const out: Entry[] = [];
  for (const summary of i.allowed) {
    if (summary.hidden || summary.id === i.self) continue;
    const info = i.info(summary.id);
    if (!info) continue;
    const verdict = placeVerdict(i.rank, i.place, summary.reach ?? "multi", summary, i.facts);
    if (verdict === "silent" || verdict === "refuse") continue;
    const intent = i.intent(summary.id);
    const label = intent?.label ?? info.description ?? { vi: summary.id, en: summary.id };
    const example = intent?.example ?? label;
    const text = [label.vi, label.en, info.description?.vi, info.description?.en, example.vi, example.en, summary.feature, summary.id, ...(intent?.triggers ?? []), ...(info.examples ?? []).flatMap((e) => [e.vi, e.en])]
      .filter((x): x is string => typeof x === "string").join(" ");
    const names = [label.vi, label.en, example.vi, example.en, ...(intent?.triggers ?? [])].map((x) => words(x).join(" ")).filter((x) => x !== "");
    out.push({ summary, info, label, example, names, words: new Set(words(text)), nameWords: new Set(names.flatMap((n) => n.split(" "))) });
  }
  return out;
}

/** The entry or the feature the topic names; undefined when nothing matches. */
function match(list: Entry[], topic: string): { one: Entry } | { feature: Entry[] } | undefined {
  const t = foldVi(topic).trim();
  const byFeature = list.filter((e) => foldVi(e.summary.feature) === t);
  if (byFeature.length > 0) return { feature: byFeature };
  // The task's own name in the question ("hướng dẫn dừng gửi") wins; the longest name is the most specific.
  const asked = ` ${words(topic).join(" ")} `;
  const named = list
    .flatMap((e) => e.names.filter((n) => asked.includes(` ${n} `)).map((n) => ({ e, n })))
    .sort((a, b) => b.n.length - a.n.length)[0];
  if (named) return { one: named.e };
  const q = words(topic).filter((w) => !FILLER.has(w));
  if (q.length === 0) return undefined;
  let best: Entry | undefined;
  let score = 0;
  for (const e of list) {
    // A word of the task's name counts three times a word of its description.
    const s = q.reduce((n, w) => n + (e.nameWords.has(w) ? 3 : e.words.has(w) ? 1 : 0), 0);
    if (s > score) {
      best = e;
      score = s;
    }
  }
  return best ? { one: best } : undefined;
}

function next(e: Entry): Bi {
  if (e.summary.readOnly) return { vi: "{{Me}} trả lời ngay.", en: "I answer right away." };
  const base: Bi = {
    vi: "Gõ đúng câu lệnh thì {{me}} làm ngay; viết tự nhiên thì {{me}} đọc lại và chờ {{you}} trả lời “đúng”.",
    en: "Typed exactly, I do it at once; in free words, I read it back and wait for your “correct”.",
  };
  if (!e.info.needsApproval) return base;
  return {
    vi: `${base.vi} Trước khi làm, {{me}} gửi bản xem trước vào nhóm điều hành; ban quản lý trả lời “ok” kèm mã #A thì mới làm.`,
    en: `${base.en} Before it runs, a preview goes to the control group; the management replies “ok” with the #A code.`,
  };
}

function where(e: Entry, i: GuideInput): Bi {
  const reach: Reach = e.summary.reach ?? "multi";
  const flags = e.summary;
  const here = PLACES.filter((p) => placeVerdict(i.rank, p, reach, flags) === "run").map((p) => PLACE_NAMES[p]);
  const quietly = PLACES.some((p) => placeVerdict(i.rank, p, reach, flags) === "private");
  // A thread request (quietInThread) also runs in the groups of the person's own class, at once.
  const ownClass = PLACES.some((p) => placeVerdict(i.rank, p, reach, flags) !== "run" && placeVerdict(i.rank, p, reach, flags, { mapped: true, ownClass: true }) === "run");
  const extra: Bi[] = [
    ...(quietly ? [{ vi: "nhóm lớp và nhóm phụ huynh (chi tiết {{me}} nhắn riêng)", en: "class and family groups (details by direct message)" }] : []),
    ...(ownClass ? [{ vi: "nhóm của lớp {{you}} phụ trách ({{me}} làm ngay trong nhóm đó)", en: "your own class's groups (done right there)" }] : []),
  ];
  const all = [...here, ...extra];
  return { vi: all.map((b) => b.vi).join(", "), en: all.map((b) => b.en).join(", ") };
}

/** The guide for this person here: an overview, or the details of one action (or one feature's actions). */
export function buildGuide(i: GuideInput): Bi {
  const list = entries(i);
  const overview = (items: Entry[], missed?: string): Bi =>
    renderCore("guide-overview", {
      missed: missed ?? "",
      none: items.length === 0,
      items: items.slice(0, OVERVIEW_MAX).map((e) => ({ label: e.label, example: e.example })),
      more: Math.max(0, items.length - OVERVIEW_MAX),
      sample: items[0]?.label ?? { vi: "", en: "" },
    }, i.templatesDir);
  const topic = i.topic?.trim();
  if (!topic) return overview(list);
  const hit = match(list, topic);
  if (!hit) return overview(list, topic);
  if ("feature" in hit) return overview(hit.feature);
  const e = hit.one;
  const natural = e.info.examples?.[0];
  return renderCore("guide-topic", {
    label: e.label,
    description: e.info.description ?? e.label,
    example: e.example,
    natural: natural ?? "",
    next: next(e),
    where: where(e, i),
  }, i.templatesDir);
}
