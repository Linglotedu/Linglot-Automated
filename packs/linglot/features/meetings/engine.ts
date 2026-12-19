import { biMessage, biText, compactVi, foldVi, normalizeVi, vnDate, vnParts, type ActionCtx, type ActionResult, type Bi, type FeatureCtx, type FeatureDb, type Mode, type Requester } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import type { LinglotServices } from "../../src/services.js";
import type { MeetingsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "meetings";
export const COMMAND_ACTION = "meeting.command";
export const REQUEST_ACTION = "meeting.request";
export const CALL_ACTION = "meeting.call";
export const CANCEL_ACTION = "meeting.cancel";
export const ATTENDANCE_ACTION = "meeting.attendance";
export const REMIND_ACTION = "meeting.remind";

/** The three rows of Điều 22 that concern a meeting, as the article writes them. No amount is ever stored (BQL decides it). */
export const RULE_ABSENT = "Điều 22: Vắng họp";
export const RULE_LATE = "Điều 22: Đến họp muộn";
export const RULE_NO_EXCUSE = "Điều 22: Vắng họp chuyên môn 21h30 thứ Ba không có lý do chính đáng";

const MIN = 60_000;

export type MeetingState = "draft" | "called" | "cancelled" | "held";
export type Meeting = { id: string; calledBy: string; noticeAt: Date; state: MeetingState };

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);
export const settingsOf = (ctx: Ctx): MeetingsSettings => ctx.settings.get<MeetingsSettings>();

export const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_meetings_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export const stepKey = (step: "reminder-1" | "reminder-2" | "excuses", date: string): string => `${step}:${date}`;

// --- time ---------------------------------------------------------------------------------------------------------------

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

export const startOf = (set: MeetingsSettings, date: string): Date => atTime(date, set.at);

/** The window of a step: it opens at `dueAt` and closes when the meeting starts (a late reminder helps nobody). */
export function windowOf(set: MeetingsSettings, date: string, hhmm: string): { dueAt: Date; until: Date } {
  const dueAt = atTime(date, hhmm);
  const start = startOf(set, date);
  return { dueAt, until: start.getTime() > dueAt.getTime() ? start : new Date(dueAt.getTime() + MIN) };
}

/** The first meeting day (the setting's weekday) whose start is still ahead of `now`. */
export function nextMeetingDate(set: MeetingsSettings, now: Date): string {
  const today = vnDay(now);
  for (let i = 0; i <= 7; i++) {
    const d = addDays(today, i);
    if (weekdayOf(d) === set.weekday && startOf(set, d).getTime() > now.getTime()) return d;
  }
  throw new Error("no meeting day found within a week");
}

const pad = (n: number): string => String(n).padStart(2, "0");
export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const hhmmOf = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;

const DAY_NAMES: Record<number, Bi> = {
  1: { vi: "thứ 2", en: "Monday" },
  2: { vi: "thứ 3", en: "Tuesday" },
  3: { vi: "thứ 4", en: "Wednesday" },
  4: { vi: "thứ 5", en: "Thursday" },
  5: { vi: "thứ 6", en: "Friday" },
  6: { vi: "thứ 7", en: "Saturday" },
  7: { vi: "Chủ nhật", en: "Sunday" },
};
export const dayName = (weekday: number): Bi => DAY_NAMES[weekday] ?? { vi: "", en: "" };

/** "thu 3", "thu ba", "chu nhat", "tuesday" (folded) → 1…7; undefined when it is not a weekday. */
export function weekdayFromWords(folded: string | undefined): number | undefined {
  const s = (folded ?? "").trim();
  if (s === "") return undefined;
  const en = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].indexOf(s);
  if (en >= 0) return en + 1;
  if (s === "chu nhat" || s === "cn") return 7;
  const m = /^thu\s+(\S+)$/u.exec(s);
  if (!m) return undefined;
  const names: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6 };
  return names[m[1] as string];
}

// --- meetings -------------------------------------------------------------------------------------------------------------

type Row = { id: string; called_by: string; notice_at: string; state: string };
const toMeeting = (r: Row): Meeting => ({ id: r.id, calledBy: r.called_by, noticeAt: new Date(r.notice_at), state: r.state as MeetingState });

export function meetingOf(ctx: Ctx, date: string): Meeting | undefined {
  const r = ctx.db.prepare("SELECT * FROM f_meetings_meetings WHERE id = ?").get(date) as Row | undefined;
  return r ? toMeeting(r) : undefined;
}

