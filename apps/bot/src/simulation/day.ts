import { vnDate, vnParts, type GroupInfo, type MemberInfo, type OutboxSettings } from "@linglot/core";
import { createLinglotPack, RosterNotConfigured, type RosterEntry, type RosterSource } from "@linglot/pack-linglot";
import { checkSends, simulateDays, type SendCheckId, type SimStep } from "@linglot/testkit/simulate";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";

/*
 * One day of the whole bot (core, the Linglot pack, the outbox limits) on a fake channel and a fake clock: Monday 21 December
 * 2026. It shows the parts working together, which no unit test does: 47 groups read and confirmed, an announcement to six
 * class groups with a restart in the middle, the day's questions in one message, and every send inside the limits. The
 * centre's own week is `pilot-week.ts`. Every group, class and person below is invented.
 */

const MONDAY = vnDate(2026, 12, 21);

export const CONTROL = "g-dieu-hanh";
export const TEST_GROUP = "g-thu-nghiem";
const SELF = "fake-account";
/** The control group's people: they get the BQL role from the registry's first roles, not by hand. */
const STAFF: MemberInfo[] = [
  { id: "u-thanh-huong", displayName: "Cô Thanh Hương", isSelf: false },
  { id: "u-minh-duc", displayName: "Thầy Minh Đức", isSelf: false },
  { id: "u-bao-ngoc", displayName: "Cô Bảo Ngọc", isSelf: false },
];
const BQL = "u-thanh-huong";

const MAIN_CLASSES = ["A2.3", "A2.4", "B1.1", "B1.2", "B1.5", "B1.7", "B1.8", "B2.1", "B2.2", "B2.4", "C1.1", "IE5", "IE6", "IE7", "IE9"];
const mainId = (classId: string): string => `g-chinh-${classId.toLowerCase().replace(".", "-")}`;

/** The class lists of the three classes that have private groups. */
const ROSTERS: Record<string, string[]> = {
  "B1.7": ["Hoàng Gia Bảo", "Nguyễn Minh Anh", "Trần Khánh Linh", "Lê Đức Huy", "Phạm Thu Trang", "Vũ Quốc Khánh", "Đặng Ngọc Hân", "Bùi Tuấn Kiệt", "Đỗ Thanh Tâm", "Ngô Hải Yến"],
  "B2.2": ["Nguyễn Thị Na", "Trịnh Hoàng Nam", "Lý Phương Thảo", "Lý Gia Hưng", "Phan Bảo Ngọc", "Tạ Minh Quân", "Hồ Diệu Linh", "Châu Khải Phong", "Lâm Tường Vy", "Cao Nhật Minh"],
  IE6: ["Lê Minh Thu", "Trương Đăng Khoa", "Võ Hà My", "Dương Thế Vinh", "Kiều Anh Tuấn", "Huỳnh Ngọc Diệp", "Quách Gia Hân", "Mạc Thiên Ân", "Từ Bảo Anh", "La Thùy Dung"],
};
/**
 * The three private groups whose names the registry cannot settle by itself: a given name alone, a nickname, and a name
 * that differs from the list only by a mark. The other 27 carry the student's full name.
 */
const UNSURE: Record<string, string> = { "Hoàng Gia Bảo": "Bảo", "Nguyễn Thị Na": "Bé Na", "Lê Minh Thu": "Minh Thư" };

type Fixture = GroupInfo & { kind: "main" | "private" | "control" | "test"; classId?: string };

function fixtures(): Fixture[] {
  const groups: Fixture[] = [
    { id: CONTROL, name: "XÂY ZALO LÀM VIỆC", memberCount: STAFF.length + 1, kind: "control" },
    { id: TEST_GROUP, name: "Linglot – Thử nghiệm", memberCount: 3, kind: "test" },
  ];
  for (const c of MAIN_CLASSES) groups.push({ id: mainId(c), name: `${c} NHÓM CHÍNH`, memberCount: 20, kind: "main", classId: c });
  for (const [classId, names] of Object.entries(ROSTERS)) {
    names.forEach((full, i) => {
      groups.push({
        id: `g-rieng-${classId.toLowerCase().replace(".", "-")}-${String(i + 1).padStart(2, "0")}`,
        name: `${classId}. ${UNSURE[full] ?? full}`,
        memberCount: 3,
        kind: "private",
        classId,
      });
    });
  }
  return groups;
}

