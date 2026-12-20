import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../../src/index.js";
import { meetingsMigrations } from "./migrations.js";
import { MEETINGS_DEFAULTS } from "./settings.js";

const FEATURE = "meetings";
const CONTROL = "control";
const STAFF = "g-gv";
const BQL = "bql-co-ha";
const LAN = "gv-lan";
const MINH = "gv-minh";
const HANH = "gv-hanh";
const PARENT = "ph-nguyen-an";

const RULE_ABSENT = "Điều 22: Vắng họp";
const RULE_LATE = "Điều 22: Đến họp muộn";
const RULE_NO_EXCUSE = "Điều 22: Vắng họp chuyên môn 21h30 thứ Ba không có lý do chính đáng";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Options = { mode?: Mode; noStaffGroup?: boolean };

/** Monday 21/12/2026, 10:00. The meeting day is Tuesday 22/12 at 21:30. */
async function start(o: Options = {}): Promise<TestBot> {
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 21, 10, 0),
    enabled: [FEATURE],
    modes: { [FEATURE]: o.mode ?? "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  t.bot.services.directory.grantRole(BQL, "bql");
  if (!o.noStaffGroup) {
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: STAFF, name: "GV LINGLOT ONLINE", memberCount: 4 });
    d.classifyGroup(STAFF, { kind: "staff", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.channel.members.set(STAFF, [
      { id: LAN, displayName: "Cô Lan", isSelf: false },
      { id: MINH, displayName: "Thầy Minh", isSelf: false },
      { id: HANH, displayName: "Cô Hạnh", isSelf: false },
    ]);
  }
  return t;
}

const db = (t: TestBot): TestBot["bot"]["services"]["db"] => t.bot.services.db;
const posts = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
const control = (t: TestBot, text: string, from = BQL) => t.say(CONTROL, from, text);
const meetingRows = (t: TestBot): { id: string; state: string }[] => db(t).prepare("SELECT id, state FROM f_meetings_meetings ORDER BY id").all() as { id: string; state: string }[];
const step = (t: TestBot, key: string): string | undefined => (db(t).prepare('SELECT state FROM f_meetings_steps WHERE "key" = ?').get(key) as { state: string } | undefined)?.state;
const lapses = (t: TestBot): { person_id: string; rule: string; subject_key: string; shadow: number; evidence: string }[] =>
  db(t).prepare("SELECT person_id, rule, subject_key, shadow, evidence FROM p_linglot_lapses ORDER BY person_id, rule").all() as { person_id: string; rule: string; subject_key: string; shadow: number; evidence: string }[];
const openCodes = (t: TestBot): string[] => (db(t).prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' ORDER BY created_at, rowid").all() as { code: string }[]).map((r) => r.code);

/** Moves the clock to a Vietnam time of December 2026, sending what falls due. */
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}

/** BQL calls the Tuesday meeting on Monday morning and approves the preview. */
async function callAndApprove(t: TestBot): Promise<void> {
  await control(t, "triệu tập họp thứ 3");
  await t.flush();
  const code = openCodes(t)[0];
  if (code === undefined) throw new Error("no approval was asked");
  await control(t, `${code} ok`);
  await t.flush();
}

