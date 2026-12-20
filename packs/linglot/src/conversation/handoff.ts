import { biText, inQuietHours, replyKindsOf, vnDate, vnParts, type Bi, type FeatureCtx, type OutboxSettings, type PipelineSettings, type QaSettings } from "@linglot/core";
import { DEFAULT_HOURS, type RouteTopic, type WorkingHours } from "../domain/people.js";
import { parseHm } from "../domain/text.js";
import type { LinglotServices } from "../services.js";

/**
 * Handing a family's message to a person (scenarios §0.6, §8.A, §8.E; feature architecture §4.6–§4.7): one holding line
 * where Vinh may speak, a question to the right person (`People.route`) by direct message with the context and a code
 * (#H3), the answer relayed into the family's thread in that person's own words, and the management asked once when
 * nobody answered within the working time. The cases live in the `handoff` feature's tables (`f_handoff_cases`); only
 * that feature calls this library, with its own context, so every send follows its mode (drafts in shadow).
 */

export type HandoffCtx = FeatureCtx<LinglotServices>;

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
  state: "open" | "answered";
  answered_by: string | null;
  answer_text: string | null;
  answered_at: string | null;
};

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

/** The working hours of the class's GV (people.hours), the default hours when the class has no GV. */
export function classHours(ctx: HandoffCtx, classId: string): WorkingHours {
  const gv = ctx.pack.people.gvOf(classId);
  return gv === undefined ? ctx.pack.people.hours("") : ctx.pack.people.hours(gv);
}

// --- places ----------------------------------------------------------------------------------------------------------------

/** True when the account may speak in the thread (`pipeline.replyKinds`, with the family switch). */
export function voicedIn(ctx: HandoffCtx, threadId: string): boolean {
  const kind = ctx.directory.group(threadId)?.kind;
  const kinds = replyKindsOf(ctx.pack.settings.effective<PipelineSettings>("pipeline")) as readonly string[];
  return kind !== undefined && kinds.includes(kind);
}

