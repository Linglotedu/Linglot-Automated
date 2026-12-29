import { same, type Bi } from "@linglot/core";
import { readClock } from "../../src/domain/when.js";

/**
 * The settings people may change by talking to Vinh: an explicit list, nothing else. `who`: the class's own teachers for
 * their class ("class"), or the management only ("management", who may also change any of them for every class).
 * Only settings read on every tick belong here (one read into a job's cron would need the jobs rebuilt). Settings that cost
 * money, remove a safety or hold keys and roles must never be added.
 */
export type Change = { scope: string; path: string; value: unknown };
type Adjustable = {
  label: Bi;
  who: "class" | "management";
  /** What the model writes in `value`, for its description. */
  takes: string;
  /** A time: the earliest it may be. */
  from?: string;
  /** It names one of the management: `build` gets their Zalo id, "" for the operations group. */
  person?: true;
  /** Never for every class at once: with no class in what was said, nothing is set. */
  oneClass?: true;
  /** The changes for `value`, read against the settings in force; or why it cannot be. */
  build(value: string, now: (scope: string) => Record<string, unknown>): { ok: true; changes: Change[]; said: Bi } | { ok: false; reply: Bi };
};

const minutesOf = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const hmOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function time(label: Bi, who: Adjustable["who"], from: string, to: string, changes: (at: string, until: string, now: (scope: string) => Record<string, unknown>) => Change[], windowMin: number): Adjustable {
  return {
    label, who, from, takes: `a time HH:mm, ${from} to ${to}`,
    build(value, now) {
      // A time of the evening said the short way ("8 rưỡi", for a setting that only takes 16:00 to 21:00) has one meaning.
      const said = readClock(value);
      const evening = said !== undefined && said < from && said < "12:00" ? hmOf(minutesOf(said) + 720) : undefined;
      const at = evening !== undefined && evening >= from && evening <= to ? evening : said;
      if (at === undefined || at < from || at > to) return { ok: false, reply: { vi: `Giờ ${label.vi} chỉ đặt được từ ${from} đến ${to}.`, en: `The time of ${label.en} can only be from ${from} to ${to}.` } };
      return { ok: true, changes: changes(at, hmOf(Math.min(minutesOf(at) + windowMin, minutesOf("22:30"))), now), said: same(at) };
    },
  };
}

/** A number of minutes (or days): "25", or "+10" / "-10" against the value in force. */
function amount(label: Bi, who: Adjustable["who"], scope: string, path: string, range: (now: Record<string, unknown>) => [number, number], unit: Bi): Adjustable {
  return {
    label, who, takes: `a number of ${unit.en}; +n or -n only for more or less than now (“sớm hơn 5 phút”)`,
    build(value, now) {
      const settings = now(scope);
      const present = path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], settings) as number;
      const m = /^\s*([+-]?)\s*(\d{1,4})\s*(?:phút|phut|p|ngày|ngay|minutes?|min|days?)?\s*$/iu.exec(value);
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
    label, who, takes: "on or off",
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
  summary: { vi: "bài viết", en: "the writing" }, notebook: { vi: "vở ghi", en: "the notebook" }, workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" }, supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
};