/** The class sheets, read by the registry's 06:00 roster import (the first import is applied directly). */
class WeekRoster implements RosterSource {
  read(classId: string): Promise<RosterEntry[]> {
    const names = ROSTERS[classId];
    if (!names) return Promise.reject(new RosterNotConfigured(`Lớp ${classId} chưa có liên kết bảng tính.`, `Class ${classId} has no spreadsheet link.`));
    return Promise.resolve(names.map((name, i) => ({ name, row: i + 2 })));
  }
}

export type DayCheck = { nameVi: string; ok: boolean; detailVi: string };

export type DayReport = {
  checks: DayCheck[];
  /** Messages the fake channel sent, and how many of them went to main and private groups. */
  sent: number;
  familySent: number;
  /** What the simulation changed from the shipped defaults, in Vietnamese. */
  simulationOnlyVi: string[];
  ok: boolean;
};

const BODY_TRIAL = "Thông báo: tuần này lớp học bình thường, các con nhớ mang sách bài tập nhé.";
const BODY_SIX = "Thông báo: thứ Bảy 26/12 các lớp nghỉ, học bù vào chủ nhật 27/12 cùng giờ.";
/**
 * The limits the day checks against. They are fixed here, not read from settings: a changed default must not quietly
 * loosen the check (the day then fails on "Giới hạn gửi").
 */
export const PINNED_LIMITS = { perMinute: 40, threadSpacingSeconds: 2, quietStart: "23:30", quietEnd: "06:00" } as const;
const SIX_CLASSES = ["B1.1", "B1.2", "B1.5", "B1.7", "B1.8", "B2.1"];

const textsTo = (tb: TestBot, thread: string, since = 0): string[] =>
  tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since).map((l) => l.message.text ?? "");
const askCode = (texts: string[]): string | undefined => texts.filter((t) => t.includes("Xem trước")).map((t) => /#A\d+/.exec(t)?.[0]).filter((c) => c !== undefined).at(-1);
const count = (tb: TestBot, sql: string, ...args: unknown[]): number => (tb.bot.services.db.prepare(sql).get(...args) as { n: number }).n;
const hm = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
};

/** Steps the clock one second at a time until `done` holds (at most `maxMs`). */
async function until(tb: TestBot, done: () => boolean, maxMs: number): Promise<boolean> {
  for (let waited = 0; waited < maxMs && !done(); waited += 1000) await tb.run(1000);
  return done();
}