/** A confirmed family thread (private or 1-1) where Vinh may speak and the holding line is on (`qa.holdingLine`). */
function holdingAllowed(ctx: HandoffCtx, threadId: string, classId: string): boolean {
  const g = ctx.directory.group(threadId);
  if (!g || !FAMILY_KINDS.has(g.kind) || ctx.pack.families.childOf(threadId) === undefined) return false;
  let on = true;
  try {
    on = ctx.pack.settings.effective<QaSettings>("qa", classId).holdingLine;
  } catch {
    // The qa scope is the core's; without it the line stays on.
  }
  return on && voicedIn(ctx, threadId);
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

// --- the case ----------------------------------------------------------------------------------------------------------------

function caseRow(ctx: HandoffCtx, n: number): CaseRow | undefined {
  return ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE n = ?").get(n) as CaseRow | undefined;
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

function sendAsk(ctx: HandoffCtx, r: CaseRow, to: string[], template: "ask" | "escalate", extra: Record<string, unknown> = {}): void {
  const b = ctx.templates.both(template, { ...askData(ctx, r), ...extra });
  for (const person of to) {
    ctx.send({ threadId: person, threadKind: "user", ...biText(b) }, { idempotencyKey: `handoff:${template}:${r.class_id}:${r.n}:${person}`, priority: 1 });
  }
}

/**
 * Hands a family's message to a person. Asks the people `People.route(topic, classId)` names (nobody routed: the
 * management at once) by direct message with the context and the case's code, and returns the holding line when the place
 * allows one. The same `sourceKey` twice returns the first case and sends nothing.
 */
export function handOff(ctx: HandoffCtx, input: HandoffInput): Handoff {
  const known = ctx.db.prepare("SELECT n, asked_json FROM f_handoff_cases WHERE source_key = ?").get(input.sourceKey) as { n: number; asked_json: string } | undefined;
  if (known) return { n: known.n, code: codeOf(known.n), asked: JSON.parse(known.asked_json) as string[], created: false };
  const now = ctx.clock.now();
  const routed = ctx.pack.people.route(input.topic, input.classId);
  const management = managementOf(ctx, input.classId);
  // Nobody to ask for this topic: the management hears of it at once, and there is nobody further to pass it to.
  const asked = routed.length > 0 ? routed : management;
  const escalated = routed.length > 0 ? null : JSON.stringify(management);
  const info = ctx.db
    .prepare(
      `INSERT INTO f_handoff_cases (source_key, thread_id, class_id, student_id, topic, what_json, text, context_json, msg_at, asked_json, asked_at, escalated_json, escalated_at, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    )
    .run(
      input.sourceKey, input.threadId, input.classId, input.studentId ?? null, input.topic, JSON.stringify(input.what), input.text ?? null,
      JSON.stringify(input.lastMessages), (input.at ?? now).toISOString(), JSON.stringify(asked), now.toISOString(), escalated, escalated === null ? null : now.toISOString(),
    );
  const n = Number(info.lastInsertRowid);
  const row = caseRow(ctx, n) as CaseRow;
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
  sendAsk(ctx, row, asked, "ask");
  const holding = holdingAllowed(ctx, input.threadId, input.classId) ? ctx.templates.both("holding", {}) : undefined;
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
 * Asks the management once about every open case nobody answered within `afterMinutes` of working time (the hours of the
 * class's GV). A case someone from the centre already answered in the family's thread is closed instead: nobody is told
 * "no answer yet". Returns how many were passed on.
 */
export function escalateDue(ctx: HandoffCtx, afterMinutes: (classId: string) => number): number {
  const now = ctx.clock.now();
  const open = ctx.db.prepare("SELECT * FROM f_handoff_cases WHERE state = 'open' AND escalated_at IS NULL ORDER BY n").all() as CaseRow[];
  let passed = 0;
  for (const r of open) {
    const hit = answeredInThread(ctx, r);
    if (hit !== undefined) {
      closeAnsweredInThread(ctx, r, hit);
      continue;
    }
    const hours = classHours(ctx, r.class_id);
    if (!inWorkingHours(now, hours)) continue;
    if (workingMinutesBetween(new Date(r.asked_at), now, hours) < afterMinutes(r.class_id)) continue;
    const asked = JSON.parse(r.asked_json) as string[];
    const to = managementOf(ctx, r.class_id).filter((p) => !asked.includes(p));
    // Marked first: a failure while sending never asks the management a second time (loss over a duplicate).
    const changed = ctx.db.prepare("UPDATE f_handoff_cases SET escalated_json = ?, escalated_at = ? WHERE n = ? AND escalated_at IS NULL").run(JSON.stringify(to), now.toISOString(), r.n).changes;
    if (changed === 0 || to.length === 0) continue;
    sendAsk(ctx, r, to, "escalate", { askedCount: asked.length });
    passed++;
  }
  return passed;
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
    sendAsk(ctx, r, added, "ask");
    changed++;
  }
  return changed;
}

// --- the answer ---------------------------------------------------------------------------------------------------------------

/** When a send Vinh starts may go to a family: now, or the end of quiet hours (`outbox.quietStart`–`quietEnd`). */
export function familySendAt(ctx: HandoffCtx, now: Date): Date | undefined {
  let s: Pick<OutboxSettings, "quietStart" | "quietEnd"> = { quietStart: "23:30", quietEnd: "06:00" };
  try {
    s = ctx.pack.settings.effective<OutboxSettings>("outbox");
  } catch {
    // The outbox scope is the core's; the built-in quiet hours stand in.
  }
  if (!inQuietHours(now, s.quietStart, s.quietEnd)) return undefined;
  const end = minutesOfDay(s.quietEnd);
  const p = vnParts(now);
  const today = vnDate(p.y, p.m, p.d, Math.floor(end / 60), end % 60);
  return today.getTime() > now.getTime() ? today : vnDate(p.y, p.m, p.d + 1, Math.floor(end / 60), end % 60);
}

/** How the person who answered is named to the family: the class's teachers, or the person in charge. */
export function speakerOf(ctx: HandoffCtx, zaloId: string, classId: string): Bi {
  const management = ctx.directory.rolesOf(zaloId).some((r) => r.role === "bql" || r.role === "admin");
  const ofClass = ctx.pack.people.gvOf(classId) === zaloId || ctx.directory.hasRole(zaloId, "gv", classId) || ctx.directory.hasRole(zaloId, "ta", classId);
  return ofClass || !management ? { vi: `thầy cô lớp ${classId}`, en: `The teacher of ${classId}` } : { vi: "cô phụ trách", en: "The person in charge" };
}

/**
 * Sends a person's words to a family thread in Vinh's frame, the words unchanged (`relay` template). Held to the end of
 * quiet hours when it is night. Returns when it goes (undefined: at once), or `voiceless` when Vinh may not speak there.
 */
export function relay(ctx: HandoffCtx, o: { threadId: string; classId: string; by: string; text: string; key: string }): { ok: true; at?: Date } | { ok: false } {
  if (!voicedIn(ctx, o.threadId)) return { ok: false };
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  const b = ctx.templates.both("relay", { from: speakerOf(ctx, o.by, o.classId), text: o.text });
  ctx.send({ threadId: o.threadId, threadKind: "group", ...biText(b) }, { idempotencyKey: o.key, priority: 1, ...(at ? { notBefore: at } : {}) });
  return { ok: true, ...(at ? { at } : {}) };
}

export type AnswerOutcome =
  | { kind: "unknown" }
  | { kind: "not-asked" }
  | { kind: "already"; at: Date }
  | { kind: "answered-there"; at: Date; where: Bi }
  | { kind: "voiceless"; where: Bi }
  | { kind: "relayed"; where: Bi; at?: Date };

/** The management of the whole centre: a BQL or admin role for every class (a class-scoped one does not count). */
const isCentreManagement = (ctx: HandoffCtx, zaloId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((x) => (x.role === "bql" || x.role === "admin") && x.classId === undefined);

/** Whether this person may still speak for the class to its families: its staff today, or the centre's management. */
export function mayAnswerFor(ctx: HandoffCtx, zaloId: string, classId: string): boolean {
  return isCentreManagement(ctx, zaloId) || ctx.pack.people.isStaffOf(zaloId, classId);
}

/**
 * The answer of a person asked about case `n`: their words go to the family's thread unchanged, in Vinh's frame. Only the
 * people asked or those it was passed on to, while they are still the class's staff, and the centre's management may
 * answer; a case is answered once. A case someone from the centre already answered by typing in the family's thread is
 * closed there and nothing is relayed (`answered-there`): the family never gets a second, perhaps different answer.
 */
export function answerCase(ctx: HandoffCtx, n: number, by: string, text: string): AnswerOutcome {
  const r = caseRow(ctx, n);
  if (!r) return { kind: "unknown" };
  const asked = [...(JSON.parse(r.asked_json) as string[]), ...(JSON.parse(r.escalated_json ?? "[]") as string[])];
  // Checked again now: a GV or TA asked last week may no longer teach the class.
  if (!isCentreManagement(ctx, by) && !(asked.includes(by) && ctx.pack.people.isStaffOf(by, r.class_id))) return { kind: "not-asked" };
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
  const sent = relay(ctx, { threadId: r.thread_id, classId: r.class_id, by, text, key: `handoff:relay:${r.class_id}:${r.n}` });
  if (!sent.ok) return { kind: "voiceless", where };
  ctx.db
    .prepare("UPDATE f_handoff_cases SET state = 'answered', answered_by = ?, answer_text = ?, answered_at = ? WHERE n = ? AND state = 'open'")
    .run(by, text, ctx.clock.now().toISOString(), r.n);
  return { kind: "relayed", where, ...(sent.at ? { at: sent.at } : {}) };
}
