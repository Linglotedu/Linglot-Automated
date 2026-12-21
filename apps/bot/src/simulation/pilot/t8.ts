import { ImportStore, ScoreStore } from "@linglot/pack-linglot";
import { CLASS, CONTROL, COORDINATOR, STUDENTS, type PilotPart, type PilotWorld } from "./world.js";

/**
 * T8, results from K12 and the LINGLOT web page. On Friday at 19:30 Vinh asks cô Hiền in the operations group for K12 and the web page,
 * reminds her every 10 minutes and tells cô Hà at the first 10; her pasted K12 table is read, and the asking about K12 stops. On Sunday at
 * 20:00 he asks for K12 again; a result handed in at 20:03 is left out. (The Monday 05:30 ask finds no class set up yet on the first
 * morning of the pilot, so it asks nobody; the unit tests cover it.) The operations group also carries other tasks' messages: only the
 * ones of this feature are counted.
 */
const [khoi, an, han, huy] = STUDENTS as [(typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number]];
const WEEK = "2026-W52";

const asks = (w: PilotWorld, since?: Date): string[] => w.sentTo(CONTROL, since).filter((x) => x.includes("đến giờ lấy kết quả") && x.includes("21/12–27/12"));
const reminders = (w: PilotWorld, since?: Date): string[] => w.sentTo(CONTROL, since).filter((x) => x.includes("vẫn chưa thấy kết quả") && x.includes("21/12–27/12"));
const reports = (w: PilotWorld, since?: Date): string[] => w.sentTo(CONTROL, since).filter((x) => x.includes("đọc xong phần vừa gửi"));
const marks = (w: PilotWorld) => new ScoreStore({ db: w.t.bot.services.db, clock: w.t.clock, emit: () => {} }).forWeek(CLASS, WEEK).filter((s) => s.kind === "k12" && s.source === "import");
const idOf = (w: PilotWorld, name: string): string | undefined => (w.t.bot.services.db.prepare("SELECT id FROM p_linglot_students WHERE class_id = ? AND name = ?").get(CLASS, name) as { id: string } | undefined)?.id;

export const t8: PilotPart = {
  task: "T8",
  modes: { "results-import": "auto" },
  steps: [
    {
      at: "Fri 19:40",
      do(w) {
        const told = asks(w);
        w.check("Thứ sáu 19:30: nhóm vận hành được nhắc lấy kết quả K12 và web của tuần 21/12–27/12, một lần", told.length === 1 && told[0]?.includes("K12 và web LINGLOT") === true && told[0]?.includes("cô Hiền") === true, told.join(" | "));
      },
    },
    {
      at: "Fri 19:45",
      do(w) {
        const owner = w.sentTo(CONTROL).filter((x) => x.startsWith("cô Hà ơi") && x.includes("kết quả K12 và web LINGLOT của tuần 21/12–27/12"));
        w.check("Sau 10 phút chưa có: nhắc lại cô Hiền và báo cô Hà một lần", reminders(w).length >= 1 && owner.length === 1, `${reminders(w).length} nhắc, ${owner.length} báo cô Hà`);
      },
    },
    {
      at: "Fri 19:55",
      async do({ t }) {
        const table = [
          "Họ tên;Kết quả;Thời gian nộp",
          `${khoi.name};;`,
          `${an.name};;`,
          `${han.name};20/20;25/12/2026 08:45`,
          `${huy.name};9/20;25/12/2026 18:30`,
        ].join("\n");
        await t.say(CONTROL, COORDINATOR, `K12 ${CLASS}\n${table}`);
        await t.flush();
      },
    },
    {
      at: "Fri 20:10",
      do(w) {
        const stored = marks(w);
        const hanId = idOf(w, han.name);
        w.check("Bảng K12 dán vào: hai bạn có kết quả được ghi, bạn chưa làm thì không", stored.length === 2 && stored.every((s) => s.assigned === 20) && stored.find((s) => s.studentId === hanId)?.level === "Rất tốt", `${stored.length} điểm`);
        const text = reports(w).at(-1) ?? "";
        w.check("Vinh báo lại số bạn của lớp", text.includes(`${CLASS}, K12`) && text.includes("ghi 2 bạn") && text.includes("Danh sách đủ cả lớp"), text);
        const i = new ImportStore({ db: w.t.bot.services.db, clock: w.t.clock }).of(CLASS, WEEK, "k12");
        w.check("Danh sách đủ cả lớp: bạn không có trong đó là chưa làm (để thống kê phân biệt với chưa nhận bảng)", i?.complete === true && i.rows === 4, JSON.stringify(i));
      },
    },
    {
      at: "Fri 21:10",
      do(w) {
        const after = new Date(w.t.clock.now().getTime() - 60 * 60_000);
        const k12Asked = reminders(w, after).filter((x) => x.includes("K12"));
        w.check("Có bảng đầu tiên là thôi nhắc K12: các lần nhắc sau chỉ hỏi web", k12Asked.length === 0 && reminders(w, after).length >= 1, k12Asked.join(" | "));
      },
    },
    {
      at: "Fri 21:50",
      do(w) {
        const stop = w.sentTo(CONTROL).filter((x) => x.includes("dừng nhắc") && x.includes("21/12–27/12"));
        w.check("Sau 2 giờ thì thôi nhắc web, nói rõ thống kê sẽ ghi là chưa có dữ liệu", stop.length === 1 && stop[0]?.includes("web LINGLOT") === true && stop[0]?.includes("chưa có dữ liệu") === true, stop.join(" | "));
      },
    },
    {
      at: "Sun 20:05",
      do(w) {
        const told = asks(w, new Date(w.t.clock.now().getTime() - 30 * 60_000));
        w.check("Chủ nhật 20:00: nhắc lấy kết quả K12", told.length === 1 && told[0]?.includes("lấy kết quả K12 của tuần 21/12–27/12") === true, told.join(" | "));
      },
    },
    {
      at: "Sun 20:10",
      async do({ t }) {
        const table = [
          "Họ tên;Kết quả;Thời gian nộp",
          `${khoi.name};;`,
          `${an.name};12/20;27/12/2026 20:03`,
          `${han.name};20/20;25/12/2026 08:45`,
          `${huy.name};14/20;27/12/2026 19:40`,
        ].join("\n");
        await t.say(CONTROL, COORDINATOR, `K12 ${CLASS}\n${table}`);
        await t.flush();
      },
    },
    {
      at: "Sun 20:25",
      do(w) {
        const stored = marks(w);
        const huyMark = stored.find((s) => s.studentId === idOf(w, huy.name));
        w.check("Bài nộp sau 20:00 Chủ nhật không được ghi", stored.find((s) => s.studentId === idOf(w, an.name)) === undefined, `${stored.length} điểm`);
        w.check("Bài nộp trước 20:00 thì ghi, kết quả mới thay kết quả tạm của thứ sáu", huyMark?.correct === 14, JSON.stringify(huyMark));
        const text = reports(w).at(-1) ?? "";
        w.check("Vinh nói rõ đã bỏ 1 dòng nộp sau 20:00 Chủ nhật", text.includes("Bỏ 1 dòng nộp sau 20:00 Chủ nhật"), text);
        w.check("Không có tin nào của phần này vào nhóm chính hay nhóm riêng của lớp", w.t.bot.services.db.prepare("SELECT 1 FROM outbox WHERE feature = 'results-import' AND thread_id <> ? LIMIT 1").get(CONTROL) === undefined);
      },
    },
  ],
};
