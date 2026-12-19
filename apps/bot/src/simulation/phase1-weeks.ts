import { vnDate, vnParts, type MemberInfo } from "@linglot/core";
import { createLinglotPack } from "@linglot/pack-linglot";
import { checkSends } from "@linglot/testkit/simulate";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { PINNED_LIMITS } from "./phase0-week.js";

/*
 * The Phase 1 rhythm, short form: the whole bot with every Phase 1 feature on a fake channel and a fake clock, from
 * Monday 21 December 2026 00:00 (Vietnam), for one or two weeks. Classes, teachers and the meeting are set up the way the
 * management would, by typed commands approved in the control group; then the week runs: lesson links (one late), the
 * Tuesday meeting, the weekly plan (one approved, one never answered), the Saturday reminders. Every name is invented.
 */

const CONTROL = "control";
const STAFF_GROUP = "g-giao-vien";
const BQL = "u-bql-huong";
const GV_SON = "u-gv-son";
const GV_LAN = "u-gv-lan";
const MAIN_B22 = "g-chinh-b2-2";
const MAIN_B17 = "g-chinh-b1-7";
const FAMILY = new Set([MAIN_B22, MAIN_B17]);
const MONDAY = vnDate(2026, 12, 21);

const TEACHERS: MemberInfo[] = [
  { id: GV_SON, displayName: "Thầy Đặng Văn Sơn", isSelf: false },
  { id: GV_LAN, displayName: "Cô Ngô Thị Lan", isSelf: false },
];

export type Phase1Check = { id: string; nameVi: string; ok: boolean; detail: string };
export type Phase1Report = { weeks: number; checks: Phase1Check[]; sent: number; familySent: number; ok: boolean };

const textsTo = (tb: TestBot, thread: string, since = 0): string[] =>
  tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since).map((l) => l.message.text ?? "");
