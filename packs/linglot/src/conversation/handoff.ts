import { biText, inQuietHours, vnDate, vnParts, type Bi, type FeatureCtx, type OutboxSettings, type QaSettings } from "@linglot/core";
import { DEFAULT_HOURS, type RouteTopic, type WorkingHours } from "../domain/people.js";
import { parseHm } from "../domain/text.js";
import { oneLine, talksWithFamilies } from "../common.js";
import type { LinglotServices } from "../services.js";
import { addressOf, calmNow, tellTeachers } from "../teachers.js";

/**
 * Handing a family's message to a person (scenarios §0.6, §8.A, §8.E; feature architecture §4.6–§4.7): one holding line
 * where Vinh may speak, a question to the class's teacher group, or to the operations group for anything that is not
 * teaching (fees, complaints, private matters), with the context and a code
 * (#H3), the answer relayed into the family's thread in that person's own words, and when nobody answered within the
 * working time the main teacher reminded and, after that, the management asked, each once. The cases live in the `handoff`
 * feature's tables (`f_handoff_cases`); only that feature calls this library, with its own context, so every send follows
 * its mode (drafts in shadow).
 */

type HandoffCtx = FeatureCtx<LinglotServices>;

const MIN = 60_000;
/** Family threads where Vinh may say a holding line (never the class main group). */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

export type HandoffInput = {
  /** Where the family wrote. */
  threadId: string;
  topic: RouteTopic;
  classId: string;
  /** The family's words, as recorded; undefined when no text was kept (consent rules) or there was none. */
  text?: string;
  /** Earlier lines of the thread for context ("19:40 Mẹ Hiền: …"), oldest first. */
  lastMessages: string[];
  /** The child of a family thread; undefined in a class main group. */
  studentId?: string;
  /** What it is, for the person asked ("Câu hỏi", "Xin gia hạn"…). */
  what: Bi;
  /** When the family wrote (default: now). */
  at?: Date;
  /** One case per source (`watch:<msgId>`, `notice:<id>`): handing the same thing twice changes nothing. */
  sourceKey: string;
};

export type Handoff = {
  n: number;
  code: string;
  /** The people asked first (empty when nobody is routed: the management was asked at once). */
  asked: string[];
  /** The holding line for the family, when the place allows one; the caller sends it or replies with it. */
  holding?: Bi;
  /** False when this source was handed off before (nothing was sent again). */
  created: boolean;
};

type CaseRow = {
  n: number;
  source_key: string;
  thread_id: string;
  class_id: string;
  student_id: string | null;
  topic: string;
  what_json: string;
  text: string | null;
  context_json: string;
  msg_at: string;
  asked_json: string;
  asked_at: string;
  escalated_json: string | null;
  escalated_at: string | null;
  /** When the class's main teacher was reminded of it. */
  reminded_at: string | null;
  state: "open" | "answered";
  answered_by: string | null;
  answer_text: string | null;
  answered_at: string | null;
  /** How often they were told; 0: the question still waits to be asked. */
  posts: number;
  /** When they are told what is new; null: nothing is. */
  post_at: string | null;
  /** What the family wrote after they were asked and they have not been told yet; "" when its text was not kept. */
  new_text: string | null;
};

/** Stands for the operations group in a case's list of people asked, when nobody holds the management role yet. */
const OPERATIONS = "operations";

export const codeOf = (n: number): string => `#H${n}`;

const two = (n: number): string => String(n).padStart(2, "0");
/** hh:mm dd/mm of a Vietnam instant. */
export const whenOf = (d: Date): string => {
  const p = vnParts(d);
  return `${two(p.hh)}:${two(p.mm)} ${two(p.d)}/${two(p.m)}`;
};

// --- working time ------------------------------------------------------------------------------------------------------------

const minutesOfDay = (hhmm: string): number => {
  const { h, m } = parseHm(hhmm);
  return h * 60 + m;
};

/** True when `at` falls inside the working hours (Vietnam time). */
export function inWorkingHours(at: Date, hours: WorkingHours = DEFAULT_HOURS): boolean {
  const p = vnParts(at);
  const t = p.hh * 60 + p.mm;
  return t >= minutesOfDay(hours.from) && t < minutesOfDay(hours.to);
}

