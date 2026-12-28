import { fillPersona, personaOf, vnDate, type Bi, type FeatureCtx, type FeatureDb, type IncomingEvent, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { answersTo, saidToVinh } from "../../src/addressing.js";
import { familySendAt } from "../../src/conversation/handoff.js";
import { addDays, vnDay, weekdayOf, type SessionRecord } from "../../src/domain/calendar.js";
import { NO_END } from "../../src/domain/families.js";
import type { MakeUp, MissedLesson } from "../../src/domain/makeups.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { resolveName } from "../../src/matching.js";
import type { LinglotServices } from "../../src/services.js";
import { absentIn, lessonIn, type LessonNotes } from "../../src/sheets/lesson-tabs.js";
import type { StudentRecord } from "../../src/students.js";
import { addressOf, tellTeachers, type TellTeachers } from "../../src/teachers.js";
import { BACK, DONE, match } from "./parse.js";
import type { MakeUpSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "make-up";

const GV_TAB = "gv chinh";
const LIST_TAB = "danh sach";
const DAY_ENDS = "20:00";
/** The last lessons looked at for two missed in a row, and how old the last of them may be: older ones are not brought up again. */
const LESSONS_BACK = 8;
const DAYS_BACK = 14;
/** An absent child is sent the lesson within this many days; later it is of no use. */
const HELP_DAYS = 3;
/** The same person saying the same thing again this soon means the same lesson. */
const SAME_WORD_MS = 10 * 60_000;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const given = (name: string): string => name.trim().split(/\s+/u).at(-1) ?? name;
const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

const ledgers = new WeakMap<FeatureDb, StepLedger>();
function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_make_up_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** Today's step of this key, from `hm` until the evening, once. */
function claimToday(ctx: Ctx, key: string, hm: string): boolean {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const [dueAt, until] = [atTime(today, hm), atTime(today, DAY_ENDS)];
  return now.getTime() >= dueAt.getTime() && now.getTime() < until.getTime() && ledgerOf(ctx).claim(key, { dueAt, until, now }) === "run";
}

/** Writes to the class's teachers; with nobody to write to, the operations group is told so, once a day per class. */
function tell(ctx: Ctx, o: TellTeachers): boolean {
  const told = tellTeachers(ctx, o);
  if (!told.ok) ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${o.classId}:${vnDay(ctx.clock.now())}`, feature: FEATURE_ID, classId: o.classId, text: told.reason });
  return told.ok;
}

// --- what was taught -----------------------------------------------------------------------------------------------------------------

/** What is known of a lesson: from the report on Zalo, else from the class file as it was read this morning. */
export function notesOf(ctx: Ctx, s: SessionRecord): LessonNotes {
  const f = ctx.pack.calendar.reportOf(s.id)?.fields ?? {};
  const file = ctx.db.prepare("SELECT content, homework, recording FROM f_make_up_lessons WHERE session_id = ?").get(s.id) as { content: string | null; homework: string | null; recording: string | null } | undefined;
  const text = (v: unknown, other: string | null | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : (other ?? undefined));
  const content = text(f.content, file?.content);
  const homework = text(f.homework, file?.homework);
  const recordingUrl = s.recordingUrl ?? file?.recording ?? undefined;
  return { ...(content !== undefined ? { content } : {}), ...(homework !== undefined ? { homework } : {}), ...(recordingUrl !== undefined ? { recordingUrl } : {}) };
}

const lessonsSince = (ctx: Ctx, classId: string, from: string): SessionRecord[] =>
  ctx.pack.calendar.list(classId, atTime(from, "00:00"), ctx.clock.now(), { status: ["planned", "held"] }).filter((s) => s.endAt.getTime() <= ctx.clock.now().getTime());

/** Reads the attendance and the lessons' content of the last two weeks from the class file. A file that cannot be read changes nothing. */
async function readFile(ctx: Ctx, classId: string, today: string): Promise<void> {
  const lessons = lessonsSince(ctx, classId, addDays(today, -DAYS_BACK));
  if (lessons.length === 0 || (ctx.pack.classes.get(classId)?.sheetId ?? "") === "") return;
  try {
    const list = await ctx.pack.sheets.readTab(classId, LIST_TAB);
    const gv = await ctx.pack.sheets.readTab(classId, GV_TAB);
    const roster = ctx.pack.students.list(classId).map((s) => ({ id: s.id, name: s.name }));
    for (const s of lessons) {
      const absent = list === undefined ? undefined : absentIn(list.rows, s.date, roster, { held: s.endAt.getTime() <= ctx.clock.now().getTime(), ...(s.n !== undefined ? { n: s.n } : {}) });
      if (absent !== undefined) ctx.pack.attendance.fromFile(s, absent);
      const l = gv === undefined ? {} : lessonIn(gv.rows, s.date);
      if (Object.keys(l).length > 0) {
        ctx.db
          .prepare("INSERT INTO f_make_up_lessons (session_id, content, homework, recording, read_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (session_id) DO UPDATE SET content = excluded.content, homework = excluded.homework, recording = excluded.recording, read_at = excluded.read_at")
          .run(s.id, l.content ?? null, l.homework ?? null, l.recordingUrl ?? null, ctx.clock.now().toISOString());
      }
    }
  } catch (err) {
    ctx.log.warn({ classId, err: msgOf(err) }, "the class file could not be read for the absences; the reports on Zalo are used alone");
  }
}

// --- two lessons missed in a row: the question to the management -----------------------------------------------------------------------

const UNKNOWN_CONTENT: Bi = { vi: "chưa thấy ghi nội dung", en: "no content written down yet" };
const lessonName = (m: MissedLesson): Bi => ({ vi: `${m.n !== undefined ? `buổi ${m.n}` : "buổi"} (${ddmm(m.date)})`, en: `${m.n !== undefined ? `session ${m.n}` : "lesson"} (${ddmm(m.date)})` });
const lessonLine = (m: MissedLesson): Bi => {
  const l = lessonName(m);
  return { vi: `${l.vi}: ${m.content || UNKNOWN_CONTENT.vi}`, en: `${l.en}: ${m.content || UNKNOWN_CONTENT.en}` };
};
const missedOf = (ctx: Ctx, s: SessionRecord): MissedLesson => ({ sessionId: s.id, date: s.date, content: notesOf(ctx, s).content ?? "", ...(s.n !== undefined ? { n: s.n } : {}) });

/** The lessons the student missed in a row that no make-up covers yet; undefined when there are fewer than the setting asks. */
function newlyMissed(ctx: Ctx, studentId: string, classId: string, today: string): SessionRecord[] | undefined {
  const { absences } = ctx.settings.get<MakeUpSettings>(classId);
  const covered = new Set(ctx.pack.makeups.ofStudent(studentId).flatMap((m) => m.missed.map((x) => x.sessionId)));
  return ctx.pack.attendance
    .missedInARow(studentId, LESSONS_BACK)
    .map((run) => run.filter((s) => !covered.has(s.id)))
    .filter((run) => run.length >= absences && (run.at(-1)?.date ?? "") >= addDays(today, -DAYS_BACK))
    .at(-1);
}

function propose(ctx: Ctx, st: StudentRecord, run: SessionRecord[]): void {
  const { absences } = ctx.settings.get<MakeUpSettings>(st.classId);
  const missed = run.map((s) => missedOf(ctx, s));
  const proposed = Math.max(1, Math.floor(missed.length / absences));
  const text = ctx.templates.both("ask", { classId: st.classId, name: st.name, given: given(st.name), count: missed.length, lessons: missed.map(lessonLine), proposed });
  // A draft asked nobody: nothing is written down, so the question is really put once the feature is on.
  if (modeOf(ctx) !== "shadow" && !ctx.pack.makeups.propose({ studentId: st.id, classId: st.classId, missed, proposed }).created) return;
  ctx.pack.askOperations({ key: `${FEATURE_ID}:ask:${st.id}:${run.at(-1)?.id ?? ""}`, feature: FEATURE_ID, classId: st.classId, text });
}

// --- the order, the task, the lessons given -----------------------------------------------------------------------------------------

const giveKey = (id: string): string => `${FEATURE_ID}:give:${id}`;
const nameOf = (ctx: Ctx, m: MakeUp): string => ctx.pack.students.get(m.studentId)?.name ?? "";
export const leftOf = (m: MakeUp): number => Math.max(0, (m.ordered ?? 0) - m.given.length);

/** The management said how many lessons (0: none). The teachers hear of it only now. Undefined when it was decided before. */
export function order(ctx: Ctx, m: MakeUp, lessons: number, by: string): Bi | undefined {
  const decided = ctx.pack.makeups.order(m.id, lessons, by);
  if (!decided) return undefined;
  const name = nameOf(ctx, m);
  if (lessons === 0) return { vi: `Dạ, vậy {{me}} không giao kèm bù cho bạn ${name} (lớp ${m.classId}) ạ.`, en: `All right, no make-up lessons for ${name} (${m.classId}).` };
  const ok = tell(ctx, {
    key: giveKey(m.id),
    classId: m.classId,
    text: ctx.templates.both("give", { ...addressOf(ctx, ctx.pack.people.askedOf(m.classId)), classId: m.classId, name, given: given(name), count: lessons, lessons: m.missed.map(lessonLine) }),
    task: { text: { vi: `xếp lịch kèm bù ${lessons} buổi cho bạn ${name} lớp ${m.classId}`, en: `arrange ${lessons} make-up lesson${lessons === 1 ? "" : "s"} for ${name} in ${m.classId}` } },
  });
  return ok
    ? { vi: `Dạ {{me}} giao nhóm giáo viên lớp ${m.classId} kèm bạn ${name} ${lessons} buổi rồi ạ.`, en: `I have asked the teachers of ${m.classId} to give ${name} ${lessons} make-up lesson${lessons === 1 ? "" : "s"}.` }
    : { vi: `Dạ {{me}} ghi kèm bạn ${name} ${lessons} buổi rồi, nhưng lớp ${m.classId} chưa có nhóm giáo viên hay giáo viên chính nên {{me}} chưa báo được ai ạ.`, en: `Noted, ${lessons} for ${name}, but ${m.classId} has no teacher group or main teacher, so I could not tell anyone.` };
}

export type Given = { n?: number; count?: number; all?: boolean };

/** A teacher said lessons were given. The same lesson said twice, or the same words again within minutes, count once. */
export function gave(ctx: Ctx, m: MakeUp, g: Given, by: string): Bi {
  const name = nameOf(ctx, m);
  const note = g.n !== undefined ? `buổi ${g.n}` : undefined;
  const last = m.given.at(-1);
  const again = (note !== undefined && m.given.some((x) => x.note === note)) || (last !== undefined && last.by === by && last.note === note && ctx.clock.now().getTime() - last.at.getTime() < SAME_WORD_MS);
  let now: MakeUp = m;
  if (!again) for (let i = 0; i < (g.all ? leftOf(m) : Math.min(leftOf(m), g.count ?? 1)); i++) now = ctx.pack.makeups.gave(m.id, by, note) ?? now;
  ctx.pack.teacherTasks.done(giveKey(m.id));
  const what: Bi = note !== undefined ? { vi: ` ${note}`, en: ` session ${g.n ?? ""}` } : { vi: "", en: "" };
  const left = leftOf(now);
  return left > 0
    ? { vi: `Dạ {{me}} ghi bạn ${name} đã kèm${what.vi}, còn ${left} buổi nữa ạ.`, en: `Noted: ${name} had a make-up lesson${what.en}; ${left} to go.` }
    : { vi: `Dạ {{me}} ghi bạn ${name} kèm đủ rồi ạ, {{me}} cảm ơn.`, en: `Noted: ${name} has had all the make-up lessons. Thank you.` };
}

/** The make-ups of these classes in a state, for the named student when one is named. */
export function findMakeUps(ctx: Ctx, state: MakeUp["state"], classIds: string[], name: string | undefined): MakeUp[] {
  const all = ctx.pack.makeups.list({ state }).filter((m) => classIds.includes(m.classId));
  if (name === undefined) return all;
  const r = resolveName(name, all.map((m) => ({ id: m.studentId, name: nameOf(ctx, m) })));
  return all.filter((m) => (r.ok ? m.studentId === r.student.id : r.options.some((o) => o.id === m.studentId)));
}

export const whoOf = (ctx: Ctx, list: MakeUp[]): string => list.map((m) => `${nameOf(ctx, m)} (${m.classId})`).join(", ");

/** Monday morning, and every few days after the last word about them: the make-up lessons not given yet, one message per class. */
function remindLessons(ctx: Ctx, classId: string, today: string): void {
  const { remindEveryDays, remindAt } = ctx.settings.get<MakeUpSettings>(classId);
  const monday = weekdayOf(today) === 1;
  const due = ctx.pack.makeups.list({ state: "ordered", classId }).filter((m) => {
    const last = vnDay(m.remindedAt ?? m.decidedAt ?? m.askedAt);
    if (last >= today) return false;
    // The day before Monday's reminder is left out: two days running would be nagging.
    return monday || (weekdayOf(today) !== 7 && today >= addDays(last, remindEveryDays));
  });
  if (due.length === 0 || !claimToday(ctx, `remind:${classId}:${today}`, remindAt)) return;
  const items = due.map((m) => {
    const left = leftOf(m);
    const l = m.missed.map(lessonName);
    return { vi: `bạn ${nameOf(ctx, m)}: còn ${left} buổi, bù cho ${l.map((x) => x.vi).join(", ")}`, en: `${nameOf(ctx, m)}: ${left} to give, for ${l.map((x) => x.en).join(", ")}` };
  });
  tell(ctx, { key: `${FEATURE_ID}:remind:${classId}:${today}`, classId, text: ctx.templates.both("remind", { ...addressOf(ctx, ctx.pack.people.askedOf(classId)), classId, items }) });
  for (const m of due) ctx.pack.makeups.reminded(m.id);
  ledgerOf(ctx).finish(`remind:${classId}:${today}`, "done");
}

// --- the lesson, for a child who was not there ----------------------------------------------------------------------------------------

/**
 * The morning after, in the absent child's own private group: the recording, what was taught and the homework. It waits for a
 * recording until the last of the three days. A child at home ill gets the lesson without the homework: nobody asks them for work.
 */
function helpAbsent(ctx: Ctx, classId: string, today: string): void {
  const { lessonAt } = ctx.settings.get<MakeUpSettings>(classId);
  if (ctx.clock.now().getTime() < atTime(today, lessonAt).getTime()) return;
  for (const s of lessonsSince(ctx, classId, addDays(today, -HELP_DAYS)).filter((x) => x.date < today)) {
    const notes = notesOf(ctx, s);
    if (notes.recordingUrl === undefined && (today < addDays(s.date, HELP_DAYS) || (notes.content === undefined && notes.homework === undefined))) continue;
    for (const st of ctx.pack.students.list(classId)) {
      const family = ctx.pack.families.familyOf(st.id);
      if (ctx.pack.attendance.wasAbsent(st.id, s.id) !== true || !family || !ctx.pack.families.isOn(st.id)) continue;
      const key = `lesson:${s.id}:${st.id}`;
      if (!claimToday(ctx, key, lessonAt)) continue;
      const homework = ctx.pack.families.pausedUntil(st.id) === undefined ? notes.homework : undefined;
      const passcode = ctx.pack.calendar.reportOf(s.id)?.fields.passcode;
      const text = ctx.templates.both("lesson", {
        name: given(st.name), day: ddmm(s.date), recording: notes.recordingUrl ?? "", passcode: typeof passcode === "string" && notes.recordingUrl !== undefined ? passcode : "", content: notes.content ?? "", homework: homework ?? "",
      });
      const at = familySendAt(ctx, ctx.clock.now());
      // He is "thầy" to the child, whoever of the family reads along.
      const persona = personaOf(ctx.pack.settings);
      const message = { text: fillPersona(text.vi, persona, "vi", "student"), textEn: fillPersona(text.en, persona, "en", "student") };
      ctx.send({ threadId: family.threadId, threadKind: "group", ...message }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 2, ...(at ? { notBefore: at } : {}) });
      ledgerOf(ctx).finish(key, "done");
    }
  }
}

// --- ill with no end: is the child back? -------------------------------------------------------------------------------------------------

/** The children whose reminders are paused with no end, and since when: after a week, and every week again, the teachers are asked. */
function askBack(ctx: Ctx, classId: string, today: string): void {
  const { backEveryDays } = ctx.settings.get<MakeUpSettings>(classId);
  const asked: { st: StudentRecord; since: string; key: string }[] = [];
  for (const st of ctx.pack.students.list(classId)) {
    const p = ctx.pack.families.pauseOf(st.id);
    if (p?.until.getTime() !== NO_END.getTime()) continue;
    const since = vnDay(p.at);
    const times = Math.floor((atTime(today, "12:00").getTime() - atTime(since, "12:00").getTime()) / 86_400_000 / backEveryDays);
    const key = `back:${st.id}:${since}:${times}`;
    if (times >= 1 && claimToday(ctx, key, "00:00")) asked.push({ st, since, key });
  }
  if (asked.length === 0) return;
  const send = `${FEATURE_ID}:back:${classId}:${today}`;
  const children = asked.map((a) => ({ vi: `${a.st.name} (nghỉ từ ${ddmm(a.since)})`, en: `${a.st.name} (since ${ddmm(a.since)})` }));
  tell(ctx, {
    key: send, classId,
    text: ctx.templates.both("back", { ...addressOf(ctx, ctx.pack.people.askedOf(classId)), classId, children: { vi: children.map((c) => c.vi).join(", "), en: children.map((c) => c.en).join(", ") }, given: given(asked[0]?.st.name ?? "") }),
  });
  for (const a of asked) {
    if (modeOf(ctx) !== "shadow") {
      ctx.db
        .prepare("INSERT INTO f_make_up_back (student_id, class_id, asked_key, asked_on) VALUES (?, ?, ?, ?) ON CONFLICT (student_id) DO UPDATE SET class_id = excluded.class_id, asked_key = excluded.asked_key, asked_on = excluded.asked_on")
        .run(a.st.id, classId, send, today);
    }
    ledgerOf(ctx).finish(a.key, "done");
  }
}

// --- the tick ------------------------------------------------------------------------------------------------------------------------

/** Every five minutes: the morning's look at the absences, the reminders, and the lesson for a child who was not there. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const today = vnDay(ctx.clock.now());
  // A teacher who has seen the order plans the lesson in their own time: the hourly follow-ups stop, the reminders below go on.
  for (const t of ctx.pack.teacherTasks.openTasks()) if (t.key.startsWith(`${FEATURE_ID}:give:`) && t.ackedAt !== undefined) ctx.pack.teacherTasks.done(t.key);
  // Without its one learner there was no lesson, so nothing to make up.
  for (const { id } of ctx.pack.classes.list({ status: "active" }).filter((c) => c.kind === "group")) {
    try {
      const off = ctx.pack.classes.offOn(id, today);
      if (!off) remindLessons(ctx, id, today);
      const key = `check:${id}:${today}`;
      if (!off && claimToday(ctx, key, ctx.settings.get<MakeUpSettings>(id).checkAt)) {
        await readFile(ctx, id, today);
        for (const st of ctx.pack.students.list(id)) {
          const run = newlyMissed(ctx, st.id, id, today);
          if (run) propose(ctx, st, run);
        }
        askBack(ctx, id, today);
        ledgerOf(ctx).finish(key, "done");
      }
      helpAbsent(ctx, id, today);
    } catch (err) {
      ctx.log.error({ classId: id, err: msgOf(err) }, "make-up: the class's round failed");
    }
  }
}

// --- what teachers write in their group, without a tag ---------------------------------------------------------------------------------

/** "Đã kèm Khôi buổi 12", "Khôi đi học lại rồi": written down, with a short answer unless the conversation answers it. */
export function onTeacherMessage(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow" || e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.kind !== "teachers" || !g.confirmed || g.classId === undefined || !ctx.pack.people.isStaffOf(e.senderId, g.classId)) return;
  const reply = heardDone(ctx, e, g.classId) ?? heardBack(ctx, e, g.classId);
  if (reply && !saidToVinh(ctx, e)) tell(ctx, { key: `${FEATURE_ID}:heard:${g.classId}:${e.msgId}`, classId: g.classId, text: reply, tag: e.senderId });
}

function heardDone(ctx: Ctx, e: IncomingEvent, classId: string): Bi | undefined {
  const w = match(DONE, e.text ?? "");
  if (!w || (w.classId !== undefined && w.classId !== classId)) return undefined;
  const open = findMakeUps(ctx, "ordered", [classId], w.name);
  if (open.length === 0) return undefined;
  if (open.length > 1) return { vi: `Dạ bạn nào kèm rồi ạ: ${open.map((m) => nameOf(ctx, m)).join(", ")}? {{You}} nhắn “đã kèm ${given(nameOf(ctx, open[0] as MakeUp))}” giúp {{me}} nhé.`, en: `Which student was it: ${open.map((m) => nameOf(ctx, m)).join(", ")}? Please write “đã kèm ${given(nameOf(ctx, open[0] as MakeUp))}”.` };
  return gave(ctx, open[0] as MakeUp, w, e.senderId);
}

function heardBack(ctx: Ctx, e: IncomingEvent, classId: string): Bi | undefined {
  const w = match(BACK, e.text ?? "");
  if (!w || (w.classId !== undefined && w.classId !== classId)) return undefined;
  const asked = (ctx.db.prepare("SELECT student_id, asked_key FROM f_make_up_back WHERE class_id = ?").all(classId) as { student_id: string; asked_key: string }[])
    .filter((r) => ctx.pack.families.pausedUntil(r.student_id)?.getTime() === NO_END.getTime())
    .map((r) => ({ id: r.student_id, name: ctx.pack.students.get(r.student_id)?.name ?? "", key: r.asked_key }));
  let child: { id: string; name: string } | undefined;
  if (w.name !== undefined) {
    const r = resolveName(w.name, asked);
    child = r.ok ? r.student : undefined;
  } else {
    // "Đi học rồi ạ" names nobody: only as the answer to the question, and only when it was about one child.
    const here = asked.filter((a) => answersTo(ctx, e, a.key) !== undefined);
    child = here.length === 1 ? here[0] : undefined;
  }
  if (!child || !ctx.pack.families.back(child.id, classId, e.senderId)) return undefined;
  return { vi: `Dạ, vậy từ hôm nay {{me}} nhắc bài bạn ${child.name} như trước ạ.`, en: `Thank you. I will remind ${child.name} of homework as before from today.` };
}
