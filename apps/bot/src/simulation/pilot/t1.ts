import { ask, askAndConfirm } from "../ask.js";
import { calls, hears } from "@linglot/testkit/test-bot";
import { CONTROL, COORDINATOR, GV, MAIN, OWNER, STAFF_GROUP, STUDENTS, TA, TEACHERS, CLASS, type PilotPart } from "./world.js";

/** T1, groups, people and permission: before the week begins cô Hiền says who teaches and "Vinh bắt đầu đi"; nothing else is set up. */
export const t1: PilotPart = {
  task: "T1",
  steps: [
    {
      at: "Mon 04:50",
      async do({ t, check, sentTo }) {
        const { directory: dir, outbox, modes } = t.bot.services;
        const say = async (who: string, text: string): Promise<string> => {
          await t.say(CONTROL, who, text);
          await t.flush();
          return sentTo(CONTROL).at(-1) ?? "";
        };
        await ask(t, CONTROL, COORDINATOR, `nhập danh sách ${CLASS}`, "registry.importRoster", { classId: CLASS });
        await t.flush();
        await t.run(10 * 60_000);
        const known = [MAIN, TEACHERS, STAFF_GROUP, ...STUDENTS.map((s) => s.threadId)].filter((id) => dir.group(id)?.confirmed === true);
        check("Vinh tự nhận ra mọi nhóm theo tên, không ai phải xác nhận", known.length === 3 + STUDENTS.length && !sentTo(CONTROL).some((x) => x.includes("chưa chắc, ")), `${known.length} nhóm`);
        const said = `Lớp ${CLASS}: GV chính cô Lan, trợ giảng cô Mai`;
        await ask(t, CONTROL, COORDINATOR, said, "class.request", { op: "gv", classId: CLASS, text: said, teacher: "cô Lan", assistant: "cô Mai" });
        await t.flush();
        check("Cô Hiền phân công, Vinh xác nhận lại và ghi đúng người", dir.hasRole(GV, "gv", CLASS) && dir.hasRole(TA, "ta", CLASS) && sentTo(CONTROL).some((x) => x.includes("Lan") && x.includes("Mai")));

        const first = STUDENTS[0]!;
        const before = outbox.enqueue({ threadId: first.threadId, threadKind: "group", text: "thử" }, { priority: 1, idempotencyKey: "pilot:early", feature: "nudges", correlationId: "pilot" });
        check("Chưa bắt đầu thì chỉ soạn nháp", outbox.get(before.id)?.state === "draft");
        await askAndConfirm(t, CONTROL, OWNER, `ngừng nhắn nhà ${STUDENTS[3]!.name} lớp ${CLASS}`, "family.voice", { classId: CLASS, students: [STUDENTS[3]!.name], on: false });
        const on = STUDENTS.map((s) => dir.voiceOn(s.threadId));
        check("Nhóm riêng bật sẵn, chỉ nhà cô bảo ngừng là tắt", on.join() === "true,true,true,false", on.join());

        t.ai.reply(hears(/bat dau di/), calls("vinh.start"));
        const asked = await say(COORDINATOR, "Vinh bắt đầu đi");
        check("“Vinh bắt đầu đi”: hỏi lại một lần, nêu việc nào và mấy nhóm", asked.includes("1 nhóm chính, 1 nhóm giáo viên và 3 nhóm riêng") && asked.includes("nhắc lịch học"), asked);
        const started = await say(COORDINATOR, "ừ em");
        const drafting = modes.list().filter((m) => m.mode === "shadow").map((m) => m.feature);
        check("Trả lời “ừ” là mọi việc chạy thật, trừ báo cáo tháng và tin điểm danh Zoom", started.includes("bắt đầu rồi") && drafting.every((f) => f === "monthly-report" || f === "zoom-attendance"), `${started} | ${drafting.join(", ")}`);
      },
    },
    {
      // Before the weekly table is shown at 09:00, so a bare "duyệt" here answers this one draft.
      at: "Mon 08:50",
      async do({ t, check, sentTo }) {
        // Anything else for the class's main group waits for a yes.
        const r = t.bot.services.outbox.enqueue({ threadId: MAIN, threadKind: "group", text: "Tối nay lớp học bù lúc 20h nhé." }, { priority: 1, idempotencyKey: "pilot:main", feature: "control-room", correlationId: "pilot" });
        await t.flush();
        const asked = sentTo(CONTROL).some((x) => x.includes("Tối nay lớp học bù lúc 20h nhé.") && x.includes("B1.9 NHÓM CHÍNH"));
        check("Tin vào nhóm chính phải xin duyệt: bản nháp nêu nhóm nhận và nguyên văn", r.held === true && asked && sentTo(MAIN).length === 0);
        await t.say(CONTROL, COORDINATOR, "duyệt");
        await t.flush();
        check("Một chữ “duyệt” trong nhóm vận hành là đủ", sentTo(MAIN).join() === "Tối nay lớp học bù lúc 20h nhé.", sentTo(MAIN).join(" | "));
      },
    },
    {
      at: "Sun 22:00",
      do({ check, sentTo }) {
        check("Không tin nào vào nhóm GV LINGLOT ONLINE suốt tuần", sentTo(STAFF_GROUP).length === 0, `${sentTo(STAFF_GROUP).length} tin`);
        const off = STUDENTS[3]!;
        check("Nhóm riêng cô bảo ngừng không nhận tin nào suốt tuần", sentTo(off.threadId).length === 0, `${sentTo(off.threadId).length} tin`);
      },
    },
  ],
};