/** Minutes of working time between two instants: only the part of each Vietnam day inside the hours counts. */
export function workingMinutesBetween(from: Date, to: Date, hours: WorkingHours = DEFAULT_HOURS): number {
  if (to.getTime() <= from.getTime()) return 0;
  const start = minutesOfDay(hours.from);
  const end = minutesOfDay(hours.to);
  let total = 0;
  const p = vnParts(from);
  // Walk day by day; the guard keeps a broken clock from looping for long.
  for (let i = 0; i < 400; i++) {
    const open = vnDate(p.y, p.m, p.d + i, Math.floor(start / 60), start % 60).getTime();
    const close = vnDate(p.y, p.m, p.d + i, Math.floor(end / 60), end % 60).getTime();
    if (open >= to.getTime()) break;
    const a = Math.max(open, from.getTime());
    const b = Math.min(close, to.getTime());
    if (b > a) total += (b - a) / MIN;
  }
  return Math.floor(total);
}

/** The working hours of the one asked for the class's work (people.hours), the default hours when there is nobody. */
export function classHours(ctx: HandoffCtx, classId: string): WorkingHours {
  return ctx.pack.people.hours(ctx.pack.people.askedOf(classId) ?? "");
}

// --- places ----------------------------------------------------------------------------------------------------------------

/** True when an answer may go into the thread: a family's group that is not switched off, a class's confirmed main group (with an approval). */
function voicedIn(ctx: HandoffCtx, threadId: string): boolean {
  const g = ctx.directory.group(threadId);
  if (!g?.active) return false;
  return FAMILY_KINDS.has(g.kind) ? ctx.directory.voiceOn(threadId) : g.kind === "main" && g.confirmed;
}

/** A confirmed family thread (private or 1-1) where Vinh may speak and answers (`qa.answers`), with the holding line on (`qa.holdingLine`). */
function holdingAllowed(ctx: HandoffCtx, threadId: string, classId: string): boolean {
  const g = ctx.directory.group(threadId);
  if (!g || !FAMILY_KINDS.has(g.kind) || ctx.pack.families.childOf(threadId) === undefined) return false;
  let on = true;
  try {
    on = ctx.pack.settings.effective<QaSettings>("qa", classId).holdingLine;
  } catch {
    // The qa scope is the core's; without it the line stays on.
  }
  return on && talksWithFamilies(ctx.pack, classId) && voicedIn(ctx, threadId);
}

/** How the thread is named to staff: the child's private group, or the class group. */
export function whereOf(ctx: HandoffCtx, threadId: string, classId: string, studentId: string | undefined): Bi {
  const name = studentId === undefined ? undefined : ctx.pack.students.get(studentId)?.name;
  if (name !== undefined) return { vi: `nhóm riêng của ${name} (lớp ${classId})`, en: `the private group of ${name} (class ${classId})` };
  const kind = ctx.directory.group(threadId)?.kind;
  return kind === "main" ? { vi: `nhóm lớp ${classId}`, en: `the class group of ${classId}` } : { vi: `một nhóm của lớp ${classId}`, en: `a group of class ${classId}` };
}

/**
 * The last lines of a thread for the person asked ("19:40 Mẹ Hiền: …"), oldest first, read from the archive: only what
 * the consent rules let it keep (no text, no line).
 */
export function lastMessagesOf(ctx: HandoffCtx, threadId: string, limit: number, until: Date): string[] {
  if (limit <= 0) return [];
  const rows = ctx.db
    .prepare("SELECT sender_name, direction, text, at FROM messages WHERE thread_id = ? AND kind = 'message' AND text IS NOT NULL AND at <= ? ORDER BY at DESC, id DESC LIMIT ?")
    .all(threadId, until.toISOString(), limit) as { sender_name: string | null; direction: string; text: string; at: string }[];
  return rows.reverse().map((r) => {
    const p = vnParts(new Date(r.at));
    const who = r.direction === "in" ? (r.sender_name ?? "").trim() || "?" : "{{myName}}";
    return `${two(p.hh)}:${two(p.mm)} ${who}: ${r.text.replace(/\s+/gu, " ").slice(0, 300)}`;
  });
}

/** When this person last wrote in the thread; undefined when the archive has no line of theirs. */
export function wroteAt(ctx: HandoffCtx, threadId: string, senderId: string, until: Date): Date | undefined {
  const row = ctx.db
    .prepare("SELECT at FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in' AND kind = 'message' AND at <= ? ORDER BY at DESC LIMIT 1")
    .get(threadId, senderId, until.toISOString()) as { at: string } | undefined;
  return row && new Date(row.at);
}

// --- the case ----------------------------------------------------------------------------------------------------------------

function caseRow(ctx: HandoffCtx, n: number): CaseRow | undefined {
  return ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE n = ?").get(n) as CaseRow | undefined;
}

