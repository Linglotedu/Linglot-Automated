import { vnDate, vnParts, type GroupInfo, type MemberInfo, type OutboxSettings } from "@linglot/core";
import { createLinglotPack, RosterNotConfigured, type RosterEntry, type RosterSource } from "@linglot/pack-linglot";
import { checkSends, simulateDays, type SendCheckId, type SimStep } from "@linglot/testkit/simulate";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";

/*
 * The Phase 0 week: the whole bot (core, the Linglot pack, the outbox limits) on a fake channel and a fake clock, from
 * Monday 21 December 2026 00:00 (Vietnam). Every group, class and person below is invented.
 */

const MONDAY = vnDate(2026, 12, 21);
const DAY_MS = 86_400_000;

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

export type WeekCheck = { day: number; nameVi: string; ok: boolean; detailVi: string };

export type WeekReport = {
  days: number;
  checks: WeekCheck[];
  /** Messages the fake channel sent, and how many of them went to main and private groups. */
  sent: number;
  familySent: number;
  /** What the simulation changed from the shipped defaults, in Vietnamese. */
  simulationOnlyVi: string[];
  ok: boolean;
};

const BODY_TRIAL = "Thông báo: tuần này lớp học bình thường, các con nhớ mang sách bài tập nhé.";
const BODY_SIX = "Thông báo: thứ Bảy 26/12 các lớp nghỉ, học bù vào chủ nhật 27/12 cùng giờ.";
const BODY_TWO = "Nhắc lịch: tối thứ Năm có buổi luyện nói thêm, phụ huynh cho các con tham gia nhé.";
const BODY_NIGHT = "Nhắc: sáng chủ nhật 27/12 các lớp học bù đúng giờ thứ Bảy, phụ huynh nhắc các con giúp trung tâm nhé.";
/**
 * The limits the week checks against. They are fixed here, not read from settings: a changed default must not quietly
 * loosen the check (the week then fails on "Giới hạn gửi").
 */
export const PINNED_LIMITS = { perMinute: 20, threadSpacingSeconds: 5, quietStart: "21:30", quietEnd: "07:00" } as const;
const SIX_CLASSES = ["B1.1", "B1.2", "B1.5", "B1.7", "B1.8", "B2.1"];
const AI_KEY = { AI_GEMINI_KEY: "khoa-gia-lap-cho-mo-phong" };

const textsTo = (tb: TestBot, thread: string, since = 0): string[] =>
  tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since).map((l) => l.message.text ?? "");
const askCode = (texts: string[]): string | undefined => texts.filter((t) => t.includes("Xem trước")).map((t) => /#A\d+/.exec(t)?.[0]).filter((c) => c !== undefined).at(-1);
const count = (tb: TestBot, sql: string, ...args: unknown[]): number => (tb.bot.services.db.prepare(sql).get(...args) as { n: number }).n;
const dayOf = (d: Date): number => Math.floor((d.getTime() - MONDAY.getTime()) / DAY_MS) + 1;
const hm = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
};

/** Steps the clock one second at a time until `done` holds (at most `maxMs`). */
async function until(tb: TestBot, done: () => boolean, maxMs: number): Promise<boolean> {
  for (let waited = 0; waited < maxMs && !done(); waited += 1000) await tb.run(1000);
  return done();
}

