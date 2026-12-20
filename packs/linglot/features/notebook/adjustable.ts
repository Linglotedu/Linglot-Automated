import type { Bi } from "@linglot/core";

/**
 * The settings people may change by talking to Vinh: an explicit list, nothing else. `who`: the class's own teachers for
 * their class ("class"), or the management only ("management", who may also change any of them for every class).
 * Only settings read on every tick belong here (one read into a job's cron would need the jobs rebuilt). Settings that cost
 * money, remove a safety or hold keys and roles must never be added.
 */
export type Change = { scope: string; path: string; value: unknown };
export type Adjustable = {
  label: Bi;
  who: "class" | "management";
  /** What the model writes in `value`, for its description. */
  takes: Bi;
  /** The changes for `value`, read against the settings in force; or why it cannot be. */
  build(value: string, now: (scope: string) => Record<string, unknown>): { ok: true; changes: Change[]; said: Bi } | { ok: false; reply: Bi };
};

const minutesOf = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const hmOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "20h", "20h30", "8:15", "20:30" as HH:mm. */
export function timeOf(text: string): string | undefined {
  const m = /^\s*(\d{1,2})\s*(?:[:hg]\s*(\d{2})?)?\s*$/iu.exec(text);
  const h = Number(m?.[1]);
  const min = Number(m?.[2] ?? "0");
  return m && h < 24 && min < 60 ? hmOf(h * 60 + min) : undefined;
}

const same = (s: string): Bi => ({ vi: s, en: s });

function time(label: Bi, who: Adjustable["who"], from: string, to: string, changes: (at: string, until: string, now: (scope: string) => Record<string, unknown>) => Change[], windowMin: number): Adjustable {
  return {
    label, who, takes: { vi: `giờ HH:mm, ${from} đến ${to}`, en: `a time HH:mm, ${from} to ${to}` },
    build(value, now) {
      const at = timeOf(value);
      if (at === undefined || at < from || at > to) return { ok: false, reply: { vi: `Giờ ${label.vi} chỉ đặt được từ ${from} đến ${to}.`, en: `The time of ${label.en} can only be from ${from} to ${to}.` } };
      return { ok: true, changes: changes(at, hmOf(Math.min(minutesOf(at) + windowMin, minutesOf("22:30"))), now), said: same(at) };
    },
  };
}

/** A number of minutes (or days): "25", or "+10" / "-10" against the value in force. */
function amount(label: Bi, who: Adjustable["who"], scope: string, path: string, range: (now: Record<string, unknown>) => [number, number], unit: Bi): Adjustable {
  return {
    label, who, takes: { vi: `số ${unit.vi}, hoặc +n, -n so với hiện tại`, en: `a number of ${unit.en}, or +n, -n against the present value` },
    build(value, now) {
      const settings = now(scope);
      const present = path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], settings) as number;
      const m = /^\s*([+-]?)(\d{1,4})\s*$/u.exec(value);
      const n = m ? (m[1] === "+" ? present + Number(m[2]) : m[1] === "-" ? present - Number(m[2]) : Number(m[2])) : NaN;
      const [min, max] = range(settings);
      if (!Number.isInteger(n) || n < min || n > max) {
        return { ok: false, reply: { vi: `${label.vi} chỉ đặt được từ ${min} đến ${max} ${unit.vi} (đang là ${present}).`, en: `${label.en} can only be ${min} to ${max} ${unit.en} (now ${present}).` } };
      }
      return { ok: true, changes: [{ scope, path, value: n }], said: { vi: `${n} ${unit.vi}`, en: `${n} ${unit.en}` } };
    },
  };
}