/** The questions still waiting that this person may answer, oldest first: the child's name, what was asked. */
export function openCases(ctx: HandoffCtx, by: string, classId: string | undefined): { n: number; threadId: string; name: string; text: string }[] {
  const rows = ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE state = 'open' AND (? IS NULL OR class_id = ?) ORDER BY n").all(classId ?? null, classId ?? null) as CaseRow[];
  return rows.filter((r) => mayAnswer(ctx, r, by)).map((r) => ({ n: r.n, threadId: r.thread_id, name: r.student_id === null ? "" : (ctx.pack.students.get(r.student_id)?.name ?? ""), text: r.text ?? "" }));
}

/** The management: the people routed for anything that is not teaching or homework (BQL). */
const managementOf = (ctx: HandoffCtx, classId: string): string[] => ctx.pack.people.route("other", classId);

function askData(ctx: HandoffCtx, r: CaseRow): Record<string, unknown> {
  const context = JSON.parse(r.context_json) as string[];
  const main = ctx.directory.group(r.thread_id)?.kind === "main";
  return {
    code: codeOf(r.n),
    what: JSON.parse(r.what_json) as Bi,
    where: whereOf(ctx, r.thread_id, r.class_id, r.student_id ?? undefined),
    at: whenOf(new Date(r.msg_at)),
    text: r.text ?? "",
    noText: r.text === null,
    context,
    main,
    family: !main,
  };
}

/** In a list a question's words end here, after a whole word: enough to know which one it is. */
const LINE_CHARS = 120;

/** A question as one line of a list: whose it is (with the class where the list is of every class), when it came, its words in short. */
function lineData(ctx: HandoffCtx, r: CaseRow, withClass: boolean): Record<string, unknown> {
  const name = r.student_id === null ? undefined : ctx.pack.students.get(r.student_id)?.name;
  const words = oneLine(r.text ?? "", LINE_CHARS + 1);
  return {
    who: name === undefined ? whereOf(ctx, r.thread_id, r.class_id, undefined) : withClass ? `${name} (${r.class_id})` : name,
    at: whenOf(new Date(r.msg_at)),
    text: words.length <= LINE_CHARS ? words : `${words.slice(0, LINE_CHARS).replace(/\s+\S*$/u, "")}…`,
    noText: words === "",
  };
}

/** Topics the class's teachers answer; everything else is for the management. */
const TEACHER_TOPICS: ReadonlySet<string> = new Set(["homework", "grades", "teaching", "progress"] satisfies RouteTopic[]);

/**
 * Tells the people of `to`: the class's teacher group (tagging the first of them) for a teaching matter, else the operations
 * group. Only where that group does not exist are they written to one by one.
 */
export function tellPeople(ctx: HandoffCtx, o: { key: string; classId: string; to: string[]; text: Bi; place: "teachers" | "operations" }): void {
  if (o.place === "teachers") {
    const to = ctx.pack.classes.teacherGroupOf(o.classId);
    if (to.ok && to.threadKind === "group") {
      tellTeachers(ctx, { key: o.key, classId: o.classId, text: o.text, tag: o.to[0] ?? "gv" });
      return;
    }
  } else if (ctx.pack.pinned().controlGroupId !== undefined) {
    ctx.pack.askOperations({ key: o.key, classId: o.classId, text: o.text, feature: ctx.feature });
    return;
  }
  for (const person of o.to) ctx.send({ threadId: person, threadKind: "user", ...biText(o.text) }, { idempotencyKey: `${o.key}:${person}`, priority: 1 });
}

/** A question for the management, or one whose teachers are unknown. */
const placeOf = (ctx: HandoffCtx, r: Pick<CaseRow, "topic" | "class_id">): "teachers" | "operations" =>
  TEACHER_TOPICS.has(r.topic) && ctx.pack.people.route(r.topic as RouteTopic, r.class_id).length > 0 ? "teachers" : "operations";

function sendAsk(ctx: HandoffCtx, r: CaseRow, to: string[]): void {
  tellPeople(ctx, { key: `handoff:ask:${r.class_id}:${r.n}`, classId: r.class_id, to, text: ctx.templates.both("ask", askData(ctx, r)), place: placeOf(ctx, r) });
}

/** One message about questions nobody answered, to the teachers (`remind`) or the management (`escalate`): a single one whole, several as a list. */
function sendOpen(ctx: HandoffCtx, cases: CaseRow[], to: string[], template: "remind" | "escalate", address: Record<string, unknown> = {}): void {
  const [first, ...more] = cases;
  if (first === undefined) return;
  const text =
    more.length === 0
      ? ctx.templates.both(template, { ...askData(ctx, first), ...address })
      : ctx.templates.both(`${template}-many`, { ...address, questions: cases.map((r) => lineData(ctx, r, template === "escalate")) });
  tellPeople(ctx, { key: `handoff:${template}:${first.class_id}:${first.n}`, classId: first.class_id, to, text, place: template === "remind" ? "teachers" : "operations" });
}

