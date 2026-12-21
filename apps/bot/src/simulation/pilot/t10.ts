import { vnDate, vnParts } from "@linglot/core";
import { CLASS, CONTROL, COORDINATOR, MAIN, STUDENTS, TEACHERS, type PilotPart, type PilotWorld } from "./world.js";

/** Day of December 2026 of each weekday of the pilot week. */
const DAY = { Mon: 21, Tue: 22, Wed: 23, Thu: 24, Fri: 25, Sat: 26, Sun: 27 } as const;
type Day = keyof typeof DAY;
const VI: Record<Day, string> = { Mon: "Thứ 2", Tue: "Thứ 3", Wed: "Thứ 4", Thu: "Thứ 5", Fri: "Thứ 6", Sat: "Thứ 7", Sun: "Chủ nhật" };
const PRIVATE = STUDENTS.map((s) => s.threadId);

/**
 * The fixed times of cô Hà's week, each as: the day and Vietnam time it is due, the groups it goes to and words its message
 * holds. A time is kept when the first such message of that day goes in that minute or at most ten minutes later, and none goes
 * earlier that day. The slack is the simulation's, not the bot's: time passes in steps of five minutes, and what a message
 * triggers (each child's list after the Friday table) goes in a later step.
 */
const WEEK: { nameVi: string; day: Day; at: string; to: string[]; words: RegExp }[] = [
  { nameVi: "Thứ 2 5h30: nhắc cô Hiền lấy điểm web LINGLOT (nhóm vận hành)", day: "Mon", at: "05:30", to: [CONTROL], words: /đến giờ lấy kết quả web LINGLOT/u },
  { nameVi: "Thứ 2 8h: tuần có buổi 12, nhắc chuẩn bị đề (nhóm giáo viên)", day: "Mon", at: "08:00", to: [TEACHERS], words: /chuẩn bị đề/u },
  { nameVi: "Thứ 2 8h: bạn giáo viên chấm tay tuần này (nhóm giáo viên)", day: "Mon", at: "08:00", to: [TEACHERS], words: /tự chấm tay/u },
  { nameVi: "Thứ 2 8h30: việc giáo viên chưa làm đúng quy chế tuần trước (nhóm vận hành)", day: "Mon", at: "08:30", to: [CONTROL], words: /việc giáo viên chưa làm đúng quy chế/u },
  { nameVi: "Thứ 2 9h: ảnh thống kê tuần gửi xin duyệt (nhóm giáo viên)", day: "Mon", at: "09:00", to: [TEACHERS], words: /^Bảng thống kê tuần/u },
  { nameVi: "Thứ 2 11h: đăng thống kê, lời khen (nhóm chính)", day: "Mon", at: "11:00", to: [MAIN], words: /^Thống kê bài tập lớp/u },
  { nameVi: "Thứ 2 11h: nhắn nhẹ nhàng em còn thiếu (nhóm riêng)", day: "Mon", at: "11:00", to: PRIVATE, words: /tuần vừa rồi/u },
  ...(["Tue", "Wed", "Thu", "Fri"] as const).map((day) => ({ nameVi: `${VI[day]} 19h30: đòi bài trong ngày (nhóm riêng)`, day, at: "19:30", to: PRIVATE, words: /hôm nay em|thầy chưa thấy (vở|Workbook)/u })),
  ...(["Wed", "Thu"] as const).map((day) => ({ nameVi: `${VI[day]} 21h30: hỏi lại TAK12, bài trên web (nhóm riêng)`, day, at: "21:30", to: PRIVATE, words: /thầy chưa thấy em báo/u })),
  { nameVi: "Thứ 6 19h30: nhắc cô Hiền mở K12 và web LINGLOT (nhóm vận hành)", day: "Fri", at: "19:30", to: [CONTROL], words: /đến giờ lấy kết quả K12 và web LINGLOT/u },
  { nameVi: "Thứ 6 20h30: thống kê tạm thời (nhóm chính)", day: "Fri", at: "20:30", to: [MAIN], words: /tạm thời/u },
  { nameVi: "Thứ 6 ngay sau đó: từng loại bài còn thiếu (nhóm riêng)", day: "Fri", at: "20:30", to: PRIVATE, words: /tuần này em còn thiếu/u },
  { nameVi: "Thứ 7 8h: tin chung hoàn thành bài trong tuần (nhóm riêng)", day: "Sat", at: "08:00", to: PRIVATE, words: /hoàn thành toàn bộ bài tập trong tuần/u },
  { nameVi: "Thứ 7 21h30: nhắc giáo viên chấm bài (nhóm giáo viên)", day: "Sat", at: "21:30", to: [TEACHERS], words: /chưa chấm/u },
  { nameVi: "Chủ nhật 8h: nêu tên bài còn thiếu (nhóm riêng)", day: "Sun", at: "08:00", to: PRIVATE, words: /bổ sung trước 20h/u },
  { nameVi: "Chủ nhật 8h: kế hoạch tuần mới, mời giáo viên xem (nhóm giáo viên)", day: "Sun", at: "08:00", to: [TEACHERS], words: /lên kế hoạch tuần/u },
  { nameVi: "Chủ nhật 20h: chốt số liệu, nhắc cô Hiền lấy K12 (nhóm vận hành)", day: "Sun", at: "20:00", to: [CONTROL], words: /đến giờ lấy kết quả K12 của tuần/u },
  { nameVi: "Thứ 3, buổi 20h: 30 phút trước, nhắc lịch học (nhóm chính)", day: "Tue", at: "19:30", to: [MAIN], words: /^Các em nhớ lịch học hôm nay nhé!$/u },
  { nameVi: "Thứ 6, buổi dời sang 19h30: 30 phút trước, nhắc lịch học (nhóm chính)", day: "Fri", at: "19:00", to: [MAIN], words: /^Các em nhớ lịch học hôm nay nhé!$/u },
  { nameVi: "Thứ 3: 5 phút trước giờ học chưa có link Zoom (nhóm giáo viên)", day: "Tue", at: "19:55", to: [TEACHERS], words: /chưa thấy link phòng học/u },
  { nameVi: "Thứ 3: 1 giờ sau giờ học chưa có báo cáo (nhóm giáo viên)", day: "Tue", at: "22:45", to: [TEACHERS], words: /chưa thấy báo cáo buổi học/u },
];