/** The states that count as "a meeting is called" in this mode: shadow sees its own drafts, a real mode never acts on them. */
export const liveStates = (mode: Mode): MeetingState[] => (mode === "shadow" ? ["draft", "called"] : ["called"]);
export const isLive = (m: Meeting | undefined, mode: Mode): boolean => m !== undefined && liveStates(mode).includes(m.state);

/** Meetings of the live states, by date, between two dates inclusive. */
export function liveBetween(ctx: Ctx, from: string, to: string, mode: Mode): Meeting[] {
  return (ctx.db.prepare("SELECT * FROM f_meetings_meetings WHERE id >= ? AND id <= ? ORDER BY id").all(from, to) as Row[]).map(toMeeting).filter((m) => isLive(m, mode));
}

/** The names the registry reads as the staff group (setting group-registry.names.staff), for the refusal text. */
function staffNamesText(ctx: Ctx): string {
  try {
    const names = ctx.pack.settings.effective<{ names: { staff: string[] } }>("group-registry").names.staff;
    if (names.length > 0) return names.map((n) => `“${n}”`).join(", ");
  } catch {
    // The registry is not loaded: the default name below is still the one the rules propose.
  }
  return "“GV LINGLOT ONLINE”";
}

/** The staff group: the one active group of kind "staff". */
export function staffGroup(ctx: Ctx): { ok: true; groupId: string } | { ok: false; reason: Bi } {
  const groups = ctx.directory.activeGroups().filter((g) => g.kind === "staff");
  const only = groups[0];
  if (groups.length === 1 && only) return { ok: true, groupId: only.zaloId };
  const names = staffNamesText(ctx);
  return {
    ok: false,
    reason:
      groups.length === 0
        ? {
            vi: `Linglot chưa thấy nhóm giáo viên nào để đăng họp (nhóm có tên ${names}). Bạn kiểm tra tài khoản Linglot còn ở trong nhóm đó và tên nhóm đúng; nếu nhóm tên khác thì đổi cài đặt group-registry.names.staff trong Bảng điều khiển, mục Cài đặt. Xong thì gõ lại lệnh.`,
            en: `Linglot cannot see a staff group to post the meeting in (a group named ${names}). Please check that the Linglot account is still in that group and that the name is right; if the group has another name, change the setting group-registry.names.staff in the control panel (Bảng điều khiển), Settings. Then type the command again.`,
          }
        : {
            vi: "Linglot thấy hơn một nhóm giáo viên nên không biết đăng họp vào nhóm nào. Bạn để lại một nhóm giáo viên (đổi tên hoặc cho tài khoản Linglot rời nhóm còn lại), xong thì gõ lại lệnh.",
            en: "Linglot sees more than one staff group, so it does not know where to post the meeting. Please keep one staff group (rename the other or remove the Linglot account from it), then type the command again.",
          },
  };
}

/** Display names of the staff group's members by Zalo id; empty when the members cannot be read (logged). */
export async function staffNames(ctx: Ctx, groupId: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    for (const m of await ctx.pack.channel.groupMembers(groupId)) if (!m.isSelf && m.displayName.trim() !== "") names.set(m.id, m.displayName.trim());
  } catch (err) {
    ctx.log.warn({ err: msgOf(err), groupId }, "members not readable");
  }
  return names;
}

// --- finding a person by name ---------------------------------------------------------------------------------------------

const HONORIFIC = /^(?:cô|co|thầy|thay|anh|chị|chi|bạn|ban|ms\.?|mr\.?|mrs\.?|miss|teacher)\s+/iu;
const bare = (name: string): string => normalizeVi(name).replace(HONORIFIC, "").trim();

type Found = { ok: true; id: string; name: string } | { ok: false; reply: Bi };

/**
 * A person by name among the staff group's members. Honorifics are left out on both sides. A sure match is taken, and so is the
 * only person whose name reads the same without diacritics; otherwise the reply lists the candidates or says the name was not found.
 */
export function findPerson(names: Map<string, string>, typed: string): Found {
  const wanted = bare(typed);
  const roster = [...names].map(([id, n]) => ({ id, name: bare(n) || n }));
  const match = matchStudent(wanted, roster, DEFAULT_THRESHOLDS);
  if (match.id !== undefined && match.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, id: match.id, name: names.get(match.id) ?? typed };
  const same = roster.filter((r) => compactVi(r.name) === compactVi(wanted));
  const only = same[0];
  if (same.length === 1 && only) return { ok: true, id: only.id, name: names.get(only.id) ?? typed };
  const candidates = [...new Set([...same.map((r) => r.id), ...(match.id !== undefined ? [match.id] : []), ...match.alternatives.map((a) => a.id)])].map((id) => names.get(id) ?? id);
  if (candidates.length > 0) {
    const list = candidates.map((n) => `“${n}”`).join(", ");
    return {
      ok: false,
      reply: {
        vi: `{{Me}} chưa chắc “${typed}” là ai. Có thể là: ${list}. Bạn gõ lại lệnh với đúng tên trong nhóm giáo viên nhé.`,
        en: `I am not sure who “${typed}” is. It may be: ${list}. Please type the command again with the exact name shown in the staff group.`,
      },
    };
  }
  return {
    ok: false,
    reply: {
      vi: `{{Me}} không tìm thấy “${typed}” trong nhóm giáo viên. Người đó cần ở trong nhóm; bạn gõ lại với đúng tên trong nhóm nhé.`,
      en: `I could not find “${typed}” in the staff group. The person must be in the group; please type the command again with the exact name shown in the group.`,
    },
  };
}

