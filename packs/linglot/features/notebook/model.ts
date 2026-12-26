import { randomUUID } from "node:crypto";
import { z } from "zod";
import { vnDate, vnParts, type ActionCtx, type Bi, type Clock, type CommandBus, type Db, type Directory, type FeatureCtx, type Mode, type PermissionRule, type Pinned, type SettingsRegistry } from "@linglot/core";
import type { SessionCalendar } from "../../src/domain/calendar.js";
import type { ClassStore } from "../../src/domain/classes.js";
import type { LinglotEmit } from "../../src/domain/events.js";
import type { Families } from "../../src/domain/families.js";
import { readDate } from "../../src/domain/when.js";
import type { NoteStore } from "../../src/domain/notes.js";
import type { People } from "../../src/domain/people.js";
import type { LinglotServices } from "../../src/services.js";
import type { StudentStore } from "../../src/students.js";
import type { Change } from "./adjustable.js";

/** The notebook's types and the reading of its rows. */

export const FEATURE_ID = "notebook";
export const DAY = 86_400_000;
export const MIN = 60_000;

export type Ctx = FeatureCtx<LinglotServices>;

export function ctxOf(actx: ActionCtx): Ctx {
  if (!actx.feature) throw new Error("notebook actions need their feature context");
  return actx.feature as Ctx;
}
export const nonce = z.string().min(1).default(() => randomUUID());
export const STAFF: PermissionRule[] = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff(any-class)"];

/** A template in both languages, without the line break its files end with. */
export const render = (ctx: Ctx, template: string, data: Record<string, unknown>): Bi => {
  const b = ctx.templates.both(template, data);
  return { vi: b.vi.trim(), en: b.en.trim() };
};

/** What the notebook reads and writes. Built once in `services.ts` and shared as `pack.notebook`. */
export type NotebookDeps = {
  db: Db;
  clock: Pick<Clock, "now">;
  directory: Directory;
  settings: SettingsRegistry;
  classes: ClassStore;
  calendar: SessionCalendar;
  students: StudentStore;
  families: Families;
  people: People;
  /** What is so at the centre and its classes: the facts he is told. */
  notes: NoteStore;
  pinned: () => Pinned;
  mode: () => Mode;
  run: CommandBus["run"];
  emit: LinglotEmit;
  log: { warn(o: Record<string, unknown>, msg?: string): void };
};

// --- questions ---------------------------------------------------------------------------------------------------------------

/** Who is asked: a class's teachers (their group, the main teacher tagged), one person, or the management in the operations group. */
export type AskTo = { class: string } | { person: string; classId?: string } | "operations";
export type AskInput = {
  /** One key, one question, for ever: asking again with it never sends a second message. */
  key: string;
  to: AskTo;
  question: string | Bi;
  why?: string | Bi;
  options?: string[];
  /** What Vinh does until the answer comes ("em cứ tính buổi này là buổi 12"). Say it whenever there is a default. */
  meanwhile?: string | Bi;
  classId?: string;
  /** An action run through the command bus as the person who answered, with `{ ...args, answer }`. The event `notebook.answered` goes out too. */
  onAnswer?: { action: string; args?: Record<string, unknown> };
  /** Where the answer is passed on to (the person who had Vinh ask). */
  reportTo?: { threadId: string; threadKind: "user" | "group"; personId: string };
};
/** queued: goes out within minutes. draft: trial mode, nobody saw it. off: the notebook is off or there is nobody to ask. */
export type AskState = "queued" | "open" | "answered" | "cancelled" | "draft" | "off";
export type QuestionText = { question: Bi; why?: Bi; options?: string[]; meanwhile?: Bi };
export type Question = {
  id: number;
  key: string;
  toKind: "class" | "person" | "operations";
  threadId: string;
  threadKind: "user" | "group";
  personId?: string;
  classId?: string;
  text: QuestionText;
  onAnswer?: NonNullable<AskInput["onAnswer"]>;
  reportTo?: NonNullable<AskInput["reportTo"]>;
  state: Exclude<AskState, "off">;
  createdAt: Date;
  askedAt?: Date;
  lastAt?: Date;
  followUps: number;
  escalatedAt?: Date;
};
/** An open question as the conversation step reads it. */
export type OpenQuestion = { id: number; question: string; why?: string; options?: string[]; meanwhile?: string; classId?: string; askedAt: Date };