// --- one post for lines that come together --------------------------------------------------------------------------------------

/** A lesson of the class is on or about to start: what a family writes then ("em không vào được lớp") cannot wait. */
const lessonOn = (ctx: HandoffCtx, classId: string, at: Date): boolean =>
  ctx.pack.calendar.today(at).some((s) => s.classId === classId && at.getTime() >= s.startAt.getTime() - 15 * MIN && at.getTime() <= s.endAt.getTime());

/**
 * When a line written at `at` is put to people: as long after it as Vinh's own answer waits in the family's group
 * (`qa.pgAnswerAfterMinutes`). Another line often follows, and staff may answer there themselves.
 */
function postAt(ctx: HandoffCtx, classId: string, at: Date): Date {
  if (lessonOn(ctx, classId, at)) return at;
  try {
    return new Date(at.getTime() + ctx.pack.settings.effective<QaSettings>("qa", classId).pgAnswerAfterMinutes * MIN);
  } catch {
    // The qa scope is the core's; without it nothing waits.
    return at;
  }
}

/** The question of this thread the same people have yet to answer: what the family writes next belongs to it. A day-old one is left alone. */
function openIn(ctx: HandoffCtx, input: HandoffInput, now: Date): CaseRow | undefined {
  const r = ctx.db
    .prepare("SELECT * FROM f_handoff_cases WHERE thread_id = ? AND class_id = ? AND state = 'open' AND asked_at >= ? AND (escalated_at IS NULL OR escalated_at = asked_at) ORDER BY n DESC LIMIT 1")
    .get(input.threadId, input.classId, new Date(now.getTime() - 12 * 60 * MIN).toISOString()) as CaseRow | undefined;
  if (r === undefined || placeOf(ctx, r) !== placeOf(ctx, { topic: input.topic, class_id: input.classId })) return undefined;
  const hit = answeredInThread(ctx, r);
  if (hit === undefined) return r;
  closeAnsweredInThread(ctx, r, hit);
  return undefined;
}

const linesOf = (...texts: (string | null | undefined)[]): string => texts.filter((x) => x !== null && x !== undefined && x !== "").join("\n");

/** So long after a family wrote, what was asked on trial is still worth asking for real. */
const HELD_MS = 3 * 24 * 60 * MIN;

/**
 * Every minute: what he asked while he was on trial in a class stayed a draft (gone after a day), so nobody saw it. Once he works there for real, the questions
 * nobody answered in the family's group meanwhile are asked again, and the waiting begins anew.
 */
export function askHeldBack(ctx: HandoffCtx): void {
  const now = ctx.clock.now();
  const held = ctx.db
    .prepare(
      `SELECT * FROM f_handoff_cases c WHERE c.state = 'open' AND c.posts > 0 AND c.msg_at >= ?
       AND (SELECT COALESCE(group_concat(DISTINCT o.state), 'draft') FROM outbox o, (SELECT 'handoff:ask:' || c.class_id || ':' || c.n AS k) x
            WHERE o.idempotency_key IN (x.k, x.k || '#1', 'operations:' || x.k, 'operations:' || x.k || '#1') OR o.idempotency_key LIKE x.k || ':%') = 'draft' ORDER BY c.n`,
    )
    .all(new Date(now.getTime() - HELD_MS).toISOString()) as CaseRow[];
  for (const r of held) {
    if (ctx.pack.modeOf(ctx.feature, r.class_id) === "shadow") continue;
    const hit = answeredInThread(ctx, r);
    if (hit !== undefined) closeAnsweredInThread(ctx, r, hit);
    else
      ctx.db
        .prepare("UPDATE f_handoff_cases SET posts = 0, post_at = @at, asked_at = @at, escalated_at = CASE WHEN escalated_at = asked_at THEN @at END, reminded_at = NULL WHERE n = @n")
        .run({ at: now.toISOString(), n: r.n });
  }
}

/** Every minute, and when a line comes: the questions, and what was added to them, whose time it is. One answered in the family's thread meanwhile is closed, unasked. */
export function postDue(ctx: HandoffCtx): void {
  const due = ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE state = 'open' AND post_at <= ? ORDER BY n").all(ctx.clock.now().toISOString()) as CaseRow[];
  for (const r of due) {
    const hit = answeredInThread(ctx, r);
    if (hit !== undefined) {
      closeAnsweredInThread(ctx, r, hit);
      continue;
    }
    // Marked first: a failure while sending never asks twice.
    ctx.db.prepare("UPDATE f_handoff_cases SET posts = posts + 1, post_at = NULL, new_text = NULL WHERE n = ?").run(r.n);
    const to = JSON.parse(r.asked_json) as string[];
    if (r.posts === 0) sendAsk(ctx, r, to);
    else tellPeople(ctx, { key: `handoff:more:${r.class_id}:${r.n}:${r.posts}`, classId: r.class_id, to, text: ctx.templates.both("ask-more", { where: whereOf(ctx, r.thread_id, r.class_id, r.student_id ?? undefined), text: r.new_text ?? "", noText: !r.new_text }), place: placeOf(ctx, r) });
  }
}