describe("meetings: calling the Tuesday meeting", () => {
  it("(auto) 'triệu tập họp thứ 3' on Monday shows the notice as a preview; 'ok' posts one notice in the staff group, then the two reminders once each", async () => {
    const t = await start();
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    const preview = posts(t, CONTROL).find((x) => x.includes("#A1"));
    expect(preview).toBeDefined();
    expect(preview).toContain("22/12");
    expect(preview).toContain("21:30");
    expect(posts(t, STAFF)).toEqual([]);

    await control(t, "#A1 ok");
    await t.flush();
    expect(posts(t, STAFF)).toHaveLength(1);
    expect(posts(t, STAFF)[0]).toContain("22/12");
    expect(posts(t, STAFF)[0]).toContain("21:30");
    expect(posts(t, STAFF)[0]).toContain("Meeting"); // the English half follows the Vietnamese
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "called" }]);

    // Saying "ok" again, or calling again, posts nothing more.
    await control(t, "#A1 ok");
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    expect(posts(t, STAFF)).toHaveLength(1);
    expect(openCodes(t)).toEqual([]);

    await until(t, 22, 20, 29);
    expect(posts(t, STAFF)).toHaveLength(1);
    await until(t, 22, 20, 31);
    expect(posts(t, STAFF)).toHaveLength(2);
    expect(posts(t, STAFF)[1]).toContain("21:30");
    await until(t, 22, 21, 19);
    expect(posts(t, STAFF)).toHaveLength(2);
    await until(t, 22, 21, 21);
    expect(posts(t, STAFF)).toHaveLength(3);
    await until(t, 22, 23, 0);
    expect(posts(t, STAFF)).toHaveLength(3);
    expect(step(t, "reminder-1:2026-12-22")).toBe("done");
    expect(step(t, "reminder-2:2026-12-22")).toBe("done");
  }, 240_000);

  it("reads the English command and refuses another weekday with the setting to change", async () => {
    const t = await start();
    await control(t, "call the Tuesday meeting");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("#A1") && x.includes("22/12"))).toBe(true);
    await control(t, "#A1 no");
    await control(t, "triệu tập họp thứ 4");
    await t.flush();
    const refusal = posts(t, CONTROL).find((x) => x.includes("thứ 3") && x.includes("meetings.weekday"));
    expect(refusal).toBeDefined();
    expect(openCodes(t)).toEqual([]);
  }, 240_000);

  it("called after the meeting time on the meeting day, the notice is for next Tuesday", async () => {
    const t = await start();
    await until(t, 22, 22, 0);
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("#A1") && x.includes("29/12"))).toBe(true);
  }, 240_000);

  it("a person who is not BQL gets a polite answer and nothing is posted or asked", async () => {
    const t = await start();
    t.bot.services.directory.grantRole(LAN, "staff");
    await dm(t, LAN, "triệu tập họp thứ 3");
    await t.flush();
    expect(posts(t, LAN).some((x) => x.includes("quản lý") && x.includes("management"))).toBe(true);
    expect(posts(t, STAFF)).toEqual([]);
    expect(openCodes(t)).toEqual([]);
    expect(meetingRows(t)).toEqual([]);
  }, 240_000);

  it("without a staff group nothing is posted and the answer says where to set it", async () => {
    const t = await start({ noStaffGroup: true });
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    const refusal = posts(t, CONTROL).find((x) => x.includes("nhóm giáo viên"));
    expect(refusal).toBeDefined();
    expect(refusal).toContain("Bảng điều khiển");
    expect(refusal).toContain("staff group");
    expect(openCodes(t)).toEqual([]);
    expect(meetingRows(t)).toEqual([]);
  }, 240_000);
});

describe("meetings: shadow and confirm", () => {
  it("(shadow) the notice and the reminders are drafts; nothing reaches the staff group", async () => {
    const t = await start({ mode: "shadow" });
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    expect(draftsTo(t, STAFF)).toHaveLength(1);
    expect(draftsTo(t, STAFF)[0]).toContain("22/12");
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "draft" }]);
    await until(t, 22, 21, 30);
    expect(draftsTo(t, STAFF)).toHaveLength(3);
    expect(posts(t, STAFF)).toEqual([]);
    // Excuses in shadow: the list goes to the control group as a draft.
    expect(draftsTo(t, CONTROL).some((x) => x.includes("Không ai xin phép"))).toBe(true);
    expect(posts(t, CONTROL).filter((x) => x.includes("tối nay"))).toEqual([]);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("(shadow) attendance shows the preview and records nothing", async () => {
    const t = await start({ mode: "shadow" });
    await control(t, "triệu tập họp thứ 3");
    await until(t, 22, 22, 0);
    await control(t, "họp: vắng Lan");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("Lan") && x.includes("Chế độ thử"))).toBe(true);
    expect(lapses(t)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM f_meetings_attendance").get()).toEqual({ n: 0 });
  }, 240_000);

  it("a meeting called in shadow is not reminded for real once the feature is switched on", async () => {
    const t = await start({ mode: "shadow" });
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await until(t, 22, 21, 30);
    expect(posts(t, STAFF)).toEqual([]);
  }, 240_000);

  it("(confirm) calling is asked once; each reminder is then asked in the control group before it is posted", async () => {
    const t = await start({ mode: "confirm" });
    await control(t, "triệu tập họp thứ 3");
    await t.flush();
    expect(openCodes(t)).toHaveLength(1);
    await control(t, `${openCodes(t)[0]} ok`);
    await t.flush();
    expect(posts(t, STAFF)).toHaveLength(1);
    await until(t, 22, 20, 35);
    expect(posts(t, STAFF)).toHaveLength(1);
    expect(openCodes(t)).toHaveLength(1);
    await control(t, `${openCodes(t)[0]} ok`);
    await t.flush();
    expect(posts(t, STAFF)).toHaveLength(2);
  }, 240_000);
});

