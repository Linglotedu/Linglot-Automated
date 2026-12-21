import { vnDate } from "@linglot/core";
import { ClassStore, SessionCalendar, TeacherTasks, WeekStore } from "@linglot/pack-linglot";
import { CLASS, GV, MAIN, TEACHERS, type PilotPart, type PilotWorld } from "./world.js";

/** An invented plan: lessons on Tuesday and Friday, in the columns B and C the class files use. */
const week = (header: string, first: number): string[][] => [
  ["", header],
  ["", "Ngày", "Nhiệm vụ HS"],
  ["", "Thứ 2", "Xem lại bài tuần trước"],
  ["", "Thứ 3", `HỌC BUỔI ${first} lúc 20h\nNhận BT Workbook ${first} + Nộp vở ghi`],
  ["", "Thứ 4", "Nộp Shadowing"],
  ["", "Thứ 5", "Nạp BT wb"],
  ["", "Thứ 6", `HỌC BUỔI ${first + 1} lúc 20h\nNộp TAK12`],
  ["", "Thứ 7", "Làm nốt bài còn thiếu"],
  ["", "CN", "Xem lại và nộp hết bài còn thiếu"],
  [],
];

const PLAN = "KẾ HOẠCH";
const plan = (): string[][] => [...week(`KẾ HOẠCH TUẦN 5 LỚP ${CLASS} (14/12 - 20/12)`, 9), ...week(`KẾ HOACH TUẦN 6 LỚP ${CLASS} ( 21/12- 26/12)`, 11)];

const stores = ({ t }: PilotWorld) => {
  const o = { db: t.bot.services.db, clock: t.clock, emit: () => {} };
  const classes = new ClassStore({ ...o, directory: t.bot.services.directory });
  const weeks = new WeekStore(o);
  return {
    lessons: () => new SessionCalendar({ ...o, classes }).list(CLASS, vnDate(2026, 12, 21), vnDate(2027, 1, 4), { status: ["planned", "held"] }).map((s) => `${s.id.slice(CLASS.length + 1)} buổi ${s.n}`),
    dueOn: (iso: string, day: string) => weeks.assignments(CLASS, iso).filter((a) => new Date(a.dueAt.getTime() + 7 * 3_600_000).toISOString().startsWith(day)).map((a) => a.title),
    week: (iso: string) => weeks.get(CLASS, iso),
    openTasks: () => new TeacherTasks(o).openTasks(CLASS).filter((x) => x.key.startsWith("weekly-plan:")).length,
  };
};
/** The teacher changes a day of this week in the file. */
const edit = (w: PilotWorld, label: string, text: string): void => {
  const row = (w.file[PLAN] ?? []).filter((r) => r[1] === label)[1];
  if (row) row[2] = text;
};

/** What the teacher changes in this week on Thursday morning. */
const EDITS: [string, string][] = [["Thứ 5", "Nạp BT wb\nNộp TAK12"], ["Thứ 6", "HỌC BUỔI 12 lúc 19h30"]];

/** T2, the class file and the weekly plan: the week runs on what the teachers write in KẾ HOẠCH; Sunday brings the next one. */
export const t2: PilotPart = {
  task: "T2",
  file: { [PLAN]: plan() },
  steps: [
    {
      at: "Mon 09:30",
      do(w) {
        const s = stores(w);
        w.check("Giờ học và số buổi lấy từ tab KẾ HOẠCH", s.lessons().slice(0, 2).join() === "2026-12-22-2000 buổi 11,2026-12-25-2000 buổi 12", s.lessons().join());
        w.check("Thứ 5 đòi Workbook, thứ 6 đòi TAK12, như thầy cô ghi", s.dueOn("2026-W52", "2026-12-24").join() === "Workbook" && s.dueOn("2026-W52", "2026-12-25").join() === "TAK12");
        const asked = w.sentTo(TEACHERS).filter((x) => x.includes("“21/12 - 26/12”") && x.includes("21/12 - 27/12"));
        w.check("Ngày ghi sai trong file: hỏi nhóm giáo viên đúng một lần", asked.length === 1, `${asked.length} tin`);
      },
    },
    { at: "Thu 10:00", do: (w) => { for (const [label, now] of EDITS) edit(w, label, now); } },
    {
      at: "Thu 11:00",
      do(w) {
        const s = stores(w);
        w.check("Thầy cô sửa file lúc 10h: tối đó đòi theo bản mới, giờ học thứ 6 đổi theo", s.dueOn("2026-W52", "2026-12-24").join() === "Workbook,TAK12" && s.lessons().includes("2026-12-25-1930 buổi 12"), s.lessons().join());
      },
    },
    {
      at: "Sun 08:30",
      do(w) {
        const own = w.file[PLAN] ?? [];
        const text = own.map((r) => r.join(" ")).join("\n");
        w.check("8h Chủ nhật: kế hoạch tuần mới dưới tuần cũ trong tab KẾ HOẠCH, tuần và buổi cộng 1, ngày thật", text.includes("TUẦN 7") && text.includes("28/12- 03/01") && text.includes("HỌC BUỔI 13 lúc 20h") && text.includes("HỌC BUỔI 14 lúc 19h30"), text.split("\n").at(-9) ?? "");
        const theirs = plan();
        for (const [label, now] of EDITS) (theirs.filter((r) => r[1] === label)[1] as string[])[2] = now;
        w.check("Những gì thầy cô đã ghi trong tab KẾ HOẠCH giữ nguyên", JSON.stringify(own.slice(0, theirs.length - 1)) === JSON.stringify(theirs.slice(0, -1)));
        const invited = w.sentTo(TEACHERS).filter((x) => x.includes("em lên kế hoạch tuần 28/12 - 03/01") && x.includes("trước 13:30"));
        w.check("Mời nhóm giáo viên xem, sửa và đăng trước 13:30, kèm link", invited.length === 1 && (invited[0] ?? "").includes("docs.google.com"), `${invited.length} tin`);
      },
    },
    {
      at: "Sun 10:00",
      do: (w) => w.t.say(MAIN, GV, "KẾ HOẠCH TUẦN 7 (28/12 - 03/01)\nThứ 2: Xem lại bài tuần trước\nThứ 3: HỌC BUỔI 13 lúc 20h, nộp vở ghi\nThứ 4: Nộp Shadowing\nThứ 5: Nộp Workbook, TAK12").then(() => undefined),
    },
    {
      at: "Sun 21:30",
      do(w) {
        const s = stores(w);
        w.check("Thầy cô đăng kế hoạch thì thôi nhắc", s.openTasks() === 0 && s.week("2026-W53")?.postedByPerson?.by === GV);
        w.check("Vinh không tự đăng kế hoạch vào nhóm chính", !w.sentTo(MAIN).some((x) => /kế hoạch/iu.test(x)));
      },
    },
  ],
};