/**
 * Hands a family's message to a person: the people `People.route(topic, classId)` names (nobody routed: the management),
 * in their group, with the context, and returns the holding line when the place allows one. They are asked a few minutes
 * later (`postAt`), once: what the family adds until then is part of the question, what comes after is one short line more. The
 * same `sourceKey` twice returns the first case and sends nothing.
 */
export function handOff(ctx: HandoffCtx, input: HandoffInput): Handoff {
  const known = ctx.db.prepare("SELECT n, asked_json FROM f_handoff_cases WHERE source_key = ?").get(input.sourceKey) as { n: number; asked_json: string } | undefined;
  if (known) return { n: known.n, code: codeOf(known.n), asked: JSON.parse(known.asked_json) as string[], created: false };
  const now = ctx.clock.now();
  const due = postAt(ctx, input.classId, input.at ?? now).toISOString();
  // A complaint is heard at once; what the family adds to it waits like any other line.
  const first = input.topic === "complaints" ? now.toISOString() : due;
  const holding = holdingAllowed(ctx, input.threadId, input.classId) ? ctx.templates.both("holding", {}) : undefined;
  const open = openIn(ctx, input, now);
  if (open !== undefined) {
    const text = linesOf(open.text, input.text) || null;
    if (open.posts === 0) ctx.db.prepare("UPDATE f_handoff_cases SET text = ?, post_at = MIN(post_at, ?) WHERE n = ?").run(text, first, open.n);
    else ctx.db.prepare("UPDATE f_handoff_cases SET text = ?, new_text = ?, post_at = COALESCE(post_at, ?) WHERE n = ?").run(text, linesOf(open.new_text, input.text), due, open.n);
    postDue(ctx);
    return { n: open.n, code: codeOf(open.n), asked: JSON.parse(open.asked_json) as string[], ...(holding ? { holding } : {}), created: true };
  }
  const routed = ctx.pack.people.route(input.topic, input.classId);
  const management = managementOf(ctx, input.classId);
  const forTeachers = TEACHER_TOPICS.has(input.topic) && routed.length > 0;
  // Not a teaching matter, or no teacher to ask: the management hears of it at once, and there is nobody further to pass it to.
  const asked = forTeachers ? routed : management.length > 0 || ctx.pack.pinned().controlGroupId === undefined ? management : [OPERATIONS];
  const escalated = forTeachers ? null : JSON.stringify(management);
  const info = ctx.db
    .prepare(
      `INSERT INTO f_handoff_cases (source_key, thread_id, class_id, student_id, topic, what_json, text, context_json, msg_at, asked_json, asked_at, escalated_json, escalated_at, state, posts, post_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?)`,
    )
    .run(
      input.sourceKey, input.threadId, input.classId, input.studentId ?? null, input.topic, JSON.stringify(input.what), input.text ?? null,
      JSON.stringify(input.lastMessages), (input.at ?? now).toISOString(), JSON.stringify(asked), now.toISOString(), escalated, escalated === null ? null : now.toISOString(), first,
    );
  const n = Number(info.lastInsertRowid);
  if (asked.length === 0) {
    ctx.pack.alert({
      level: "warn",
      key: `handoff:nobody:${input.classId}`,
      titleVi: `Không có ai để hỏi về tin của gia đình lớp ${input.classId}`,
      detailVi: `Lớp ${input.classId} chưa có GV, TA hay ban quản lý nào trong danh sách vai trò, nên Vinh không chuyển được tin ${codeOf(n)} của gia đình. Nhờ ban quản lý xem tin đó trong nhóm và thêm người ở mục Cài đặt, "Người và vai trò".`,
      titleEn: `Nobody to ask about a family's message in ${input.classId}`,
      detailEn: `Class ${input.classId} has no GV, TA or management in the role list, so Vinh could not pass on the family's message ${codeOf(n)}. Please read it in the group and add people under Settings, "People and roles".`,
    });
  }
  postDue(ctx);
  return { n, code: codeOf(n), asked, ...(holding ? { holding } : {}), created: true };
}

/** Roles that make someone typing in a family's thread an answer from the centre (the watch counts the same people). */
const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);

