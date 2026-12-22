import { ask } from "../ask.js";
import { vnDate } from "@linglot/core";
import { Families, NO_END, StudentStore, SubmissionStore, WeekStore, type AssignmentKind } from "@linglot/pack-linglot";
import { CLASS, MAIN, STUDENTS, type PilotPart, type PilotStudent, type PilotWorld } from "./world.js";

const WEEK = "2026-W52";
/** On time with paper work; says site work is done; falls ill on Tuesday; a family cô Hà told Vinh to leave alone. */
const [ONTIME, CLAIMS, SICK, OFF] = STUDENTS as [PilotStudent, PilotStudent, PilotStudent, PilotStudent];

/** What the plan of the week sets, for a run in which nothing else has: the kind and the day of December it is due. */
const PLAN: [AssignmentKind, number][] = [["notebook", 22], ["shadowing", 23], ["workbook", 24], ["k12", 25]];

const store = (w: PilotWorld) => ({ db: w.t.bot.services.db, clock: w.t.clock, emit: () => {} });
const hand = (w: PilotWorld, who: PilotStudent, msgId: string, text: string): Promise<void> =>
  w.t.say(who.threadId, who.parentZaloId, text, { msgId, attachments: [{ kind: "photo", refId: msgId, url: `https://photo.example.test/${msgId}.jpg` }] });
/** What a private group heard about homework (other tasks write there too). */
const heard = (w: PilotWorld, who: PilotStudent, since: Date): string[] => w.sentTo(who.threadId, since).filter((x) => /còn thiếu|nộp|chưa thấy|làm xong chưa|bài tập trong tuần/u.test(x));
const at = (day: number, h: number, m: number): Date => vnDate(2026, 12, day, h, m);
/** Vinh's own messages about homework: one per child and time, so a window with two is a failure. */
const only = (texts: string[], ...words: string[]): boolean => texts.length === 1 && words.every((x) => (texts[0] ?? "").includes(x));

/** T4, chasing homework: one week of a child on time, one who says it is done, one who falls ill. */
export const t4: PilotPart = {
  task: "T4",
  steps: [
    {
      at: "Mon 10:00",
      do(w) {
        const weeks = new WeekStore(store(w));
        const have = new Set(weeks.assignments(CLASS, WEEK).map((a) => a.kind));
        for (const [kind, day] of PLAN) if (!have.has(kind)) weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: `${kind} tuần này`, dueAt: at(day, 23, 59) });
      },
    },
    { at: "Tue 18:00", do: (w) => hand(w, ONTIME, "t4-vo-ghi", "vở ghi của con ạ") },
    {
      at: "Tue 20:00",
      async do(w) {
        const since = at(22, 19, 30);
        w.check("19:30 thứ 3: nhắc vở ghi đúng bạn chưa nộp, bạn nộp rồi không bị nhắc", only(heard(w, CLAIMS, since), "vở ghi") && only(heard(w, SICK, since), "vở ghi") && heard(w, ONTIME, since).length === 0);
        await w.t.bot.services.commands.run({ action: "family.notice", args: { kind: "absence", text: "Cháu bị sốt, tối nay cháu xin nghỉ ạ." }, requester: { kind: "person", zaloId: SICK.parentZaloId, threadId: SICK.threadId }, reason: "pilot" });
        const sick = new StudentStore(w.t.bot.services.db, w.t.clock).list(CLASS).find((s) => s.name === SICK.name)?.id ?? "";
        w.check("Bạn báo ốm: thôi nhắc bài đến khi thầy cô báo bạn đi học lại", new Families({ db: w.t.bot.services.db, clock: w.t.clock, directory: w.t.bot.services.directory }).pausedUntil(sick)?.getTime() === NO_END.getTime());
      },
    },
    {
      at: "Wed 20:00",
      async do(w) {
        const since = at(23, 19, 30);
        w.check("19:30 thứ 4: một tin gồm bài còn thiếu và câu hỏi bài trên web", only(heard(w, CLAIMS, since), "vở ghi", "Shadowing") && only(heard(w, ONTIME, since), "Shadowing"));
        await ask(w.t, CLAIMS.threadId, CLAIMS.parentZaloId, "con làm xong shadowing rồi ạ", "homework.claim", { kinds: ["shadowing"], text: "con làm xong shadowing rồi ạ" });
        await w.t.flush();
      },
    },
    {
      at: "Wed 22:00",
      do(w) {
        const since = at(23, 21, 30);
        w.check("21:30 thứ 4: chỉ hỏi lại bạn chưa báo", only(heard(w, ONTIME, since), "Shadowing") && heard(w, CLAIMS, since).length === 0);
      },
    },
    { at: "Thu 18:00", do: (w) => hand(w, ONTIME, "t4-workbook", "workbook ạ") },
    {
      at: "Fri 23:10",
      do(w) {
        const since = at(25, 20, 0);
        const [a, b] = [heard(w, ONTIME, since), heard(w, CLAIMS, since)];
        w.check("Tối thứ 6: danh sách bài còn thiếu của từng bạn, không hỏi lại lúc 21:30", only(a, "TAK12", "Shadowing") && only(b, "vở ghi", "Workbook", "TAK12"), [...a, ...b].join(" | "));
      },
    },
    {
      at: "Sat 12:00",
      do(w) {
        const since = at(26, 8, 0);
        const [a, b] = [heard(w, ONTIME, since), heard(w, CLAIMS, since)];
        w.check("08:00 thứ 7: một tin giống nhau cho mọi nhóm riêng đã bật, trừ bạn ốm", a.length === 1 && a[0] === b[0] && b.length === 1 && heard(w, SICK, since).length === 0);
      },
    },
    {
      at: "Sun 10:00",
      do(w) {
        w.check("Thứ 7 không nhắc lúc 19:30; 08:00 chủ nhật chỉ nêu bài còn thiếu", only(heard(w, CLAIMS, at(26, 12, 0)), "vở ghi", "Workbook", "TAK12"));
      },
    },
    { at: "Sun 19:55", do: (w) => hand(w, CLAIMS, "t4-kip", "vở ghi ạ") },
    { at: "Sun 20:05", do: (w) => hand(w, CLAIMS, "t4-muon", "workbook ạ") },
    {
      at: "Sun 22:00",
      do(w) {
        const subs = new SubmissionStore(store(w));
        w.check("20:00 chủ nhật chốt: nộp trước thì tính, nộp sau coi như không làm", subs.bySource("t4-kip")?.closed === false && subs.bySource("t4-muon")?.closed === true);
        w.check("Bạn ốm không nhận tin nhắc nào từ lúc báo ốm", heard(w, SICK, at(23, 0, 0)).length === 0, heard(w, SICK, at(23, 0, 0)).join(" | "));
        const texts = [ONTIME, CLAIMS, SICK, OFF].map((s) => w.sentTo(s.threadId).join(" "));
        const names = [ONTIME, CLAIMS, SICK, OFF].map((s) => s.name.split(" ").at(-1) ?? s.name);
        w.check("Không nhóm riêng nào nghe chuyện của bạn khác", texts.every((x, i) => names.every((n, j) => i === j || !x.includes(`${n} ơi`))));
        w.check("Không nhắc nộp bài ở nhóm chính", w.sentTo(MAIN).every((x) => !x.includes("còn thiếu") && !x.includes("nộp")), w.sentTo(MAIN).join(" | "));
      },
    },
  ],
};