// --- reading "họp: vắng A, B; muộn C" ----------------------------------------------------------------------------------------

export const EXAMPLES = {
  call: { vi: "triệu tập họp thứ 3", en: "call the Tuesday meeting" },
  cancel: { vi: "hủy họp", en: "cancel the meeting" },
  attendance: { vi: "họp: vắng Lan, Minh; muộn Hạnh", en: "meeting: absent Lan, Minh; late Hanh" },
} as const satisfies Record<string, Bi>;

/** "… Bạn gõ đúng theo mẫu này nhé: …" */
export function typeThis(example: Bi, why: Bi): Bi {
  return { vi: `${why.vi} Bạn gõ đúng theo mẫu này nhé: “${example.vi}”.`, en: `${why.en} Please type it like this: “${example.en}”.` };
}

export type Attendance = { absent: string[]; late: string[] };

const ABSENT_WORDS = new Set(["vang", "nghi", "absent"]);
const LATE_WORDS = new Set(["muon", "tre", "late"]);
const ALL_PRESENT = /^(?:du|du roi|day du|tat ca co mat|ca nhom co mat|all present|everyone|everyone present|all here)$/u;

/**
 * "vắng A, B; muộn C" → who is absent and who is late, names as typed; "đủ" / "all present" → nobody. undefined when the words are not
 * in that shape (a part without "vắng" or "muộn", or without a name).
 */
export function parseAttendance(text: string): Attendance | undefined {
  const t = normalizeVi(text).trim();
  if (ALL_PRESENT.test(foldVi(t).replace(/[\s.!]+$/u, ""))) return { absent: [], late: [] };
  const out: Attendance = { absent: [], late: [] };
  for (const part of t.split(/[;\n]/u)) {
    const seg = part.trim();
    if (seg === "") continue;
    const m = /^([^\s:]+)\s*:?\s*(.*)$/su.exec(seg);
    const word = foldVi(m?.[1] ?? "");
    const into = ABSENT_WORDS.has(word) ? out.absent : LATE_WORDS.has(word) ? out.late : undefined;
    if (!m || !into) return undefined;
    const names = (m[2] ?? "").split(/\s*,\s*|\s+(?:và|va|and|&)\s+/iu).map((n) => n.trim().replace(/[.!]+$/u, "")).filter((n) => n !== "");
    if (names.length === 0) return undefined;
    into.push(...names);
  }
  return out.absent.length + out.late.length === 0 ? undefined : out;
}

// --- words ----------------------------------------------------------------------------------------------------------------

export const REFUSAL: Bi = {
  vi: "Việc triệu tập, hủy họp và ghi ai vắng, ai muộn chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.",
  en: "Only the management can call or cancel a meeting and record who was absent or late. Please ask someone in the management team.",
};
export const NO_MEETING: Bi = {
  vi: "Hiện chưa có buổi họp nào được triệu tập. Gõ “triệu tập họp thứ 3” để triệu tập.",
  en: "No meeting has been called yet. Type “call the Tuesday meeting” to call one.",
};

/** The notice of the meeting of `date`, in both languages. */
export function noticeOf(templates: { both(name: string, data: Record<string, unknown>): Bi }, set: MeetingsSettings, date: string): Bi {
  return templates.both("meeting-notice", { day: dayName(set.weekday), date: ddmmOfDate(date), time: set.at });
}

/** Says what happened in the control room and where the command was typed (an approved action's own reply is not posted). */
export function tell(ctx: Ctx, actx: ActionCtx, text: Bi): ActionResult {
  const control = ctx.pack.pinned().controlGroupId;
  const r = actx.requester;
  if (control !== undefined) actx.send({ threadId: control, threadKind: "group", ...biText(text) });
  if (r.kind === "person" && r.threadId !== control) actx.send({ threadId: r.threadId, threadKind: r.threadId === r.zaloId ? "user" : "group", ...biText(text) });
  return biMessage(text);
}

