import { CONTROL, COORDINATOR, GV, MAIN, OWNER, STAFF_GROUP, STUDENTS, TA, TEACHERS, CLASS, type PilotPart } from "./world.js";

/** T1, groups, people and permission: the class is set up on Monday morning by messages in the operations group. */
export const t1: PilotPart = {
  task: "T1",
  modes: { "group-registry": "auto", "control-room": "auto", "classes-timetable": "auto", staff: "auto" },
  steps: [
    {
      at: "Mon 07:00",
      async do({ t, check, sentTo }) {
        const first = STUDENTS[0]!;
        const before = t.bot.services.outbox.enqueue({ threadId: first.threadId, threadKind: "group", text: "thử" }, { priority: 1, idempotencyKey: "pilot:early", feature: "control-room", correlationId: "pilot" });
        check("Nhóm riêng im lặng khi chưa nói với gia đình", before.refused !== undefined, before.refused ?? "đã nhận tin");
        await t.say(CONTROL, COORDINATOR, `thêm nhóm lớp ${CLASS}`);
        await t.flush();
        const dir = t.bot.services.directory;
        const confirmed = [MAIN, TEACHERS, ...STUDENTS.map((s) => s.threadId)].filter((id) => dir.group(id)?.confirmed === true);
        check("“thêm nhóm lớp B1.9” xác nhận nhóm chính, nhóm giáo viên và các nhóm riêng", confirmed.length === 2 + STUDENTS.length, `${confirmed.length} nhóm`);
        await t.say(CONTROL, COORDINATOR, `Lớp ${CLASS}: GV chính cô Lan, trợ giảng cô Mai`);
        await t.flush();
        check("Cô Hiền phân công, Vinh xác nhận lại và ghi đúng người", dir.hasRole(GV, "gv", CLASS) && dir.hasRole(TA, "ta", CLASS) && sentTo(CONTROL).some((x) => x.includes("Lan") && x.includes("Mai")));
        await t.say(CONTROL, OWNER, `đã trao đổi với nhà ${STUDENTS.slice(0, 3).map((s) => s.name).join(", ")} lớp ${CLASS}`);
        await t.flush();
        const on = STUDENTS.map((s) => dir.voiceOn(s.threadId));
        check("Cô Hà báo đã trao đổi với 3 nhà: chỉ 3 nhóm đó được bật", on.join() === "true,true,true,false", on.join());
        await t.say(CONTROL, COORDINATOR, "thêm nhóm GV LINGLOT ONLINE");
        await t.flush();
        const online = dir.group(STAFF_GROUP);
        check("“thêm nhóm GV LINGLOT ONLINE”: Vinh đọc nhóm đó, không lớp nào", online?.kind === "staff" && online.confirmed && sentTo(CONTROL).at(-1)?.includes("nhóm giáo viên chung") === true, sentTo(CONTROL).at(-1) ?? "");
      },
    },
    {
      // Before the weekly table goes to the approvers at 09:00, so a bare "duyệt" here answers this one draft.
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
        check("Nhóm riêng chưa bật không nhận tin nào suốt tuần", sentTo(off.threadId).length === 0, `${sentTo(off.threadId).length} tin`);
      },
    },
  ],
};