/** The Friday and Monday tables are left out: their times are the centre's own rule. */
export const ADJUSTABLE: Record<string, Adjustable> = {
  // Never later than 21:00: the second question of the evening comes at 21:30.
  "homework-reminder-time": time({ vi: "nhắc bài buổi tối ở nhóm riêng", en: "the evening homework message" }, "class", "16:00", "21:00",
    (at, until) => [{ scope: "nudges", path: "daily.at", value: at }, { scope: "nudges", path: "daily.until", value: until }], 90),
  "homework-second-ask": {
    ...toggle({ vi: "Hỏi lại lần hai trong tối về TAK12 và bài trên web", en: "The second question of the evening about TAK12 and web work" }, "class", "nudges", "again.weekdays"),
    build(value, now) {
      const b = toggle({ vi: "Hỏi lại lần hai trong tối", en: "The second question of the evening" }, "class", "nudges", "again.weekdays").build(value, now);
      return b.ok ? { ...b, changes: [{ scope: "nudges", path: "again.weekdays", value: b.changes[0]?.value === true ? [1, 2, 3, 4] : [] }] } : b;
    },
  },
  ...Object.fromEntries(Object.entries(KINDS).map(([k, l]) => [`remind-${k}`, toggle({ vi: `Nhắc ${l.vi}`, en: `Reminders about ${l.en}` }, "class", "nudges", `kinds.${k}`)])),
  // Off, as the management wants it everywhere, and theirs to switch on: he only sends and likes in family groups; what families ask is left to the teachers.
  "answer-families": {
    ...toggle({ vi: "Trả lời tin nhắn của gia đình trong nhóm riêng", en: "Answering what families write in their own groups" }, "management", "qa", "answers"),
    takes: "on or off; off: he only sends and likes there, the teachers answer",
    build(value, now) {
      const b = toggle({ vi: "Trả lời tin nhắn của gia đình", en: "Answering families" }, "management", "qa", "answers").build(value, now);
      return b.ok && b.changes[0]?.value === false ? { ...b, said: { vi: "tắt, {{me}} chỉ nhắc bài và thả like, họ hỏi gì thì thầy cô trả lời", en: "off: I only send and like, and the teachers answer" } } : b;
    },
  },
  "lesson-reminder-minutes": amount({ vi: "Nhắc học viên trong nhóm chính trước giờ học", en: "The students' reminder in the main group before a lesson" }, "class", "reminders", "soonBeforeMin", () => [10, 180], MINUTES),
  "late-student-minutes": amount({ vi: "Nhắn bạn vắng, muộn mà im lặng thì báo giáo viên sau", en: "Telling the teachers when an absent or late student stays silent, after" }, "class", "late-students", "silenceMin", () => [3, 60], MINUTES),
  "teacher-reminder-minutes": amount({ vi: "Nhắc giáo viên trong nhóm giáo viên trước giờ học", en: "Reminding the teacher in the teachers' group before a lesson" }, "management", "teacher-watch", "beforeLesson.min", () => [5, 120], MINUTES),
  // A link after this moment counts as late, so it is not the teachers' own to move.
  "link-reminder-minutes": amount({ vi: "Nhắc giáo viên gửi link trước giờ học", en: "Asking the teacher for the lesson link before a lesson" }, "management", "teacher-watch", "linkAlertBeforeMin", () => [3, 60], MINUTES),
  "stats-post-reminder": toggle({ vi: "Nhắc thầy cô gửi thống kê bài tập lên nhóm chính (từ tối Chủ nhật, 2 tiếng một lần)", en: "Reminding the teachers to post the homework stats in the main group" }, "management", "weekly-stats", "askForPost"),
  "late-homework-counts": toggle({ vi: "Bài nộp sau 20:00 Chủ nhật vẫn tính là đã nộp", en: "Homework sent after Sunday 20:00 counts as handed in" }, "management", "weekly-stats", "lateCounts"),
  "fees-from-lesson": {
    label: { vi: "Nhắc thu học phí đợt tiếp theo bắt đầu từ", en: "The reminder to collect the next fees starts from" }, who: "management", oneClass: true, takes: "a lesson's number in the course, 1 to 60 (“đến buổi thứ … nhắc cô thu tiền”)",
    build(value) {
      const n = Number(/^\D{0,20}(\d{1,2})\D{0,20}$/u.exec(value)?.[1] ?? NaN);
      if (!(n >= 1 && n <= 60)) return { ok: false, reply: { vi: "{{Me}} nhắc thu học phí từ buổi thứ mấy của khóa ạ?", en: "From which lesson of the course?" } };
      return { ok: true, changes: [{ scope: "test-cycles", path: "feesAt", value: n }], said: { vi: `buổi ${n}`, en: `lesson ${n}` } };
    },
  },
  "fees-to": {
    label: { vi: "Nhắc thu học phí", en: "Who hears the reminder to collect fees" }, who: "management", person: true, takes: `the name of one of the management, who then hears it alone (“thu tiền chỉ nhắn riêng cô”), or "group" for the operations group`,
    build: (value) => ({ ok: true, changes: [{ scope: "test-cycles", path: "feesTo", value }], said: { vi: "vào nhóm vận hành", en: "the operations group" } }),
  },
  "report-reminder-minutes": amount({ vi: "Nhắc báo cáo buổi học sau giờ học", en: "The reminder for the lesson report after a lesson" }, "management", "teacher-watch", "reportNudgeAfterMin",
    (now) => [15, Number(now.reportLateAfterMin) - 1], MINUTES),
};
export const ADJUSTABLE_IDS = Object.keys(ADJUSTABLE) as [string, ...string[]];
/** Not a setting: pauses one student's homework reminders through the action `student.pause`. */
export const PAUSE_STUDENT = "pause-student-reminders";