/**
 * The first message a person from the centre typed in the case's thread after the question was asked: a staff member
 * (any staff role, or the class's staff) or the person on the account typing themselves (direction 'self' without an
 * outbox entry; Vinh's own sends are recorded as 'out' and never count). Undefined when nobody did.
 */
function answeredInThread(ctx: HandoffCtx, r: CaseRow): { by: string; at: Date } | undefined {
  const rows = ctx.db
    .prepare(
      `SELECT direction, sender_id, at FROM messages
       WHERE thread_id = ? AND kind = 'message' AND at > ? AND outbox_id IS NULL AND direction IN ('in', 'self')
       ORDER BY at, id`,
    )
    .all(r.thread_id, r.asked_at) as { direction: string; sender_id: string; at: string }[];
  const hit = rows.find(
    (m) => m.direction === "self" || ctx.directory.rolesOf(m.sender_id).some((x) => STAFF_ROLES.has(x.role)) || ctx.pack.people.isStaffOf(m.sender_id, r.class_id),
  );
  return hit === undefined ? undefined : { by: hit.direction === "self" ? "self" : hit.sender_id, at: new Date(hit.at) };
}

/** Closes an open case a person already answered in the family's thread. True when this call closed it. */
function closeAnsweredInThread(ctx: HandoffCtx, r: CaseRow, hit: { by: string; at: Date }): boolean {
  return (
    ctx.db
      .prepare("UPDATE f_handoff_cases SET state = 'answered', answered_by = ?, answer_text = NULL, answered_at = ? WHERE n = ? AND state = 'open'")
      .run(hit.by, hit.at.toISOString(), r.n).changes > 0
  );
}

/**
 * What becomes of the questions nobody answered, in working time (the hours of the class's GV), each step once per question.
 * `remindAfterMinutes` after they were asked, the one asked for the class's work is reminded of all that are due by then, in one
 * message, at a good moment (`calmNow`). Still open `escalateAfterMinutes` after that, they go to the management, those of every
 * class in one message; where there is nobody to remind, they go there when the reminder was due. A case someone from the centre
 * answered in the family's thread, before that or after, is closed: nobody is told "no answer yet".
 */
export function followUp(ctx: HandoffCtx, limitsOf: (classId: string) => { escalateAfterMinutes: number; remindAfterMinutes: number }): void {
  const now = ctx.clock.now();
  const open = ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE state = 'open' AND posts > 0 ORDER BY n").all() as CaseRow[];
  const due: CaseRow[] = [];
  const late: CaseRow[] = [];
  for (const r of open) {
    const hit = answeredInThread(ctx, r);
    if (hit !== undefined) {
      closeAnsweredInThread(ctx, r, hit);
      continue;
    }
    // What the management had from the start is theirs: no teacher is reminded of it.
    const remind = r.reminded_at === null && r.escalated_at !== r.asked_at;
    if (r.escalated_at !== null && !remind) continue;
    const hours = classHours(ctx, r.class_id);
    if (!inWorkingHours(now, hours)) continue;
    const waited = workingMinutesBetween(new Date(r.reminded_at ?? r.asked_at), now, hours);
    const limits = limitsOf(r.class_id);
    if (remind && waited >= limits.remindAfterMinutes) due.push(r);
    if (!remind && waited >= limits.escalateAfterMinutes) late.push(r);
  }
  for (const classId of new Set(due.map((r) => r.class_id))) {
    const ofClass = due.filter((r) => r.class_id === classId);
    const teacher = ctx.pack.people.askedOf(classId) ?? ctx.pack.people.route("homework", classId)[0];
    if (teacher === undefined) late.push(...ofClass.filter((r) => r.escalated_at === null));
    else if (calmNow(ctx, classId)) remindTeacher(ctx, ofClass, teacher, now);
  }
  late.sort((a, b) => a.n - b.n);
  // A class he only drafts for stays apart: in one message its question would make a draft of the others', or go out with them.
  const modeOf = (r: CaseRow): string => ctx.pack.modeOf(ctx.feature, r.class_id);
  for (const mode of new Set(late.map(modeOf))) escalate(ctx, late.filter((r) => modeOf(r) === mode), now);
}

/** The questions of one class once more in its teacher group, tagging the one asked for its work; an answer goes to the family like one to the first message. */
function remindTeacher(ctx: HandoffCtx, cases: CaseRow[], teacher: string, now: Date): void {
  // Marked first: a failure while sending never says it a second time (loss over a duplicate).
  const mark = ctx.db.prepare("UPDATE f_handoff_cases SET reminded_at = ? WHERE n = ? AND reminded_at IS NULL");
  const marked = cases.filter((r) => mark.run(now.toISOString(), r.n).changes > 0);
  sendOpen(ctx, marked, [teacher], "remind", addressOf(ctx, teacher));
}