describe("meetings: cancelling", () => {
  it("'hủy họp' stops the reminders and the excuses list; the answer says the staff were not told", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 12, 0);
    await control(t, "hủy họp");
    await t.flush();
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "cancelled" }]);
    expect(posts(t, CONTROL).some((x) => x.includes("22/12") && x.includes("chưa báo") && x.includes("not told"))).toBe(true);
    await until(t, 22, 22, 0);
    expect(posts(t, STAFF)).toHaveLength(1);
    expect(posts(t, CONTROL).filter((x) => x.includes("tối nay"))).toEqual([]);
    // Cancelling again changes nothing.
    await control(t, "cancel the meeting");
    await t.flush();
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "cancelled" }]);
  }, 240_000);

  it("with no meeting called, 'hủy họp' says so", async () => {
    const t = await start();
    await control(t, "hủy họp");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("chưa có buổi họp") && x.includes("No meeting"))).toBe(true);
  }, 240_000);
});

describe("meetings: excuses", () => {
  it("two excuse DMs are each acknowledged once and the 21:25 list names both; other messages are not excuses", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 18, 0);
    await dm(t, LAN, "Em xin phép vắng họp tối nay vì con ốm");
    await dm(t, MINH, "Xin phep muon hop 15 phut nhe");
    await dm(t, HANH, "Chào bot, hôm nay lớp B2.2 học bài 5");
    await dm(t, PARENT, "xin phép cho con nghỉ học");
    await t.flush();
    expect(posts(t, LAN)).toHaveLength(1);
    expect(posts(t, MINH)).toHaveLength(1);
    expect(posts(t, HANH)).toEqual([]);
    expect(posts(t, PARENT)).toEqual([]);
    expect(posts(t, LAN)[0]).toContain("Đã ghi");

    // A second word from the same person is not acknowledged again.
    await dm(t, LAN, "xin phép vắng họp nhé, cảm ơn");
    await t.flush();
    expect(posts(t, LAN)).toHaveLength(1);

    await until(t, 22, 21, 24);
    expect(posts(t, CONTROL).filter((x) => x.includes("Cô Lan"))).toEqual([]);
    await until(t, 22, 21, 26);
    const lists = posts(t, CONTROL).filter((x) => x.includes("Cô Lan") && x.includes("Thầy Minh"));
    expect(lists).toHaveLength(1);
    expect(lists[0]).toContain("con ốm");
    expect(lists[0]).not.toContain("Cô Hạnh");
    await t.restart();
    await until(t, 22, 22, 0);
    expect(posts(t, CONTROL).filter((x) => x.includes("Cô Lan") && x.includes("Thầy Minh"))).toHaveLength(1);
  }, 240_000);

  it("nobody excused: the list says so; an excuse after 21:30 or on another day is not counted", async () => {
    const t = await start();
    await callAndApprove(t);
    await dm(t, LAN, "xin phép vắng họp"); // Monday: not the meeting day
    await until(t, 22, 21, 26);
    expect(posts(t, CONTROL).some((x) => x.includes("Không ai xin phép") && x.includes("No one"))).toBe(true);
    expect(posts(t, LAN)).toEqual([]);
    await until(t, 22, 21, 40);
    await dm(t, MINH, "xin phép vắng họp");
    await t.flush();
    expect(posts(t, MINH)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM f_meetings_excuses").get()).toEqual({ n: 0 });
  }, 240_000);

  it("reads English excuses", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 19, 0);
    await dm(t, HANH, "Sorry, I will be late tonight");
    await t.flush();
    expect(posts(t, HANH)).toHaveLength(1);
    expect(db(t).prepare("SELECT kind FROM f_meetings_excuses").all()).toEqual([{ kind: "late" }]);
  }, 240_000);
});