/** Runs the day in a throwaway folder and reports every check. Never touches a real data folder or Zalo. */
export async function runDay(o: { assetsRoot?: string } = {}): Promise<DayReport> {
  const groups = fixtures();
  const family = new Set(groups.filter((g) => g.kind === "main" || g.kind === "private").map((g) => g.id));
  const checks: DayCheck[] = [];
  const approved: { threadId: string; text: string }[] = [];
  const check = (nameVi: string, ok: boolean, detailVi = ""): void => void checks.push({ nameVi, ok, detailVi });
  const simulationOnlyVi = ["control-room.broadcastTargets = main-groups từ 13:20 (mặc định là test-only: chỉ gửi vào nhóm thử nghiệm). Chỉ trong mô phỏng, vì kênh là kênh giả."];

  const tb = await createTestBot({
    pack: createLinglotPack({ roster: new WeekRoster() }),
    start: MONDAY,
    modes: { "group-registry": "auto", "control-room": "auto" },
    machine: { controlGroupId: CONTROL, testGroupId: TEST_GROUP, admins: [] },
    settings: { "group-registry.sheets": Object.keys(ROSTERS).map((classId) => ({ classId, sheetId: `sheet-${classId}` })) },
    heartbeatMs: 15 * 60_000,
    ...(o.assetsRoot !== undefined ? { assetsRoot: o.assetsRoot } : {}),
  });
  tb.channel.groups = groups.map(({ id, name, memberCount }) => ({ id, name, memberCount }));
  tb.channel.members.set(CONTROL, [{ id: SELF, displayName: "Linglot", isSelf: true }, ...STAFF]);

  const startBroadcast = async (t: TestBot, classes: string[], body: string): Promise<string | undefined> => {
    const since = t.clock.now().getTime();
    await t.say(CONTROL, BQL, `gửi các nhóm ${classes.join(", ")}: ${body}`);
    await t.flush();
    const code = askCode(textsTo(t, CONTROL, since));
    if (code !== undefined) {
      await t.say(CONTROL, BQL, `${code} ok`);
      await t.flush();
    }
    return code;
  };

  const script: SimStep[] = [
    {
      at: "Mon 12:00",
      do: (t) => {
        const wrong = groups.filter((g) => {
          const r = t.bot.services.directory.group(g.id);
          return !r || r.kind !== g.kind || (g.classId !== undefined && r.classId !== g.classId) || r.name !== g.name;
        });
        check(`Đồng bộ phân loại đúng cả ${groups.length} nhóm (15 nhóm chính, 30 nhóm riêng, nhóm điều hành, nhóm thử nghiệm)`, wrong.length === 0, wrong.map((g) => g.name).join(", "));
        const dir = t.bot.services.directory;
        const bql = STAFF.filter((s) => dir.hasRole(s.id, "bql")).length;
        check("Ở trong nhóm điều hành không tự cho ai quyền ban quản lý (chủ trung tâm chọn trên trang Cài đặt)", bql === 0 && !dir.hasRole(SELF, "bql"), `${bql}/${STAFF.length} người`);
        // The owner ticks the management on the admin page (Settings, People and roles); done here as the page would.
        for (const s of STAFF) dir.grantRole(s.id, "bql");
        return Promise.resolve();
      },
    },
    {
      at: "Mon 12:30",
      do: async (t) => {
        for (const c of SIX_CLASSES) await t.say(CONTROL, BQL, `thêm nhóm lớp ${c}`);
        await t.flush();
        const ok = SIX_CLASSES.filter((c) => t.bot.services.directory.group(mainId(c))?.confirmed === true);
        check("Cô xác nhận nhóm của 6 lớp bằng tin nhắn “thêm nhóm lớp …”", ok.length === SIX_CLASSES.length, ok.join(", "));
      },
    },
    {
      at: "Mon 13:00",
      do: async (t) => {
        const since = t.clock.now().getTime();
        const code = await startBroadcast(t, SIX_CLASSES, BODY_TRIAL);
        await t.run(10 * 60_000);
        const refused = textsTo(t, CONTROL, since).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm"));
        const toFamily = t.channel.sentLog.filter((l) => l.at.getTime() >= since && family.has(l.message.threadId)).length;
        check("Với cài đặt mặc định (chỉ nhóm thử nghiệm), tin gửi 6 nhóm chính bị từ chối khi duyệt và không gửi gì", code !== undefined && refused && toFamily === 0 && count(t, "SELECT COUNT(*) AS n FROM broadcasts") === 0, `mã ${code ?? "không có"}, ${toFamily} tin tới nhóm gia đình`);
        t.bot.services.settings.setOverride("control-room", "broadcastTargets", "main-groups", "mô phỏng", "mô phỏng trên kênh giả");
      },
    },
    {
      at: "Mon 14:00",
      do: async (t) => {
        const since = t.clock.now().getTime();
        const targets = SIX_CLASSES.map(mainId);
        const sixSent = () => t.channel.sentLog.filter((l) => l.at.getTime() >= since && l.message.text === BODY_SIX);
        const code = await startBroadcast(t, SIX_CLASSES, BODY_SIX);
        for (const id of targets) approved.push({ threadId: id, text: BODY_SIX });
        const third = await until(t, () => sixSent().length >= 3, 30 * 60_000);
        check("Tin gửi 6 nhóm chính được duyệt và bắt đầu gửi", code !== undefined && third, `mã ${code ?? "không có"}`);
        await t.restart();
        check("Khởi động lại bot ngay sau tin thứ 3", sixSent().length === 3, `${sixSent().length} tin trước khi khởi động lại`);
        await t.run(10 * 60_000);
        const sends = sixSent();
        const threads = sends.map((l) => l.message.threadId);
        const unique = new Set(threads);
        check("Sau khi khởi động lại: đúng 6 tin, mỗi nhóm một tin, không nhóm nào nhận hai lần", sends.length === 6 && unique.size === 6 && targets.every((id) => unique.has(id)), `${sends.length} tin tới ${unique.size} nhóm`);
        const gapMin = t.bot.services.settings.effective<OutboxSettings>("outbox").broadcastGapMinSeconds * 1000;
        const gaps = sends.slice(1).map((l, i) => l.at.getTime() - (sends[i] as (typeof sends)[number]).at.getTime());
        const shortest = gaps.length > 0 ? Math.min(...gaps) : 0;
        check(`Các tin cách nhau ít nhất ${gapMin / 1000} giây (khoảng cách tối thiểu trong cài đặt)`, gaps.length === 5 && shortest >= gapMin, `ngắn nhất ${Math.round(shortest / 1000)} giây`);
      },
    },
    {
      at: "Mon 18:30",
      do: (t) => {
        const batches = t.channel.sentLog.filter((l) => l.message.threadId === CONTROL && (l.message.text ?? "").includes("Linglot cần xác nhận"));
        const at = batches[0] ? hm(batches[0].at) : "";
        check("Các nhóm chưa chắc được hỏi trong đúng một tin lúc 18:00", batches.length === 1 && at.startsWith("18:0"), `${batches.length} tin xác nhận, lúc ${at}`);
        return Promise.resolve();
      },
    },
  ];

  try {
    try {
      await simulateDays(tb, 1, script);
    } catch (err) {
      check("Mô phỏng chạy hết, không lỗi", false, err instanceof Error ? err.message : String(err));
    }
    const s = tb.bot.services.settings.effective<OutboxSettings>("outbox");
    const L = PINNED_LIMITS;
    const same = s.globalPerMinute === L.perMinute && s.threadSpacingSeconds === L.threadSpacingSeconds && s.quietStart === L.quietStart && s.quietEnd === L.quietEnd;
    check(`Giới hạn gửi trong cài đặt đúng như đã chốt (${L.perMinute} tin/phút, cách ${L.threadSpacingSeconds} giây, yên lặng ${L.quietStart}–${L.quietEnd})`, same,
      same ? "" : `cài đặt: ${s.globalPerMinute} tin/phút, ${s.threadSpacingSeconds} giây, ${s.quietStart}–${s.quietEnd}`);
    const results = checkSends(tb.channel.sentLog, { perMinute: L.perMinute, threadSpacingMs: L.threadSpacingSeconds * 1000, quietStart: L.quietStart, quietEnd: L.quietEnd }, { threads: family, approved });
    for (const r of results) {
      const worst = r.id === "per-minute" ? `nhiều nhất ${r.worst ?? 0} tin/phút` : r.id === "thread-spacing" && r.worst !== undefined ? `gần nhất ${Math.round(r.worst / 1000)} giây` : "";
      const bad = r.offending.slice(0, 3).map((l) => `${hm(l.at)} ${l.message.threadId}`).join(", ");
      check(SEND_CHECK_NAMES[r.id], r.ok, [worst, bad].filter((x) => x !== "").join("; "));
    }
    const status = tb.bot.status();
    check("Lúc kết thúc: bot vẫn chạy, mọi tính năng đều nạp được", status.phase === "running" && status.features.failed.length === 0, status.phase);
    const familySent = tb.channel.sentLog.filter((l) => family.has(l.message.threadId)).length;
    return { checks, sent: tb.channel.sentLog.length, familySent, simulationOnlyVi, ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}

/** The outbox's promises, checked over everything a simulation sent. */
export const SEND_CHECK_NAMES: Record<SendCheckId, string> = {
  "per-minute": `Không quá ${PINNED_LIMITS.perMinute} tin trong một phút`,
  "thread-spacing": `Hai tin vào cùng một cuộc trò chuyện cách nhau ít nhất ${PINNED_LIMITS.threadSpacingSeconds} giây`,
  "quiet-hours": `Không tin nào vào nhóm chính, nhóm riêng từ ${PINNED_LIMITS.quietStart} đến ${PINNED_LIMITS.quietEnd}`,
  "family-approved-only": "Nhóm chính, nhóm riêng chỉ nhận đúng các tin đã được duyệt, mỗi tin một lần",
};

/** A report as the `simulate` command prints it. */
export function summaryVi(title: string, r: { checks: DayCheck[]; sent: number; familySent: number; simulationOnlyVi: string[]; ok: boolean }): string {
  const lines = [`${title}, trên kênh giả, trong thư mục tạm (không dùng dữ liệu thật, không kết nối Zalo).`];
  if (r.simulationOnlyVi.length > 0) lines.push("Khác với cài đặt mặc định, chỉ trong mô phỏng:", ...r.simulationOnlyVi.map((x) => `  - ${x}`));
  for (const c of r.checks) lines.push(`  ${c.ok ? "✓" : "✗"} ${c.nameVi}${c.detailVi !== "" ? ` (${c.detailVi})` : ""}`);
  const failed = r.checks.filter((c) => !c.ok).length;
  lines.push(`Đã gửi ${r.sent} tin, trong đó ${r.familySent} tin vào nhóm chính và nhóm riêng.`);
  lines.push(r.ok ? `Kết quả: ĐẠT (${r.checks.length}/${r.checks.length} kiểm tra).` : `Kết quả: KHÔNG ĐẠT (${failed}/${r.checks.length} kiểm tra sai).`);
  return lines.join("\n");
}