/** Runs a step action (it asks BQL for approval) and says what happened. */
export async function submit(ctx: Ctx, actx: ActionCtx, action: string, args: Record<string, unknown>): Promise<ActionResult> {
  const out = await ctx.pack.run({ action, args, requester: actx.requester, reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({ vi: `{{Me}} đã đưa bản xem trước vào nhóm điều hành, chờ ban quản lý duyệt (${code}).`, en: `I have put the preview in the control group, waiting for the management's approval (${code}).` }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa làm được việc này; đã ghi lại để kiểm tra.", en: "I could not do this; it has been logged for checking." });
}

// --- the tick -----------------------------------------------------------------------------------------------------------------

/** One alert per meeting: nothing is posted when the staff group is gone, and BQL is told why (not in shadow). */
function alertNoGroup(ctx: Ctx, date: string, reason: Bi, mode: Mode): void {
  if (mode === "shadow") return;
  ctx.pack.alert({
    level: "warn",
    key: `meetings-no-staff-group:${date}`,
    titleVi: `Không có nhóm giáo viên để nhắc họp ngày ${ddmmOfDate(date)}`,
    detailVi: reason.vi,
    titleEn: `No staff group to remind of the meeting on ${ddmmOfDate(date)}`,
    detailEn: reason.en,
  });
}

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

async function startReminder(ctx: Ctx, ledger: StepLedger, key: string, date: string, n: 1 | 2): Promise<void> {
  try {
    const out: Outcome = await ctx.pack.run({ action: REMIND_ACTION, args: { date, n }, requester: { kind: "scheduler" }, reason: `meeting reminder ${n} ${date}` });
    if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ key, status: out.status, message: out.messageEn }, "meeting reminder was not started");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** The people who asked for permission, for the control room's list. */
export function excusesOf(ctx: Ctx, date: string): { name: string; kind: Bi; text: string }[] {
  const rows = ctx.db.prepare("SELECT person_id, kind, text, name FROM f_meetings_excuses WHERE meeting_id = ? ORDER BY at, rowid").all(date) as { person_id: string; kind: string; text: string; name: string }[];
  return rows.map((r) => ({ name: r.name || r.person_id, kind: r.kind === "late" ? { vi: "đến muộn", en: "late" } : { vi: "vắng", en: "absent" }, text: r.text }));
}

/** The excuses list for the control room, posted once before the meeting starts: who asked for permission, or that nobody did. */
function postExcuses(ctx: Ctx, set: MeetingsSettings, date: string): void {
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    ctx.log.warn({ date }, "the control room is not pinned; the excuses list is held");
    return;
  }
  const items = excusesOf(ctx, date);
  const b = ctx.templates.both("meeting-excuses", { date: ddmmOfDate(date), time: set.at, items, none: items.length === 0 });
  ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:excuses:${date}` });
}

/**
 * Once a minute: for each called meeting of yesterday and today, the two reminders to the staff group and the excuses list to the
 * control room. Each step is claimed in the ledger first: it runs once whatever the restarts, and one whose window closed is
 * skipped, not run late. A meeting called in shadow is only ever reminded in shadow, as drafts.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const set = settingsOf(ctx);
  const today = vnDay(now);
  const ledger = ledgerOf(ctx);
  for (const m of liveBetween(ctx, addDays(today, -1), today, mode)) {
    const steps = [
      { step: "reminder-1" as const, n: 1 as const, at: set.reminders[0] },
      { step: "reminder-2" as const, n: 2 as const, at: set.reminders[1] },
      { step: "excuses" as const, n: undefined, at: set.excusesAt },
    ];
    for (const s of steps) {
      try {
        const key = stepKey(s.step, m.id);
        const win = windowOf(set, m.id, s.at);
        // A step that was already due when the meeting was called was never due for this meeting.
        if (win.dueAt.getTime() < m.noticeAt.getTime()) continue;
        if (ledger.claim(key, { ...win, now }) !== "run") continue;
        if (s.n === undefined) {
          postExcuses(ctx, set, m.id);
          ledger.finish(key, "done");
          continue;
        }
        const group = staffGroup(ctx);
        if (!group.ok) {
          ledger.finish(key, "failed", group.reason.en);
          alertNoGroup(ctx, m.id, group.reason, mode);
          continue;
        }
        await startReminder(ctx, ledger, key, m.id, s.n);
      } catch (err) {
        ctx.log.error({ date: m.id, step: s.step, err: msgOf(err) }, "meetings step failed");
      }
    }
  }
}