describe("meetings: attendance and facts", () => {
  it("'họp: vắng Lan; muộn Minh' is shown for approval; an excused absence is 'Vắng họp', a late one 'Đến họp muộn'; no amount is written", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 18, 0);
    await dm(t, LAN, "xin phép vắng họp");
    await until(t, 22, 22, 0);
    await control(t, "họp: vắng Lan; muộn Minh");
    await t.flush();
    const preview = posts(t, CONTROL).find((x) => x.includes("#A") && x.includes("Cô Lan") && x.includes("Thầy Minh"));
    expect(preview).toBeDefined();
    expect(lapses(t)).toEqual([]);
    await control(t, `${openCodes(t)[0]} ok`);
    await t.flush();
    const facts = lapses(t);
    expect(facts.map((f) => [f.person_id, f.rule, f.subject_key, f.shadow])).toEqual([
      [LAN, RULE_ABSENT, "2026-12-22", 0],
      [MINH, RULE_LATE, "2026-12-22", 0],
    ]);
    for (const f of facts) expect(`${f.rule} ${f.evidence}`).not.toMatch(/\d{2,3}[.,]?000|đ\b/u);
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "held" }]);
    expect(posts(t, CONTROL).some((x) => x.startsWith("Đã ghi") || x.includes("Đã ghi điểm danh"))).toBe(true);
  }, 240_000);

  it("an absence without an excuse is the 'không có lý do chính đáng' row of Điều 22", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 22, 0);
    await control(t, "meeting: absent Hanh, Lan; late Minh");
    await t.flush();
    await control(t, `${openCodes(t)[0]} ok`);
    await t.flush();
    expect(lapses(t).map((f) => [f.person_id, f.rule])).toEqual([
      [HANH, RULE_NO_EXCUSE],
      [LAN, RULE_NO_EXCUSE],
      [MINH, RULE_LATE],
    ]);
  }, 240_000);

  it("everyone present is recorded as held with no facts, and the same words again change nothing", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 22, 0);
    await control(t, "họp: đủ");
    await t.flush();
    await control(t, `${openCodes(t)[0]} ok`);
    await t.flush();
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "held" }]);
    expect(lapses(t)).toEqual([]);
    await control(t, "họp: vắng Lan");
    await t.flush();
    expect(openCodes(t)).toEqual([]);
    expect(posts(t, CONTROL).some((x) => x.includes("đã được ghi") && x.includes("already"))).toBe(true);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("an unknown or doubtful name, a person both absent and late, or words without 'vắng'/'muộn' ask for a fix and open no approval", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 22, 0);
    await control(t, "họp: vắng Zed Quang");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("Zed Quang") && x.includes("not find"))).toBe(true);
    await control(t, "họp: vắng Lan; muộn Lan");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("Cô Lan") && x.includes("vừa vắng vừa muộn"))).toBe(true);
    await control(t, "họp: Lan và Minh");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("họp: vắng") && x.includes("meeting: absent"))).toBe(true);
    expect(openCodes(t)).toEqual([]);
    expect(meetingRows(t)).toEqual([{ id: "2026-12-22", state: "called" }]);
  }, 240_000);

  it("before the meeting starts, or with no meeting called, attendance is refused", async () => {
    const t = await start();
    await control(t, "họp: vắng Lan");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("chưa có buổi họp") && x.includes("No meeting"))).toBe(true);
    await callAndApprove(t);
    await until(t, 22, 20, 0);
    await control(t, "họp: vắng Lan");
    await t.flush();
    expect(posts(t, CONTROL).some((x) => x.includes("chưa bắt đầu") && x.includes("not started"))).toBe(true);
    expect(openCodes(t)).toEqual([]);
  }, 240_000);
});

describe("meetings: a restart on a step boundary", () => {
  it("down at 21:15 and up at 21:23: the 21:20 reminder goes out once at 21:23 and not again; the 21:25 list goes out once", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 21, 15);
    expect(posts(t, STAFF)).toHaveLength(2);
    await t.restart();
    await until(t, 22, 21, 23);
    expect(posts(t, STAFF)).toHaveLength(3);
    await t.restart();
    await until(t, 22, 21, 40);
    expect(posts(t, STAFF)).toHaveLength(3);
    expect(posts(t, CONTROL).filter((x) => x.includes("Không ai xin phép"))).toHaveLength(1);
  }, 240_000);

  it("a step whose window closed while the bot was down is skipped, never posted late", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 20, 0);
    await t.bot.stop(); // the power cut
    await t.clock.set(vnDate(2026, 12, 22, 21, 40));
    await t.restart();
    await t.flush();
    expect(posts(t, STAFF)).toHaveLength(1);
    expect(step(t, "reminder-1:2026-12-22")).toBe("skipped");
    expect(step(t, "reminder-2:2026-12-22")).toBe("skipped");
    expect(step(t, "excuses:2026-12-22")).toBe("skipped");
  }, 240_000);

  it("a reminder held by 'dừng gửi' until after the meeting started is dropped, never posted late", async () => {
    const t = await start();
    await callAndApprove(t);
    await until(t, 22, 21, 10);
    t.bot.services.settings.setOverride("outbox", "paused", true, "test", "test");
    await until(t, 22, 21, 35);
    t.bot.services.settings.setOverride("outbox", "paused", false, "test", "test");
    await until(t, 22, 22, 0);
    expect(posts(t, STAFF).filter((x) => x.startsWith("Nhắc: còn khoảng"))).toHaveLength(1); // the 20:30 one only
    expect(step(t, "reminder-2:2026-12-22")).toBe("skipped");
  }, 240_000);
});

describe("meetings: shape", () => {
  it("has its defaults in defaults.yaml", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(MEETINGS_DEFAULTS);
    expect(MEETINGS_DEFAULTS).toEqual({ weekday: 2, at: "21:30", reminders: ["20:30", "21:20"], excusesAt: "21:25" });
  });

  it("has additive migrations on its own tables", () => {
    for (const m of meetingsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