/** The questions nobody answered after the reminder, whichever class they are of, to the management. */
function escalate(ctx: HandoffCtx, cases: CaseRow[], now: Date): void {
  const othersOf = (r: CaseRow): string[] => {
    const asked = JSON.parse(r.asked_json) as string[];
    return managementOf(ctx, r.class_id).filter((p) => !asked.includes(p));
  };
  // Marked first, as above.
  const mark = ctx.db.prepare("UPDATE f_handoff_cases SET escalated_json = ?, escalated_at = ? WHERE n = ? AND escalated_at IS NULL");
  const marked = cases.filter((r) => mark.run(JSON.stringify(othersOf(r)), now.toISOString(), r.n).changes > 0);
  sendOpen(ctx, marked, [...new Set(marked.flatMap(othersOf))], "escalate");
}

/**
 * The class's GV or TA changed: every open case of the class is asked again of the people routed today. Those who no
 * longer work for the class drop out of the list (they could not answer anyway); the new ones get the question with its
 * code. Nobody left: the management is asked at once. Returns how many cases changed.
 */
export function rerouteOpenCases(ctx: HandoffCtx, classId: string): number {
  const open = ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE state = 'open' AND class_id = ? ORDER BY n").all(classId) as CaseRow[];
  let changed = 0;
  for (const r of open) {
    const before = JSON.parse(r.asked_json) as string[];
    const keep = before.filter((p) => mayAnswerFor(ctx, p, classId));
    const routed = ctx.pack.people.route(r.topic as RouteTopic, classId).filter((p) => !keep.includes(p));
    let after = [...keep, ...routed];
    if (after.length === 0) after = managementOf(ctx, classId);
    const added = after.filter((p) => !before.includes(p));
    if (added.length === 0 && after.length === before.length) continue;
    ctx.db.prepare("UPDATE f_handoff_cases SET asked_json = ? WHERE n = ? AND state = 'open'").run(JSON.stringify(after), r.n);
    // Not asked yet: it is asked of them when its time comes.
    if (r.posts > 0) sendAsk(ctx, r, added);
    changed++;
  }
  return changed;
}

// --- the answer ---------------------------------------------------------------------------------------------------------------

/** When a send Vinh starts may go to a family: now, or the end of quiet hours (`outbox.quietStart`–`quietEnd`). */
export function familySendAt(ctx: HandoffCtx, now: Date): Date | undefined {
  let s: Pick<OutboxSettings, "quietStart" | "quietEnd"> = { quietStart: "00:00", quietEnd: "00:00" };
  try {
    s = ctx.pack.settings.effective<OutboxSettings>("outbox");
  } catch {
    // The outbox scope is the core's; without it there are no quiet hours.
  }
  if (!inQuietHours(now, s.quietStart, s.quietEnd)) return undefined;
  const end = minutesOfDay(s.quietEnd);
  const p = vnParts(now);
  const today = vnDate(p.y, p.m, p.d, Math.floor(end / 60), end % 60);
  return today.getTime() > now.getTime() ? today : vnDate(p.y, p.m, p.d + 1, Math.floor(end / 60), end % 60);
}

/** How the person who answered is named to the family: the class's teachers, or the person in charge. */
function speakerOf(ctx: HandoffCtx, zaloId: string, classId: string): Bi {
  const management = ctx.directory.rolesOf(zaloId).some((r) => r.role === "bql" || r.role === "admin");
  const ofClass = ctx.pack.people.gvOf(classId) === zaloId || ctx.directory.hasRole(zaloId, "gv", classId) || ctx.directory.hasRole(zaloId, "ta", classId);
  return ofClass || !management ? { vi: `Thầy cô lớp ${classId}`, en: `The teacher of ${classId}` } : { vi: "Cô phụ trách", en: "The person in charge" };
}

/**
 * Sends a person's words to a family thread, unchanged. An answer goes in a frame that says whose words they are (`relay` template);
 * `whole`: they saw this very message and agreed to it, so nothing is put around it. Held to the end of quiet hours when it is night.
 * Returns when it goes (undefined: at once), or `voiceless` when Vinh may not speak there.
 */