function toggle(label: Bi, who: Adjustable["who"], scope: string, path: string): Adjustable {
  return {
    label, who, takes: { vi: "on hoặc off", en: "on or off" },
    build(value) {
      const v = /^\s*(?:on|true|yes|bật|có)\s*$/iu.test(value.normalize("NFC")) ? true : /^\s*(?:off|false|no|tắt|không)\s*$/iu.test(value.normalize("NFC")) ? false : undefined;
      if (v === undefined) return { ok: false, reply: { vi: `${label.vi}: chỉ có bật hoặc tắt.`, en: `${label.en}: only on or off.` } };
      return { ok: true, changes: [{ scope, path, value: v }], said: v ? { vi: "bật", en: "on" } : { vi: "tắt", en: "off" } };
    },
  };
}

const MINUTES: Bi = { vi: "phút", en: "minutes" };
const KINDS: Record<string, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" }, k12: { vi: "TAK12", en: "TAK12" }, shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "bài tóm tắt", en: "the summary" }, notebook: { vi: "vở ghi", en: "the notebook" }, supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
};

export const ADJUSTABLE: Record<string, Adjustable> = {
  "homework-reminder-time": time({ vi: "nhắc bài từng bạn", en: "the homework reminders" }, "class", "06:30", "21:30",
    (at, until, now) => [{ scope: "nudges", path: "rounds", value: (now("nudges").rounds as { weekday: number }[]).map((r) => ({ weekday: r.weekday, at, until })) }], 120),
  "homework-reminder-days": amount({ vi: "Số ngày nhắc bài trước hạn", en: "Days before the deadline a reminder may go out" }, "class", "nudges", "withinDays", () => [1, 7], { vi: "ngày", en: "days" }),
  ...Object.fromEntries(Object.entries(KINDS).map(([k, l]) => [`remind-${k}`, toggle({ vi: `Nhắc ${l.vi}`, en: `Reminders about ${l.en}` }, "class", "nudges", `kinds.${k}`)])),
  "deadline-reminder-time": time({ vi: "nhắc hạn nộp bài cuối tuần ở nhóm chính", en: "the weekly deadline reminder in the main group" }, "class", "08:00", "21:00",
    (at, until) => [{ scope: "reminders", path: "deadlineAt.at", value: at }, { scope: "reminders", path: "deadlineUntil", value: until }], 180),
  "lesson-reminder-minutes": amount({ vi: "Nhắc lịch học trước giờ học", en: "The lesson reminder before a lesson" }, "class", "reminders", "soonBeforeMin", () => [10, 180], MINUTES),
  "link-reminder-minutes": amount({ vi: "Nhắc giáo viên gửi link trước giờ học", en: "Asking the teacher for the lesson link before a lesson" }, "class", "teacher-watch", "linkNudgeBeforeMin",
    (now) => [Number(now.linkAlertBeforeMin) + 1, 60], MINUTES),
  "class-brief-minutes": amount({ vi: "Gửi tóm tắt lớp cho giáo viên trước giờ học", en: "The class brief to the teacher before a lesson" }, "class", "class-insight", "brief.minutesBefore", () => [10, 120], MINUTES),
  "report-reminder-minutes": amount({ vi: "Nhắc báo cáo buổi học sau giờ học", en: "The reminder for the lesson report after a lesson" }, "management", "teacher-watch", "reportNudgeAfterMin",
    (now) => [15, Number(now.reportLateAfterMin) - 1], MINUTES),
  "friday-table-time": time({ vi: "đăng bảng tiến độ thứ 6", en: "the Friday progress table" }, "management", "16:00", "21:00",
    (at, until) => [{ scope: "friday-progress", path: "postAt.at", value: at }, { scope: "friday-progress", path: "until", value: until }], 90),
  "praise-messages": toggle({ vi: "Nhắn khen riêng các bạn đạt Rất tốt", en: "Private praise for an excellent week" }, "management", "weekly-stats", "praise"),
};
export const ADJUSTABLE_IDS = Object.keys(ADJUSTABLE) as [string, ...string[]];
/** Not a setting: pauses one student's homework reminders through the action `student.pause`. */
export const PAUSE_STUDENT = "pause-student-reminders";
