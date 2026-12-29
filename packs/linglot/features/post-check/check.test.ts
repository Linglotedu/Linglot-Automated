import { describe, expect, it } from "vitest";
import { atTime } from "../../src/domain/calendar.js";
import { check, lessonsOfPlan, weekOfPost, type Checked, type Lesson, type PlannedDay, type Post, type Row, type What } from "./check.js";

/** "27/12 11:20": a moment of these weeks (Monday 21/12 to Sunday 03/01). */
function at(text: string): Date {
  const [, d, m, hm] = /^(\d+)\/(\d+) (\S+)$/u.exec(text) as unknown as [string, string, string, string];
  return atTime(`${m === "1" ? 2027 : 2026}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`, hm);
}
const lesson = (date: string, start: string, n?: number): Lesson => {
  const startAt = atTime(date, start);
  return { date, startAt, endAt: new Date(startAt.getTime() + 105 * 60_000), ...(n === undefined ? {} : { n }) };
};
/** Tuesday and Saturday at 20:00, so the lessons end at 21:45. */
const TUE = lesson("2026-12-22", "20:00", 11);
const SAT = lesson("2026-12-26", "20:00", 12);

const cls = (o: Partial<Checked> = {}): Checked => ({ label: "B1.5", lessons: [], posts: [], readFrom: at("11/12 0:00"), open: [], failed: [], strangers: [], ...o });
const one = (what: What, c: Partial<Checked>, now?: string): Row => {
  const [week, limit, usual] = what === "homework-plan" ? ["2026-W53", "27/12 11:00", "27/12 11:10"] : ["2026-W52", "28/12 13:00", "28/12 13:10"];
  return check({ what, week: week, limit: at(limit), now: at(now ?? (usual)), report: { onTimeHours: 3, fairHours: 8 }, classes: [cls(c)] })[0] as Row;
};
const sunday = (c: Partial<Checked>, now?: string): Row => one("homework-plan", c, now);
const monday = (c: Partial<Checked>, now?: string): Row => one("stats-reports", c, now);
const cells = (r: Row): string[] => r.cells.map((c) => `${c.text}${c.fill === undefined ? "" : ` (${c.fill})`}`);

const HOMEWORK: Post = { kind: "homework", at: at("27/12 9:00") };
const PLAN: Post = { kind: "plan", at: at("26/12 21:00") };
const RESULTS: Post = { kind: "results", at: at("27/12 21:00") };
const planned = (days: PlannedDay[], when = "26/12 21:00"): Post => ({ kind: "plan", at: at(when), days });

describe("which week a post is for", () => {
  it.each([
    // Without dates: from Friday on a plan is for the coming week; before that it is the present one's, and late.
    ["plan", "25/12 8:00", undefined, "2026-W53"], ["homework", "27/12 23:00", undefined, "2026-W53"], ["plan", "28/12 9:00", undefined, "2026-W53"], ["plan", "24/12 9:00", undefined, "2026-W52"],
    ["results", "26/12 9:00", undefined, "2026-W52"], ["results", "28/12 9:00", undefined, "2026-W52"], ["results", "25/12 9:00", undefined, "2026-W51"],
    // The dates it names decide.
    ["plan", "24/12 9:00", "2026-12-28", "2026-W53"], ["plan", "27/12 9:00", "2026-12-21", "2026-W52"], ["results", "25/12 9:00", "2026-12-21", "2026-W52"],
    // A week said to begin on Sunday, homework due on the last day, and results named after the day they are posted on.
    ["plan", "27/12 9:00", "2026-12-27", "2026-W53"], ["homework", "27/12 9:00", "2027-01-03", "2026-W53"], ["results", "28/12 9:00", "2026-12-28", "2026-W52"],
  ] as const)("a %s posted %s that names %s", (kind, when, date, week) => expect(weekOfPost(kind, at(when), date)).toBe(week));
});