export function relay(ctx: HandoffCtx, o: { threadId: string; classId: string; by: string; text: string; key: string; whole?: true }): { ok: true; at?: Date } | { ok: false } {
  if (!voicedIn(ctx, o.threadId)) return { ok: false };
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  const b = o.whole === true ? { vi: o.text, en: o.text } : ctx.templates.both("relay", { from: speakerOf(ctx, o.by, o.classId), text: o.text });
  // Into a class's main group only the management's own words go at once; a teacher's wait for their approval there.
  const main = ctx.directory.group(o.threadId)?.kind === "main" && isCentreManagement(ctx, o.by);
  ctx.send({ threadId: o.threadId, threadKind: "group", ...biText(b) }, { idempotencyKey: o.key, priority: 1, ...(at ? { notBefore: at } : {}), ...(main ? { cleared: `ask:${o.key}` as const } : {}) });
  return { ok: true, ...(at ? { at } : {}) };
}

type AnswerOutcome =
  | { kind: "unknown" }
  | { kind: "not-asked" }
  | { kind: "already"; at: Date }
  | { kind: "answered-there"; at: Date; where: Bi }
  | { kind: "voiceless"; where: Bi }
  | { kind: "settled"; where: Bi }
  | { kind: "relayed"; where: Bi; at?: Date };

/** The management of the whole centre: a BQL or admin role for every class (a class-scoped one does not count). */
const isCentreManagement = (ctx: HandoffCtx, zaloId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((x) => (x.role === "bql" || x.role === "admin") && x.classId === undefined);

/** Whether this person may still speak for the class to its families: its staff today, or the centre's management. */
function mayAnswerFor(ctx: HandoffCtx, zaloId: string, classId: string): boolean {
  return isCentreManagement(ctx, zaloId) || ctx.pack.people.isStaffOf(zaloId, classId);
}

/** Whether this person may answer the case. Checked again each time: a GV or TA asked last week may no longer teach the class. */
function mayAnswer(ctx: HandoffCtx, r: CaseRow, by: string): boolean {
  const asked = [...(JSON.parse(r.asked_json) as string[]), ...(JSON.parse(r.escalated_json ?? "[]") as string[])];
  // In the class's teacher group everybody read the question, so its GV and its TA may both answer a teaching matter.
  const teacher = TEACHER_TOPICS.has(r.topic) && (ctx.directory.hasRole(by, "gv", r.class_id) || ctx.directory.hasRole(by, "ta", r.class_id));
  return isCentreManagement(ctx, by) || teacher || (asked.includes(by) && ctx.pack.people.isStaffOf(by, r.class_id));
}

/**
 * The answer of a person asked about case `n`: their words go to the family's thread unchanged, in Vinh's frame. Only the
 * people asked or those it was passed on to, while they are still the class's staff, and the centre's management may
 * answer; a case is answered once. A case someone from the centre already answered by typing in the family's thread is
 * closed there and nothing is relayed (`answered-there`): the family never gets a second, perhaps different answer. Without
 * `text` the matter is settled: it is closed and nothing is sent.
 */
export function answerCase(ctx: HandoffCtx, n: number, by: string, text: string | undefined): AnswerOutcome {
  const r = caseRow(ctx, n);
  if (!r) return { kind: "unknown" };
  if (!mayAnswer(ctx, r, by)) return { kind: "not-asked" };
  const where = whereOf(ctx, r.thread_id, r.class_id, r.student_id ?? undefined);
  if (r.state === "answered") {
    const at = new Date(r.answered_at ?? r.asked_at);
    return r.answer_text === null ? { kind: "answered-there", at, where } : { kind: "already", at };
  }
  const hit = answeredInThread(ctx, r);
  if (hit !== undefined) {
    closeAnsweredInThread(ctx, r, hit);
    return { kind: "answered-there", at: hit.at, where };
  }
  const sent = text === undefined ? undefined : relay(ctx, { threadId: r.thread_id, classId: r.class_id, by, text, key: `handoff:relay:${r.class_id}:${r.n}` });
  if (sent?.ok === false) return { kind: "voiceless", where };
  // Settled with no word to the family: '', where NULL means that somebody answered them directly.
  ctx.db
    .prepare("UPDATE f_handoff_cases SET state = 'answered', answered_by = ?, answer_text = ?, answered_at = ? WHERE n = ? AND state = 'open'")
    .run(by, text ?? "", ctx.clock.now().toISOString(), r.n);
  // A line that came while they were answering is a question of its own: they have not read it.
  if (r.posts > 0 && r.new_text !== null) {
    handOff(ctx, {
      threadId: r.thread_id, topic: r.topic as RouteTopic, classId: r.class_id, lastMessages: [], what: JSON.parse(r.what_json) as Bi, sourceKey: `${r.source_key}:${r.posts}`,
      ...(r.new_text !== "" ? { text: r.new_text } : {}), ...(r.student_id !== null ? { studentId: r.student_id } : {}),
    });
  }
  return sent === undefined ? { kind: "settled", where } : { kind: "relayed", where, ...(sent.at ? { at: sent.at } : {}) };
}