/** Runs the Phase 0 week (or its first `days` days) in a throwaway folder and reports every check. Never touches a real data folder or Zalo. */
export async function runPhase0Week(o: { days?: number; assetsRoot?: string } = {}): Promise<WeekReport> {
  const days = o.days ?? 7;
  const groups = fixtures();
  const family = new Set(groups.filter((g) => g.kind === "main" || g.kind === "private").map((g) => g.id));
  const checks: WeekCheck[] = [];
  const approved: { threadId: string; text: string }[] = [];
  const check = (tb: TestBot, nameVi: string, ok: boolean, detailVi = ""): void => void checks.push({ day: dayOf(tb.clock.now()), nameVi, ok, detailVi });
  const simulationOnlyVi = [
    "Tính năng sổ nhóm và phòng điều khiển chạy ở chế độ tự động (mặc định khi cài mới là chế độ nháp).",
    "Có một khoá AI giả để bot kiểm tra AI mỗi giờ.",
  ];

  const tb = await createTestBot({
    pack: createLinglotPack({ roster: new WeekRoster() }),
    start: MONDAY,
    modes: { "group-registry": "auto", "control-room": "auto" },
    machine: { controlGroupId: CONTROL, testGroupId: TEST_GROUP, admins: [] },
    settings: { "group-registry.sheets": Object.keys(ROSTERS).map((classId) => ({ classId, sheetId: `sheet-${classId}` })) },
    secrets: AI_KEY,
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

  let takeoverAt = 0;
  let nightTargets: string[] = [];
  const script: SimStep[] = [
    {
      at: "Mon 12:00",
      do: (t) => {
        const wrong = groups.filter((g) => {
          const r = t.bot.services.directory.group(g.id);
          return !r || r.kind !== g.kind || (g.classId !== undefined && r.classId !== g.classId) || r.name !== g.name;
        });
        check(t, `Đồng bộ phân loại đúng cả ${groups.length} nhóm (15 nhóm chính, 30 nhóm riêng, nhóm điều hành, nhóm thử nghiệm)`, wrong.length === 0, wrong.map((g) => g.name).join(", "));
        const dir = t.bot.services.directory;
        const bql = STAFF.filter((s) => dir.hasRole(s.id, "bql")).length;
        check(t, "Ở trong nhóm điều hành không tự cho ai quyền ban quản lý (chủ trung tâm chọn trên trang Cài đặt)", bql === 0 && !dir.hasRole(SELF, "bql"), `${bql}/${STAFF.length} người`);
        // The owner ticks the management on the admin page (Settings, People and roles); done here as the page would.
        for (const s of STAFF) dir.grantRole(s.id, "bql");
        return Promise.resolve();
      },
    },
    {
      at: "Mon 18:30",
      do: (t) => {
        const batches = t.channel.sentLog.filter((l) => l.message.threadId === CONTROL && (l.message.text ?? "").includes("Linglot cần xác nhận"));
        const unsure = groups.filter((g) => Object.values(UNSURE).some((n) => g.name.endsWith(`. ${n}`)));
        const asked = unsure.length === 3 && unsure.every((g) => batches.some((b) => (b.message.text ?? "").includes(`"${g.name}"`)));
        const at = batches[0] ? hm(batches[0].at) : "";
        check(t, "3 nhóm riêng chưa chắc được hỏi trong đúng một tin xác nhận #G lúc 18:00 (không phải trong tin buổi sáng)", batches.length === 1 && asked && at.startsWith("18:0"), `${batches.length} tin xác nhận, lúc ${at}`);
        return Promise.resolve();
      },
    },
    {
      at: "Tue 07:45",
      do: (t) => {
        const digests = textsTo(t, CONTROL, MONDAY.getTime() + DAY_MS).filter((x) => x.includes("Tin buổi sáng"));
        const n = t.bot.services.directory.unconfirmed().length;
        check(t, "Tin buổi sáng 07:30 nêu số nhóm chưa có người xác nhận", digests.length === 1 && (digests[0] ?? "").includes(`Có ${n} nhóm chưa có người xác nhận`), `${digests.length} tin, ${n} nhóm`);
        return Promise.resolve();
      },
    },
    {
      at: "Tue 09:30",
      do: async (t) => {
        const since = t.clock.now().getTime();
        const code = await startBroadcast(t, SIX_CLASSES, BODY_TRIAL);
        await t.run(10 * 60_000);
        const refused = textsTo(t, CONTROL, since).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm"));
        const toFamily = t.channel.sentLog.filter((l) => l.at.getTime() >= since && family.has(l.message.threadId)).length;
        check(t, "Với cài đặt mặc định (chỉ nhóm thử nghiệm), tin gửi 6 nhóm chính bị từ chối khi duyệt và không gửi gì", code !== undefined && refused && toFamily === 0 && count(t, "SELECT COUNT(*) AS n FROM broadcasts") === 0, `mã ${code ?? "không có"}, ${toFamily} tin tới nhóm gia đình`);
      },
    },
    {
      at: "Tue 09:50",
      do: (t) => {
        // Phase 0 keeps broadcasts in the test group; on the fake channel the simulation opens them, as the admin page would.
        t.bot.services.settings.setOverride("control-room", "broadcastTargets", "main-groups", "mô phỏng", "mô phỏng tuần Phase 0 trên kênh giả");
        simulationOnlyVi.push("control-room.broadcastTargets = main-groups từ 09:50 thứ Ba (mặc định là test-only: chỉ gửi vào nhóm thử nghiệm). Chỉ trong mô phỏng, vì kênh là kênh giả.");
        return Promise.resolve();
      },
    },
    {
      at: "Tue 10:00",
      do: async (t) => {
        const since = t.clock.now().getTime();
        const targets = SIX_CLASSES.map(mainId);
        const sixSent = () => t.channel.sentLog.filter((l) => l.at.getTime() >= since && l.message.text === BODY_SIX);
        const code = await startBroadcast(t, SIX_CLASSES, BODY_SIX);
        for (const id of targets) approved.push({ threadId: id, text: BODY_SIX });
        const third = await until(t, () => sixSent().length >= 3, 30 * 60_000);
        check(t, "Tin gửi 6 nhóm chính được duyệt và bắt đầu gửi", code !== undefined && third, `mã ${code ?? "không có"}`);
        await t.restart();
        check(t, "Khởi động lại bot ngay sau tin thứ 3", sixSent().length === 3, `${sixSent().length} tin trước khi khởi động lại`);
        await t.run(30 * 60_000);
        const sends = sixSent();
        const threads = sends.map((l) => l.message.threadId);
        const unique = new Set(threads);
        check(t, "Sau khi khởi động lại: đúng 6 tin, mỗi nhóm một tin, không nhóm nào nhận hai lần", sends.length === 6 && unique.size === 6 && targets.every((id) => unique.has(id)), `${sends.length} tin tới ${unique.size} nhóm`);
        const gapMin = t.bot.services.settings.effective<OutboxSettings>("outbox").broadcastGapMinSeconds * 1000;
        const gaps = sends.slice(1).map((l, i) => l.at.getTime() - (sends[i] as (typeof sends)[number]).at.getTime());
        const shortest = gaps.length > 0 ? Math.min(...gaps) : 0;
        check(t, `Các tin cách nhau ít nhất ${gapMin / 1000} giây (khoảng cách tối thiểu trong cài đặt)`, gaps.length === 5 && shortest >= gapMin, `ngắn nhất ${Math.round(shortest / 1000)} giây`);
      },
    },
    {
      at: "Wed 09:00",
      do: async (t) => {
        const renamed = "B2.4 NHÓM CHÍNH - HỌC KỲ 2";
        const id = mainId("B2.4");
        t.channel.groups = t.channel.groups.map((g) => (g.id === id ? { ...g, name: renamed } : g));
        t.channel.deliver({ kind: "group", threadId: id, senderId: "", groupEvent: { type: "renamed", name: renamed } });
        await t.run(60_000);
        const g = t.bot.services.directory.group(id);
        check(t, "Nhóm đổi tên: sổ nhóm ghi tên mới, vẫn là nhóm chính của lớp B2.4", g?.name === renamed && g.kind === "main" && g.classId === "B2.4" && g.active, g?.name ?? "không thấy nhóm");
      },
    },
    {
      at: "Wed 10:00",
      do: async (t) => {
        const since = t.clock.now().getTime();
        const [kept, removed] = [mainId("C1.1"), mainId("IE9")];
        const code = await startBroadcast(t, ["C1.1", "IE9"], BODY_TWO);
        approved.push({ threadId: kept, text: BODY_TWO }, { threadId: removed, text: BODY_TWO });
        const rowOf = (thread: string) =>
          t.bot.services.db.prepare("SELECT state, reason FROM outbox WHERE thread_id = ? AND idempotency_key LIKE 'broadcast:%' AND created_at >= ?").get(thread, new Date(since).toISOString()) as
            | { state: string; reason: string | null }
            | undefined;
        // The second group's item is released once the first is sent; while it waits for its gap, the bot is removed from that group.
        const waiting = await until(t, () => textsTo(t, kept, since).includes(BODY_TWO) && rowOf(removed)?.state === "queued", 10 * 60_000);
        t.channel.groups = t.channel.groups.filter((g) => g.id !== removed);
        t.channel.deliver({ kind: "group", threadId: removed, senderId: "", groupEvent: { type: "self_removed" } });
        await t.run(10 * 60_000);
        const row = rowOf(removed);
        check(t, "Bot bị xoá khỏi một nhóm khi tin tới nhóm đó đang chờ: tin bị bỏ qua, có lý do, không gửi", code !== undefined && waiting && row?.state === "skipped" && row.reason === "group inactive" && textsTo(t, removed, since).length === 0, `${row?.state ?? "không có"}: ${row?.reason ?? ""}`);
        check(t, "Nhóm còn lại vẫn nhận tin, sổ nhóm đánh dấu nhóm bị xoá là không còn hoạt động", textsTo(t, kept, since).filter((x) => x === BODY_TWO).length === 1 && t.bot.services.directory.group(removed)?.active === false);
      },
    },
    {
      at: "Thu 00:00",
      do: (t) => {
        t.ai.failWith(new Error("Nhà cung cấp AI không trả lời (503)"));
        return Promise.resolve();
      },
    },
    {
      at: "Thu 09:00",
      do: async (t) => {
        const since = t.clock.now().getTime();
        await t.say(CONTROL, BQL, "trạng thái");
        await t.flush();
        check(t, "Khi AI hỏng, lệnh 'trạng thái' vẫn được trả lời và tin buổi sáng vẫn gửi", textsTo(t, CONTROL, since).some((x) => x.includes("phiên bản")) && textsTo(t, CONTROL, since - 2 * 3_600_000).some((x) => x.includes("Tin buổi sáng")));
      },
    },
    {
      at: "Thu 23:59",
      do: (t) => {
        const thursday = MONDAY.getTime() + 3 * DAY_MS;
        const rows = t.bot.services.db.prepare("SELECT level FROM alerts WHERE key = 'ai.probe' AND at >= ? AND at < ?").all(new Date(thursday).toISOString(), new Date(thursday + DAY_MS).toISOString()) as { level: string }[];
        check(t, "AI hỏng cả ngày: đúng một cảnh báo (mức warn)", rows.length === 1 && rows[0]?.level === "warn", `${rows.length} cảnh báo`);
        const s = t.bot.status();
        check(t, "AI hỏng cả ngày: bot không dừng, không tính năng nào lỗi, không việc nào gọi AI", s.phase === "running" && s.features.failed.length === 0 && t.ai.calls.length === 0, `${s.phase}, ${t.ai.calls.length} lần gọi AI`);
        t.ai.recover();
        return Promise.resolve();
      },
    },
    { at: "Fri 10:00", do: (t) => Promise.resolve(t.channel.takeover()) },
    {
      at: "Fri 10:06",
      do: async (t) => {
        t.channel.takeover();
        takeoverAt = t.clock.now().getTime();
        await t.run(60_000);
        const s = t.channel.status();
        check(t, "Hai lần bị chiếm tài khoản Zalo trong 10 phút: kênh dừng", !s.connected && s.reason === "another session", s.reason ?? "");
      },
    },
    {
      at: "Fri 18:30",
      do: async (t) => {
        const during = t.channel.sentLog.filter((l) => l.at.getTime() > takeoverAt).length;
        // The registry's daily batch fell due at 18:00 while the channel was stopped: it must wait, not use up its retries.
        const batchKey = "registry-confirm:2026-12-25%";
        const waiting = t.bot.services.db.prepare("SELECT state, attempts FROM outbox WHERE idempotency_key LIKE ?").all(batchKey) as { state: string; attempts: number }[];
        check(t, "Tin xác nhận #G 18:00 rơi vào lúc kênh dừng: được giữ trong hàng đợi, không tốn lượt thử", waiting.length > 0 && waiting.every((r) => r.state === "queued" && r.attempts === 0), waiting.map((r) => `${r.state}/${r.attempts}`).join(", "));
        const rows = t.bot.services.db.prepare("SELECT level, repeat_count AS n FROM alerts WHERE key = 'channel.takeover'").all() as { level: string; n: number }[];
        check(t, "Cảnh báo nghiêm trọng về Zalo bị chiếm được báo đúng một lần", rows.length === 1 && rows[0]?.level === "critical" && rows[0].n === 1, `${rows.length} cảnh báo`);
        check(t, "Trong lúc kênh dừng: bot vẫn chạy và không gửi tin nào", during === 0 && t.bot.status().phase === "running", `${during} tin`);
        // Tri signs in again on the admin page: the bot starts the channel anew.
        await t.restart();
        const since = t.clock.now().getTime();
        await t.say(CONTROL, BQL, "trạng thái");
        await t.flush();
        await t.run(5 * 60_000);
        check(t, "Sau khi đăng nhập lại: kênh kết nối lại và bot trả lời lệnh", t.channel.status().connected && textsTo(t, CONTROL, since).some((x) => x.includes("phiên bản")));
        const batches = textsTo(t, CONTROL, takeoverAt).filter((x) => x.includes("Linglot cần xác nhận")).length;
        const after = t.bot.services.db.prepare("SELECT state, attempts FROM outbox WHERE idempotency_key LIKE ?").all(batchKey) as { state: string; attempts: number }[];
        check(t, "Tin xác nhận #G đang chờ được gửi đúng một lần sau khi đăng nhập lại", batches === 1 && after.length > 0 && after.every((r) => r.state === "sent" && r.attempts === 0), `${batches} tin`);
      },
    },
    {
      at: "Sat 07:45",
      do: (t) => {
        check(t, "Thứ Bảy: tin buổi sáng gửi bình thường", textsTo(t, CONTROL, MONDAY.getTime() + 5 * DAY_MS).filter((x) => x.includes("Tin buổi sáng")).length === 1);
        return Promise.resolve();
      },
    },
    {
      at: "Sat 21:25",
      do: async (t) => {
        const code = await startBroadcast(t, ["tất cả nhóm chính"], BODY_NIGHT);
        const mains = t.bot.services.directory.activeGroups().filter((g) => g.kind === "main").map((g) => g.zaloId);
        for (const id of mains) approved.push({ threadId: id, text: BODY_NIGHT });
        nightTargets = mains;
        await t.run(5 * 60_000);
        const held = textsTo(t, CONTROL, t.clock.now().getTime() - 10 * 60_000).some((x) => x.includes("sẽ bắt đầu gửi lúc 07:00"));
        const early = t.channel.sentLog.filter((l) => l.message.text === BODY_NIGHT).length;
        check(t, `Tin gửi ${mains.length} nhóm chính duyệt lúc 21:25 không kịp xong trước 21:30: được giữ tới 07:00`, code !== undefined && held && early === 0, `mã ${code ?? "không có"}, ${early} tin đã gửi`);
      },
    },
    {
      at: "Sun 07:45",
      do: (t) => {
        const night = t.channel.sentLog.filter((l) => l.message.text === BODY_NIGHT);
        const seven = MONDAY.getTime() + 6 * DAY_MS + 7 * 3_600_000;
        const threads = new Set(night.map((l) => l.message.threadId));
        check(
          t,
          "Tin giữ qua đêm được gửi từ 07:00, mỗi nhóm đúng một lần",
          nightTargets.length > 0 && night.length === nightTargets.length && threads.size === night.length && nightTargets.every((id) => threads.has(id)) && night.every((l) => l.at.getTime() >= seven),
          `${night.length}/${nightTargets.length} tin, tin đầu lúc ${night[0] ? hm(night[0].at) : "-"}`,
        );
        check(t, "Chủ nhật: tin buổi sáng gửi bình thường", textsTo(t, CONTROL, MONDAY.getTime() + 6 * DAY_MS).filter((x) => x.includes("Tin buổi sáng")).length === 1);
        return Promise.resolve();
      },
    },
  ];

  try {
    try {
      await simulateDays(tb, days, script);
    } catch (err) {
      check(tb, "Mô phỏng chạy hết, không lỗi", false, err instanceof Error ? err.message : String(err));
    }
    const s = tb.bot.services.settings.effective<OutboxSettings>("outbox");
    const L = PINNED_LIMITS;
    const same = s.globalPerMinute === L.perMinute && s.threadSpacingSeconds === L.threadSpacingSeconds && s.quietStart === L.quietStart && s.quietEnd === L.quietEnd;
    checks.push({
      day: 0,
      nameVi: `Giới hạn gửi trong cài đặt đúng như đã chốt (${L.perMinute} tin/phút, cách ${L.threadSpacingSeconds} giây, yên lặng ${L.quietStart}–${L.quietEnd})`,
      ok: same,
      detailVi: same ? "" : `cài đặt: ${s.globalPerMinute} tin/phút, ${s.threadSpacingSeconds} giây, ${s.quietStart}–${s.quietEnd}`,
    });
    const results = checkSends(tb.channel.sentLog, { perMinute: L.perMinute, threadSpacingMs: L.threadSpacingSeconds * 1000, quietStart: L.quietStart, quietEnd: L.quietEnd }, { threads: family, approved });
    const NAMES: Record<SendCheckId, string> = {
      "per-minute": `Không quá ${L.perMinute} tin trong một phút`,
      "thread-spacing": `Hai tin vào cùng một cuộc trò chuyện cách nhau ít nhất ${L.threadSpacingSeconds} giây`,
      "quiet-hours": `Không tin nào vào nhóm chính, nhóm riêng từ ${L.quietStart} đến ${L.quietEnd}`,
      "family-approved-only": "Nhóm chính, nhóm riêng chỉ nhận đúng các tin đã được duyệt, mỗi tin một lần",
    };
    for (const r of results) {
      const worst = r.id === "per-minute" ? `nhiều nhất ${r.worst ?? 0} tin/phút` : r.id === "thread-spacing" && r.worst !== undefined ? `gần nhất ${Math.round(r.worst / 1000)} giây` : "";
      const bad = r.offending.slice(0, 3).map((l) => `${dayOf(l.at)}/${hm(l.at)} ${l.message.threadId}`).join(", ");
      checks.push({ day: 0, nameVi: NAMES[r.id], ok: r.ok, detailVi: [worst, bad].filter((x) => x !== "").join("; ") });
    }
    const status = tb.bot.status();
    checks.push({ day: 0, nameVi: "Lúc kết thúc: bot vẫn chạy, mọi tính năng đều nạp được", ok: status.phase === "running" && status.features.failed.length === 0, detailVi: status.phase });
    const familySent = tb.channel.sentLog.filter((l) => family.has(l.message.threadId)).length;
    return { days, checks, sent: tb.channel.sentLog.length, familySent, simulationOnlyVi, ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}

const WEEKDAY_VI = ["thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];

/** The report as the `simulate` command prints it. */
export function summaryVi(r: WeekReport): string {
  const lines = [`Mô phỏng tuần Phase 0: ${r.days} ngày trên kênh giả, trong thư mục tạm (không dùng dữ liệu thật, không kết nối Zalo).`];
  lines.push("Khác với cài đặt mặc định, chỉ trong mô phỏng:");
  for (const x of r.simulationOnlyVi) lines.push(`  - ${x}`);
  const byDay = new Map<number, WeekCheck[]>();
  for (const c of r.checks) byDay.set(c.day, [...(byDay.get(c.day) ?? []), c]);
  const line = (c: WeekCheck): string => `  ${c.ok ? "✓" : "✗"} ${c.nameVi}${c.detailVi !== "" ? ` (${c.detailVi})` : ""}`;
  for (const [day, list] of [...byDay].filter(([d]) => d > 0).sort((a, b) => a[0] - b[0])) {
    const date = new Date(MONDAY.getTime() + (day - 1) * DAY_MS);
    const p = vnParts(date);
    lines.push(`Ngày ${day} (${WEEKDAY_VI[day - 1] ?? ""} ${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}):`);
    for (const c of list) lines.push(line(c));
  }
  lines.push("Suốt thời gian mô phỏng:");
  for (const c of byDay.get(0) ?? []) lines.push(line(c));
  const failed = r.checks.filter((c) => !c.ok).length;
  lines.push(`Đã gửi ${r.sent} tin, trong đó ${r.familySent} tin vào nhóm chính và nhóm riêng.`);
  lines.push(r.ok ? `Kết quả: ĐẠT (${r.checks.length}/${r.checks.length} kiểm tra).` : `Kết quả: KHÔNG ĐẠT (${failed}/${r.checks.length} kiểm tra sai).`);
  return lines.join("\n");
}