describe("extra homework and plan", () => {
  it("is there in time, late, or missing", () => {
    expect(sunday({ posts: [PLAN, HOMEWORK] })).toEqual({ label: "B1.5", cells: [{ text: "Rồi" }, { text: "Rồi" }], notes: [], missing: false });
    const late = sunday({ posts: [HOMEWORK, { kind: "plan", at: at("27/12 13:46") }] }, "27/12 20:00");
    expect([cells(late), late.notes, late.missing]).toEqual([["Rồi", "Chậm (light)"], ["kế hoạch đưa 13h46 CN"], false]);
    const none = sunday({ posts: [{ kind: "plan", at: at("20/12 9:00") }] });
    expect([cells(none), none.notes, none.missing]).toEqual([["Chưa (strong)", "Chưa (strong)"], [], true]);
  });

  it("counts the first post of the week, and names the date of one that is days late", () => {
    expect(cells(sunday({ posts: [PLAN, HOMEWORK, { kind: "plan", at: at("27/12 15:00") }] }, "27/12 20:00"))).toEqual(["Rồi", "Rồi"]);
    expect(sunday({ posts: [HOMEWORK, { kind: "plan", at: at("3/1 8:05"), date: "2026-12-28" }] }, "3/1 9:00").notes).toEqual(["kế hoạch đưa 8h05 CN 03/01"]);
  });

  it("has no colour before the limit", () => {
    expect(sunday({ posts: [PLAN] }, "27/12 9:00")).toEqual({ label: "B1.5", cells: [{ text: "Chưa", none: true }, { text: "Rồi" }], notes: [], missing: false });
  });

  it("says “?” and why where it cannot know", () => {
    const row = (o: Partial<Checked>): unknown[] => {
      const r = sunday({ posts: [HOMEWORK], ...o });
      return [r.cells[1], r.notes, r.missing];
    };
    expect(row({ open: [at("27/12 10:50")] })).toEqual([{ text: "?" }, ["có bài đăng đang chờ xem"], true]);
    expect(row({ failed: [at("26/12 20:00")] })).toEqual([{ text: "?" }, ["có bài đăng chưa đọc được"], false]);
    expect(row({ readFrom: at("26/12 10:00") })).toEqual([{ text: "?" }, ["chưa có lịch sử trước 26/12"], false]);
    // A post of days before could not have been this week's plan.
    expect(row({ failed: [at("22/12 20:00")] })).toEqual([{ text: "Chưa", fill: "strong", none: true }, [], true]);
    expect(row({ strangers: [at("27/12 8:00")] })).toEqual([{ text: "Chưa", fill: "strong", none: true }, ["có file từ tài khoản chưa nhận diện"], true]);
    // What came late may have been posted before, where he could not read it.
    expect(sunday({ posts: [HOMEWORK, { kind: "plan", at: at("27/12 12:00") }], failed: [at("27/12 10:00")] }, "27/12 20:00").notes).toEqual(["kế hoạch đưa 12h CN", "có bài đăng chưa đọc được"]);
  });

  it("believes a teacher who says that there is none that week", () => {
    const none = (kind: "homework" | "plan"): Post => ({ kind, at: at("27/12 10:49"), none: true });
    expect(sunday({ posts: [PLAN, none("homework")] })).toEqual({ label: "B1.5", cells: [{ text: "Không có" }, { text: "Rồi" }], notes: ["giáo viên báo tuần này không có bài tập bổ trợ"], missing: false });
    expect(cells(sunday({ posts: [HOMEWORK, none("plan")] }))).toEqual(["Rồi", "Không có"]);
    // The exercises of that evening's lesson are no late homework.
    expect(cells(sunday({ posts: [PLAN, none("homework"), { kind: "homework", at: at("27/12 21:09") }] }, "27/12 22:00"))).toEqual(["Không có", "Rồi"]);
  });

  it("asks nothing of a class on a break", () => {
    expect(cells(sunday({ off: "break" }))).toEqual(["Nghỉ", "Nghỉ"]);
    const off = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"].map((date): PlannedDay => ({ date, off: true }));
    expect(cells(sunday({ posts: [planned(off)] }))).toEqual(["Nghỉ", "Rồi"]);
    expect(cells(sunday({ posts: [planned([...off, { date: "2027-01-02", n: 5 }])] }))).toEqual(["Chưa (strong)", "Rồi"]);
  });

  describe("the order of the lessons", () => {
    const next = (...ns: (number | undefined)[]): Post => planned(ns.map((n, i) => ({ date: `2026-12-${28 + i}`, ...(n === undefined ? {} : { n }) })));
    const notes = (o: Partial<Checked>): string[] => sunday({ ...o, posts: [HOMEWORK, ...(o.posts ?? [])] }).notes;

    it("follows the plan of the week before, and counts lessons without a number", () => {
      expect(notes({ lessons: [TUE, SAT], posts: [next(13, 14)] })).toEqual([]);
      expect(notes({ lessons: [TUE, SAT], posts: [next(undefined, 14)] })).toEqual([]);
      expect(notes({ lessons: [TUE, SAT], posts: [next(14, 15)] })).toEqual(["Chưa đúng thứ tự buổi (buổi 12 rồi 14)"]);
      expect(notes({ lessons: [TUE, SAT], posts: [next(13, 13)] })).toEqual(["Chưa đúng thứ tự buổi (buổi 13 rồi 13)"]);
      expect(notes({ posts: [next(12, 14)] })).toEqual(["Chưa đúng thứ tự buổi (buổi 12 rồi 14)"]);
    });

    it("follows the last report as well: a lesson that was called off keeps its number", () => {
      const report = (n: number): Post => ({ kind: "report", at: at("24/12 22:00"), lesson: n });
      expect(notes({ lessons: [TUE, SAT], posts: [report(11), next(12, 13)] })).toEqual([]);
      // Without a plan of the week before, a lesson after the last report may not be reported yet.
      expect(notes({ posts: [report(11), next(13)] })).toEqual([]);
      expect(notes({ posts: [report(11), next(15)] })).toEqual(["Chưa đúng thứ tự buổi (buổi 11 rồi 15)"]);
    });

    it("lets a new course begin with lesson 1", () => {
      const end = lesson("2026-12-26", "20:00", 24);
      expect(notes({ lessons: [end], posts: [next(1, 2)] })).toEqual([]);
      expect(notes({ lessons: [SAT], posts: [next(1, 2)] })).toEqual(["Chưa đúng thứ tự buổi (buổi 12 rồi 1)"]);
      expect(notes({ lessons: [SAT], posts: [planned([{ date: "2026-12-29", n: 1, stage: true }, { date: "2027-01-02", n: 2 }])] })).toEqual([]);
    });

    it("begins where the plan begins, also on the Sunday before", () => {
      const sun = lesson("2026-12-27", "20:00", 13);
      expect(notes({ lessons: [TUE, SAT, sun], posts: [planned([{ date: "2026-12-27", n: 13 }, { date: "2027-01-02", n: 14 }])] })).toEqual([]);
    });

    it("is not looked at in the course of one learner, where each skill has its own count", () => {
      expect(notes({ oneToOne: true, lessons: [TUE, SAT], posts: [next(4, 3, 5)] })).toEqual([]);
    });
  });
});