const LATE_MS = 10 * 60_000;
const hhmm = (d: Date): string => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);

function checkWeek(w: PilotWorld): void {
  for (const x of WEEK) {
    const [h, m] = x.at.split(":").map(Number) as [number, number];
    const due = vnDate(2026, 12, DAY[x.day], h, m).getTime();
    const [from, to] = [vnDate(2026, 12, DAY[x.day]).getTime(), vnDate(2026, 12, DAY[x.day] + 1).getTime()];
    const first = w.t.channel.sentLog.find((l) => x.to.includes(l.message.threadId) && l.at.getTime() >= from && l.at.getTime() < to && x.words.test(l.message.text ?? ""));
    const at = first === undefined ? undefined : Math.floor(first.at.getTime() / 60_000) * 60_000;
    w.check(x.nameVi, at !== undefined && at >= due && at <= due + LATE_MS, first === undefined ? "không có tin" : `gửi lúc ${hhmm(first.at)}`);
  }
}

/**
 * Waits, in real time, until `feature` has queued its message for `thread` today, then sends what is queued. A table is a picture,
 * drawn while the simulated clock runs on; without the wait it would go out some steps late, more on a slower machine.
 */
async function drawn(w: PilotWorld, feature: string, thread: string): Promise<void> {
  const p = vnParts(w.t.clock.now());
  const since = vnDate(p.y, p.m, p.d).toISOString();
  const queued = (): boolean => w.t.bot.services.db.prepare("SELECT 1 FROM outbox WHERE feature = ? AND thread_id = ? AND created_at >= ? LIMIT 1").get(feature, thread, since) !== undefined;
  for (let i = 0; i < 300 && !queued(); i++) await new Promise((r) => setTimeout(r, 100));
  await w.t.flush();
}

/**
 * T10, the week as a whole: every fixed time of cô Hà's week, read from what Vinh sent over the seven days. The other parts check
 * what each message says; this one checks only when it went.
 */
export const t10: PilotPart = {
  task: "T10",
  modes: {},
  steps: [
    // The class list is read before Monday 05:30, as in a class that ran last week.
    { at: "Mon 05:00", do: async (w) => { await w.t.say(CONTROL, COORDINATOR, `nhập danh sách ${CLASS}`); await w.t.flush(); } },
    { at: "Mon 09:00", do: (w) => drawn(w, "weekly-stats", TEACHERS) },
    { at: "Mon 11:00", do: (w) => drawn(w, "weekly-stats", MAIN) },
    { at: "Fri 20:30", do: (w) => drawn(w, "friday-progress", MAIN) },
    { at: "Sun 23:55", do: checkWeek },
  ],
};