const count = (tb: TestBot, sql: string, ...args: unknown[]): number => (tb.bot.services.db.prepare(sql).get(...args) as { n: number }).n;
const lastCode = (texts: string[]): string | undefined => texts.map((t) => /#A\d+/.exec(t)?.[0]).filter((c): c is string => c !== undefined).at(-1);

/** Moves the clock to a Vietnam time of December 2026 (or January 2027 for a day below 10), sending what falls due. */
async function at(tb: TestBot, d: number, h: number, m: number): Promise<void> {
  const target = (d < 10 ? vnDate(2027, 1, d, h, m) : vnDate(2026, 12, d, h, m)).getTime();
  const wait = target - tb.clock.now().getTime();
  if (wait > 0) await tb.run(wait);
  await tb.flush();
}

/** BQL types a command in the control group and approves the preview it gets; false when no preview came. */
async function commandApproved(tb: TestBot, text: string): Promise<boolean> {
  const since = tb.clock.now().getTime();
  await tb.say(CONTROL, BQL, text);
  await tb.flush();
  const code = lastCode(textsTo(tb, CONTROL, since));
  if (code === undefined) return false;
  await tb.say(CONTROL, BQL, `${code} ok`);
  await tb.flush();
  return true;
}

/** Runs the Phase 1 weeks in a throwaway folder and reports every check. Never touches a real data folder or Zalo. */
export async function runPhase1Weeks(o: { weeks?: number; assetsRoot?: string } = {}): Promise<Phase1Report> {
  const weeks = o.weeks ?? 1;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 2) throw new Error("weeks must be 1 or 2");
  const checks: Phase1Check[] = [];
  const check = (id: string, nameVi: string, ok: boolean, detail = ""): void => void checks.push({ id, nameVi, ok, detail });
  const tb = await createTestBot({
    pack: createLinglotPack(),
    start: MONDAY,
    modes: {
      "group-registry": "auto",
      "classes-timetable": "auto",
      staff: "auto",
      "teacher-watch": "auto",
      reminders: "auto",
      meetings: "auto",
      "weekly-plan": "confirm",
    },
    heartbeatMs: 3_600_000,
    ...(o.assetsRoot ? { assetsRoot: o.assetsRoot } : {}),
  });
  try {
    tb.bot.services.directory.grantRole(BQL, "bql");
    tb.channel.groups = [
      { id: CONTROL, name: "Điều hành thử", memberCount: 2 },
      { id: "test", name: "Nhóm thử", memberCount: 2 },
      { id: STAFF_GROUP, name: "GV LINGLOT ONLINE", memberCount: 3 },
      { id: MAIN_B22, name: "B2.2 NHÓM CHÍNH", memberCount: 20 },
      { id: MAIN_B17, name: "B1.7 NHÓM CHÍNH", memberCount: 18 },
    ];
    tb.channel.members.set(STAFF_GROUP, TEACHERS);
    // A parent of B2.2 renamed like the teacher: the teacher's name must never resolve to them.
    tb.channel.members.set(MAIN_B22, [{ id: "u-ph-son", displayName: "Đặng Văn Sơn", isSelf: false }]);
    await at(tb, 21, 0, 15); // the registry classifies the groups

    // --- Monday 21/12: the management sets the classes up by command ----------------------------------------------------
    await at(tb, 21, 9, 0);
    const setup = [
      "B2.2 học thứ 2 lúc 20h từ 21/12",
      "B1.7 học thứ 4 lúc 19h30 từ 21/12",
      "lớp B2.2 GV là thầy Đặng Văn Sơn",
      "lớp B1.7 GV là cô Ngô Thị Lan",
      "lớp B2.2 bắt đầu từ 21/12, khóa 20 buổi",
      "triệu tập họp thứ 3",
    ];
    const missing: string[] = [];
    for (const c of setup) if (!(await commandApproved(tb, c))) missing.push(c);
    const b22 = tb.bot.services.db.prepare("SELECT gv_id, cycle_length FROM p_linglot_classes WHERE id = 'B2.2'").get() as { gv_id: string | null; cycle_length: number } | undefined;
    const b17 = tb.bot.services.db.prepare("SELECT gv_id FROM p_linglot_classes WHERE id = 'B1.7'").get() as { gv_id: string | null } | undefined;
    check("setup", "Lớp, GV và họp được lập bằng lệnh đã duyệt", missing.length === 0 && b22?.gv_id === GV_SON && b17?.gv_id === GV_LAN && b22.cycle_length === 20,
      missing.length > 0 ? `không có bản xem trước: ${missing.join("; ")}` : `B2.2 GV ${b22?.gv_id ?? "?"}, ${b22?.cycle_length ?? "?"} buổi/khóa; B1.7 GV ${b17?.gv_id ?? "?"}`);
    const sessions = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE status = 'planned'");
    check("sessions", "Lịch buổi học được tạo", sessions >= 4, `${sessions} buổi`);

    // --- the lesson links ---------------------------------------------------------------------------------------------
    await at(tb, 21, 19, 40);
    await tb.say(MAIN_B22, GV_SON, "Link phòng học tối nay: https://meet.google.com/abc-defg-hij");
    await at(tb, 23, 19, 27);
    await tb.say(MAIN_B17, GV_LAN, "Link Zoom: https://us02web.zoom.us/j/81234567890");
    await at(tb, 23, 21, 0);
    const nudgesSon = textsTo(tb, GV_SON).filter((t) => t.includes("link phòng học")).length;
    const nudgesLan = textsTo(tb, GV_LAN).filter((t) => t.includes("link phòng học")).length;
    const linkFacts = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_lapses WHERE person_id = ? AND rule LIKE 'Điều 22%'", GV_LAN);
    check("links", "Link phòng học (Zoom và Meet): đúng giờ thì im lặng, muộn thì một lần nhắc và một sự việc", nudgesSon === 0 && nudgesLan === 1 && linkFacts === 1,
      `nhắc thầy Sơn ${nudgesSon}, nhắc cô Lan ${nudgesLan}, sự việc ${linkFacts}`);

    // --- Tuesday 22/12: the meeting ------------------------------------------------------------------------------------
    const notices = textsTo(tb, STAFF_GROUP).filter((t) => t.includes("Thông báo họp chuyên môn")).length;
    check("meeting", "Thông báo họp đăng một lần vào nhóm giáo viên", notices === 1, `${notices} thông báo`);

    // --- the weekly plan ----------------------------------------------------------------------------------------------
    await at(tb, 24, 20, 5);
    await tb.say(GV_SON, GV_SON, "không có", { threadKind: "user" });
    await at(tb, 26, 18, 5);
    const sonCode = lastCode(textsTo(tb, GV_SON).filter((t) => t.includes("kế hoạch tuần")));
    if (sonCode !== undefined) await tb.say(GV_SON, GV_SON, `${sonCode} ok`, { threadKind: "user" });
    await at(tb, 27, 10, 30);
    const planB22 = textsTo(tb, MAIN_B22).filter((t) => t.includes("KẾ HOẠCH TUẦN")).length;
    const planB17 = textsTo(tb, MAIN_B17).filter((t) => t.includes("KẾ HOẠCH TUẦN")).length;
    const planFacts = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_lapses WHERE person_id = ? AND rule = 'Điều 19 b'", GV_LAN);
    check("plan", "Kế hoạch tuần: bản đã duyệt đăng một lần, bản không ai duyệt không đăng và có một sự việc", sonCode !== undefined && planB22 === 1 && planB17 === 0 && planFacts === 1,
      `mã duyệt ${sonCode ?? "không có"}, B2.2 ${planB22} lần, B1.7 ${planB17} lần, sự việc ${planFacts}`);
    const deadline = textsTo(tb, MAIN_B22).filter((t) => t.includes("hạn cuối nộp bài")).length + textsTo(tb, MAIN_B17).filter((t) => t.includes("hạn cuối nộp bài")).length;
    check("reminders", "Nhắc hạn nộp bài thứ Bảy, mỗi lớp một lần", deadline === 2, `${deadline} tin`);

    // --- week 2: a link that never comes --------------------------------------------------------------------------------
    if (weeks >= 2) {
      const since = tb.clock.now().getTime();
      await at(tb, 28, 20, 30);
      const nudge = textsTo(tb, GV_SON, since).filter((t) => t.includes("link phòng học")).length;
      const alerts = count(tb, "SELECT COUNT(*) AS n FROM alerts WHERE title_vi LIKE 'Lớp B2.2 chưa có link phòng học%'");
      check("no-link", "Tuần 2: không có link thì nhắc GV một lần và báo ban quản lý một lần", nudge === 1 && alerts === 1, `nhắc ${nudge}, cảnh báo ${alerts}`);
      await at(tb, 3, 10, 30);
    }

    // --- the whole run ----------------------------------------------------------------------------------------------------
    const family = tb.channel.sentLog.filter((l) => FAMILY.has(l.message.threadId));
    // The same reminder text on another day is a new reminder; on the same day it would be a repeat.
    const keyOf = (l: { at: Date; message: { threadId: string; text?: string } }): string => `${l.message.threadId}\u0000${l.message.text ?? ""}\u0000${vnParts(l.at).d}`;
    const twice = family.filter((l, i) => family.findIndex((x) => keyOf(x) === keyOf(l)) !== i);
    check("once", "Không tin nào vào nhóm lớp hai lần trong một ngày", twice.length === 0, twice.map((l) => (l.message.text ?? "").slice(0, 60)).join(" | "));
    const allowed = (t: string): boolean => /KẾ HOẠCH TUẦN|hạn cuối nộp bài|lớp học lúc|học lúc .* hôm nay/u.test(t);
    const approved = family.filter((l) => allowed(l.message.text ?? "")).map((l) => ({ threadId: l.message.threadId, text: l.message.text ?? "" }));
    const L = PINNED_LIMITS;
    for (const r of checkSends(tb.channel.sentLog, { perMinute: L.perMinute, threadSpacingMs: L.threadSpacingSeconds * 1000, quietStart: L.quietStart, quietEnd: L.quietEnd }, { threads: FAMILY, approved })) {
      check(`sends:${r.id}`, `Giới hạn gửi: ${r.id}`, r.ok, r.offending.map((s) => `${s.message.threadId}: ${(s.message.text ?? "").slice(0, 50)}`).join(" | "));
    }
    const parentPicked = count(tb, "SELECT COUNT(*) AS n FROM dir_roles WHERE person_zalo_id = 'u-ph-son'");
    check("resolver", "Phụ huynh trùng tên giáo viên không được chọn", parentPicked === 0, `${parentPicked} vai trò`);
    return { weeks, checks, sent: tb.channel.sentLog.length, familySent: family.length, ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}

/** The report in Vietnamese, one line a check, then the verdict. */
export function summaryPhase1Vi(r: Phase1Report): string {
  const lines = [`Mô phỏng Giai đoạn 1: ${r.weeks} tuần, ${r.sent} tin đã gửi (${r.familySent} vào nhóm lớp).`];
  for (const c of r.checks) lines.push(`${c.ok ? "ĐẠT" : "LỖI"}  ${c.nameVi}${c.detail ? ` (${c.detail})` : ""}`);
  lines.push(`Kết quả: ${r.ok ? "ĐẠT" : "CÓ LỖI"}`);
  return lines.join("\n");
}