export type QuestionRow = {
  id: number; key: string; to_kind: string; thread_id: string; thread_kind: string; person_id: string | null; class_id: string | null; text_json: string;
  on_answer_json: string | null; report_json: string | null; state: string; created_at: string; asked_at: string | null; last_at: string | null; follow_ups: number;
  escalated_at: string | null; answer: string | null;
};

export const bi = (t: string | Bi): Bi => (typeof t === "string" ? { vi: t, en: t } : t);

export const toQuestion = (r: QuestionRow): Question => ({
  id: r.id, key: r.key, toKind: r.to_kind as Question["toKind"], threadId: r.thread_id, threadKind: r.thread_kind as "user" | "group",
  ...(r.person_id !== null ? { personId: r.person_id } : {}), ...(r.class_id !== null ? { classId: r.class_id } : {}),
  text: JSON.parse(r.text_json) as QuestionText,
  ...(r.on_answer_json !== null ? { onAnswer: JSON.parse(r.on_answer_json) as NonNullable<AskInput["onAnswer"]> } : {}),
  ...(r.report_json !== null ? { reportTo: JSON.parse(r.report_json) as NonNullable<AskInput["reportTo"]> } : {}),
  state: r.state as Question["state"], createdAt: new Date(r.created_at), followUps: r.follow_ups,
  ...(r.asked_at !== null ? { askedAt: new Date(r.asked_at) } : {}), ...(r.last_at !== null ? { lastAt: new Date(r.last_at) } : {}),
  ...(r.escalated_at !== null ? { escalatedAt: new Date(r.escalated_at) } : {}),
});

// --- memories ----------------------------------------------------------------------------------------------------------------

export type MemoryKind = "rule" | "person";
/** What is known of a person. `other`: anything else that helps recognise or talk to them (never shown in a family thread). */
export type Facet = "nickname" | "address" | "parent" | "away" | "other";
export type Stored = { change: Change; before?: unknown; had: boolean };
type MemoryValue = { setting?: string; changes?: Stored[]; facet?: Facet; pausedStudent?: { classId: string; name: string }; };
/** Who said it: the higher one wins. */
export type Authority = "management" | "gv" | "ta" | "self";
export const RANK: Record<Authority, number> = { management: 3, gv: 2, ta: 1, self: 0 };

export type Memory = {
  id: number;
  kind: MemoryKind;
  classId?: string;
  personId?: string;
  studentId?: string;
  threadId?: string;
  text: string;
  value?: MemoryValue;
  /** A family may be shown it (their own nickname, an absence, a rule marked for families). */
  familyOk: boolean;
  by: string;
  byRole: Authority;
  at: Date;
  until?: Date;
  sourceThread?: string;
};
export type MemoryRow = {
  id: number; kind: string; class_id: string | null; person_id: string | null; student_id: string | null; thread_id: string | null; text: string; value_json: string | null;
  family_ok: number; by_id: string; by_role: string; at: string; until_at: string | null; source_thread: string | null;
};

export const toMemory = (r: MemoryRow): Memory => ({
  id: r.id, kind: r.kind as MemoryKind, text: r.text, familyOk: r.family_ok === 1, by: r.by_id, byRole: r.by_role as Authority, at: new Date(r.at),
  ...(r.class_id !== null ? { classId: r.class_id } : {}), ...(r.person_id !== null ? { personId: r.person_id } : {}),
  ...(r.student_id !== null ? { studentId: r.student_id } : {}), ...(r.thread_id !== null ? { threadId: r.thread_id } : {}),
  ...(r.value_json !== null ? { value: JSON.parse(r.value_json) as MemoryValue } : {}),
  ...(r.until_at !== null ? { until: new Date(r.until_at) } : {}), ...(r.source_thread !== null ? { sourceThread: r.source_thread } : {}),
});