describe("statistics and lesson reports", () => {
  const report = (when: string, o: Partial<Post> = {}): Post => ({ kind: "report", at: at(when), ...o });
  const recording = (when: string, o: Partial<Post> = {}): Post => ({ kind: "recording", at: at(when), ...o });
  /** The reports' cell and the notes of a week with its statistics in time. */
  const week = (lessons: Lesson[], posts: Post[], o: Partial<Checked> = {}, now?: string): [string, string[]] => {
    const r = monday({ lessons, posts: [...posts, RESULTS].sort((a, b) => a.at.getTime() - b.at.getTime()), ...o }, now);
    return [cells(r)[1] as string, r.notes];
  };

  it("judges the statistics by Monday 13:00", () => {
    const stats = (posts: Post[], now?: string): unknown[] => {
      const r = monday({ lessons: [TUE], posts: [report("22/12 22:00"), recording("22/12 22:00"), ...posts] }, now);
      return [cells(r)[0], r.notes];
    };
    expect(stats([RESULTS])).toEqual(["Kịp thời", []]);
    expect(stats([{ kind: "results", at: at("28/12 15:20") }], "28/12 20:00")).toEqual(["Chậm (light)", ["thống kê đưa 15h20 T2"]]);
    // Friday's is the provisional one: alone it is not the week's.
    const friday: Post = { kind: "results", at: at("25/12 21:00"), date: "2026-12-21" };
    expect(stats([friday], "28/12 20:00")).toEqual(["Chưa (strong)", []]);
    expect(stats([friday, { kind: "results", at: at("28/12 9:00") }], "28/12 20:00")).toEqual(["Kịp thời", []]);
    expect(stats([])).toEqual(["Chưa (strong)", []]);
    expect(monday({ off: "break" }).cells).toEqual([{ text: "Nghỉ" }, { text: "Nghỉ" }]);
    // Its only lesson was called off: the homework went on, and so do its statistics.
    expect(cells(monday({ off: "lessons" }))).toEqual(["Chưa (strong)", "Nghỉ"]);
  });

  it("judges a report by 3 and 8 hours after the lesson", () => {
    const only = (when: string): [string, string[]] => week([TUE], [report(when), recording(when)]);
    expect(only("23/12 0:45")).toEqual(["Kịp thời", []]);
    expect(only("22/12 21:30")).toEqual(["Kịp thời", []]);
    expect(only("23/12 0:46")).toEqual(["Tương đối kịp thời", []]);
    expect(only("23/12 5:45")).toEqual(["Tương đối kịp thời", []]);
    expect(only("23/12 7:05")).toEqual(["Chậm (light)", ["báo cáo đưa 7h05 T4"]]);
    expect(week([TUE], [])).toEqual(["Chưa (strong)", []]);
  });

  it("judges each lesson of the week on its own", () => {
    const [a, b] = [report("22/12 22:00"), report("27/12 9:00")];
    expect(week([TUE, SAT], [a, recording("22/12 22:01"), b, recording("27/12 9:00")])).toEqual(["T3 Kịp thời, T7 Chậm (light)", ["báo cáo T7 đưa 9h CN"]]);
    expect(week([TUE, SAT], [a, recording("22/12 22:01")])).toEqual(["T3 Kịp thời, T7 Chưa (strong)", []]);
  });

  it("leaves out a lesson whose time for the report is still running", () => {
    expect(week([TUE, SAT], [report("22/12 22:00"), recording("22/12 22:00")], {}, "26/12 23:00")).toEqual(["T3 Kịp thời", []]);
    expect(week([SAT], [], {}, "26/12 23:00")).toEqual(["Chưa đến hạn", []]);
  });

  it("gives a report the lesson of its date, else of its number, else the last one before it", () => {
    const [THU, FRI] = [lesson("2026-12-24", "20:00", 12), lesson("2026-12-25", "20:00", 13)];
    const rest = [recording("24/12 22:00"), recording("25/12 22:00")];
    // Both posted on Friday night.
    expect(week([THU, FRI], [report("25/12 22:00", { date: "2026-12-24" }), report("25/12 22:05", { date: "2026-12-25" }), ...rest])[0]).toBe("T5 Chậm, T6 Kịp thời (light)");
    expect(week([THU, FRI], [report("25/12 22:00", { lesson: 12 }), report("25/12 22:05", { lesson: 13 }), ...rest])[0]).toBe("T5 Chậm, T6 Kịp thời (light)");
    expect(week([THU, FRI], [report("25/12 22:00"), ...rest])[0]).toBe("T5 Chưa, T6 Kịp thời (strong)");
    // The words, then the picture of the same report: the lesson before it still has none.
    expect(week([THU, FRI], [report("25/12 22:00", { date: "2026-12-25" }), report("25/12 22:01", { date: "2026-12-25" }), ...rest])[0]).toBe("T5 Chưa, T6 Kịp thời (strong)");
    // More than two days later nothing ties it to the lesson.
    expect(week([TUE], [report("25/12 22:00")])[0]).toBe("Chưa (strong)");
  });

  it("says what a report names differently from the plan", () => {
    const rec = [recording("22/12 22:00"), recording("26/12 22:00")];
    expect(week([lesson("2026-12-22", "20:00", 19)], [report("22/12 22:00", { lesson: 15 }), ...rec])).toEqual(["Kịp thời", ["báo cáo ghi buổi 15, kế hoạch là buổi 19"]]);
    // The heading of Tuesday's report was used again on Saturday.
    expect(week([TUE, SAT], [report("22/12 22:00", { date: "2026-12-22" }), report("26/12 22:00", { date: "2026-12-22" }), ...rec])).toEqual(["T3 Kịp thời, T7 Kịp thời", ["báo cáo ghi ngày 22/12, kế hoạch là ngày 26/12"]]);
    // Held a day later than planned: judged from then.
    expect(week([TUE], [report("23/12 22:00", { date: "2026-12-23" }), ...rec])).toEqual(["Kịp thời", ["báo cáo ghi ngày 23/12, kế hoạch là ngày 22/12"]]);
    // Written the morning after and headed with that day: the lesson was the evening before.
    expect(week([TUE], [report("23/12 9:00", { date: "2026-12-23" }), ...rec])).toEqual(["Chậm (light)", ["báo cáo ghi ngày 23/12, kế hoạch là ngày 22/12", "báo cáo đưa 9h T4"]]);
    expect(week([{ date: "2026-12-22", n: 11 }], [report("23/12 9:00", { date: "2026-12-23" }), ...rec])).toEqual(["Đã đưa", ["báo cáo ghi ngày 23/12, kế hoạch là ngày 22/12", "chưa rõ giờ học"]]);
  });

  it("looks for the recording of every lesson", () => {
    expect(week([TUE], [report("22/12 22:00")])).toEqual(["Kịp thời", ["chưa có record"]]);
    expect(week([{ ...TUE, recorded: true }], [report("22/12 22:00")])).toEqual(["Kịp thời", []]);
    expect(week([TUE], [report("22/12 22:00"), recording("23/12 13:05")])).toEqual(["Kịp thời", ["record đưa muộn (13h05 T4)"]]);
    expect(week([TUE, SAT], [report("22/12 22:00"), report("26/12 22:00"), recording("26/12 23:00", { date: "2026-12-26" })])).toEqual(["T3 Kịp thời, T7 Kịp thời", ["T3 chưa có record"]]);
    expect(week([TUE], [report("22/12 22:00")], { failed: [at("22/12 22:10")] })).toEqual(["Kịp thời", []]);
  });

  it("does not know when the lessons are, or at what hour", () => {
    expect(week([], [])).toEqual(["?", ["chưa thấy lịch tuần này"]]);
    expect(week([], [report("22/12 22:00")])).toEqual(["Đã đưa", ["chưa rõ giờ học"]]);
    const noHour: Lesson = { date: "2026-12-22", n: 11 };
    expect(week([noHour], [report("22/12 22:00"), recording("22/12 22:00")])).toEqual(["Đã đưa", ["chưa rõ giờ học"]]);
    expect(week([noHour], [])).toEqual(["Chưa (strong)", []]);
    expect(week([noHour], [], {}, "22/12 23:00")).toEqual(["Chưa đến hạn", []]);
  });

  it("never says “Chưa” where he cannot know", () => {
    expect(week([TUE], [], { open: [at("22/12 22:00")] })).toEqual(["?", ["có bài đăng đang chờ xem"]]);
    expect(week([TUE], [], { failed: [at("22/12 22:00")] })).toEqual(["?", ["có bài đăng chưa đọc được"]]);
    expect(week([TUE, SAT], [report("26/12 22:00"), recording("26/12 22:00")], { readFrom: at("24/12 8:00") })).toEqual(["T3 ?, T7 Kịp thời", ["chưa có lịch sử trước 24/12"]]);
    expect(week([TUE], [], { strangers: [at("22/12 22:00")] })).toEqual(["Chưa (strong)", ["có file từ tài khoản chưa nhận diện"]]);
  });
});

describe("the lessons a posted plan names", () => {
  it("takes the last plan of the week, without days off", () => {
    const first = planned([{ date: "2026-12-28", start: "20:00", n: 12 }], "26/12 9:00");
    const again = planned([{ date: "2026-12-29", start: "19:30", n: 12 }, { date: "2026-12-31", off: true }, { date: "2027-01-02", n: 13 }], "27/12 9:00");
    expect(lessonsOfPlan([first, again, PLAN], "2026-W53", 105)).toEqual([{ date: "2026-12-29", startAt: at("29/12 19:30"), endAt: at("29/12 21:15"), n: 12 }, { date: "2027-01-02", n: 13 }]);
    expect(lessonsOfPlan([first], "2026-W52", 105)).toEqual([]);
  });
});