export type MemoryQuery = {
  /** What the person wrote: a class named in it counts, in staff threads, and what shares its words comes first. */
  text?: string;
  threadId?: string;
  personId?: string;
  classId?: string;
  /** Who reads what is written with it, when there is no thread to tell by. Default: a family (the safe side). */
  audience?: "staff" | "family";
  /** The facts he was told too, not only how to work and who people are. */
  facts?: boolean;
};
/** One line of what he remembers. */
export type Remembered = { kind: MemoryKind | "fact"; text: string };

/** Said back to the person: what changed, or why nothing did. `silent`: it changes nothing they need to hear about. */
export type Outcome = { ok: boolean; reply: Bi; id?: number; silent?: boolean; /** Not done, but written down to look at. */ noted?: boolean;
  /** Not done: why, and what is missing, in a few words for the conversation. `keep` false: nothing to keep of what was said. */ why?: string; need?: string; keep?: boolean; facts?: Record<string, unknown>;
};
export const no = (vi: string, en: string, o: Pick<Outcome, "why" | "need" | "keep" | "facts"> = {}): Outcome => ({ ok: false, reply: { vi, en }, ...o });

// --- notes -------------------------------------------------------------------------------------------------------------------

/** What he writes down himself. */
export const NOTE_KINDS = ["cannot-do", "wrong-answer", "missing-data", "idea", "problem"] as const;
/** `rule`: how somebody wants him to work, waiting for approval. `tool`: a request one of his tools could not carry out. */
export type NoteKind = (typeof NOTE_KINDS)[number] | "rule" | "tool";
export const NOTE_NAMES: Record<NoteKind, Bi> = {
  "cannot-do": { vi: "chưa làm được", en: "cannot do yet" }, "wrong-answer": { vi: "trả lời sai", en: "wrong answer" }, "missing-data": { vi: "thiếu dữ liệu", en: "missing data" },
  idea: { vi: "góp ý", en: "idea" }, problem: { vi: "vấn đề", en: "problem" },
  rule: { vi: "đề nghị đổi cách làm", en: "wants him to work differently" }, tool: { vi: "nhờ mà chưa làm được", en: "a request not carried out" },
};
export type NoteInput = {
  kind: NoteKind;
  /** What was asked or went wrong, in plain words. */
  what: string;
  /** What Vinh did instead. */
  instead?: string;
  classId?: string;
  by?: string;
  threadId?: string;
  /** The same ref is the same problem, whatever the words. */
  ref?: string;
};
export type Note = { id: number; kind: NoteKind; what: string; instead: string; classId?: string; times: number; status: string; comment: string; createdAt: Date };
export type NoteRow = { id: number; kind: string; what: string; instead: string; class_id: string | null; times: number; status: string; comment: string; created_at: string; ref: string };

export const toNote = (r: NoteRow): Note => ({
  id: r.id, kind: r.kind as NoteKind, what: r.what, instead: r.instead, times: r.times, status: r.status, comment: r.comment, createdAt: new Date(r.created_at),
  ...(r.class_id !== null ? { classId: r.class_id } : {}),
});

// --- dates -------------------------------------------------------------------------------------------------------------------

const two = (n: number): string => String(n).padStart(2, "0");
/** "27/12" on the Vietnam calendar. */
export const dayMonth = (d: Date): string => `${two(vnParts(d).d)}/${two(vnParts(d).m)}`;
export const startOfDay = (d: Date, plus = 0): Date => vnDate(vnParts(d).y, vnParts(d).m, vnParts(d).d + plus);
/** The last day still inside `until` (an end at midnight belongs to the day before). */
export const lastDay = (until: Date): string => dayMonth(new Date(until.getTime() - MIN));

/** The end of the last day a person names ("27/12", "mai", "chủ nhật", "tuần này", "hết tuần sau", "this-week"). Undefined when it cannot be read, is past or more than 400 days away. */
export function endOf(text: string, now: Date): Date | undefined {
  const p = vnParts(now);
  const last = readDate(text.replace(/-(?=[a-z])/giu, " "), `${p.y}-${two(p.m)}-${two(p.d)}`, { end: true, past: 0 });
  if (last === undefined) return undefined;
  const [y, m, d] = last.split("-").map(Number) as [number, number, number];
  const end = vnDate(y, m, d + 1);
  return end.getTime() > now.getTime() && end.getTime() < now.getTime() + 400 * DAY ? end : undefined;
}
