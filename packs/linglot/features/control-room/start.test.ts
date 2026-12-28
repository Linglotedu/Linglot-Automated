import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { calls, createTestBot, hears, resultsOf, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../../src/index.js";

/** The one start switch: asked back once with what will start and where, for every class or the named ones; the pause; dropping a request. */

const CONTROL = "control";
const BOSS = "bql-ha";
const TEACHER = "gv-lan";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 21, 10, 0), heartbeatMs: 3_600_000 });
  const { directory: d } = tb.bot.services;
  d.grantRole(BOSS, "bql");
  d.grantRole(TEACHER, "gv", { classId: "B1.9" });
  const at = tb.clock.now();
  for (const [id, kind, classId] of [["m19", "main", "B1.9"], ["t19", "teachers", "B1.9"], ["p19", "private", "B1.9"], ["m22", "main", "B2.2"], ["p22", "private", "B2.2"]] as const) {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 3 });
    d.classifyGroup(id, { kind, classId, confidence: 1, evidence: { source: "person", detail: "test", at } });
  }
  return tb;
}
const say = async (t: TestBot, text: string, who = BOSS): Promise<string> => {
  await t.say(CONTROL, who, text);
  await t.flush();
  return t.channel.sent.filter((m) => m.threadId === CONTROL).at(-1)?.text ?? "";
};
const modes = (t: TestBot): Map<string, string> => new Map(t.bot.services.modes.list().map((m) => [m.feature, m.mode]));
let n = 0;
/** What becomes of a message a feature sends by itself. */
const send = (t: TestBot, threadId: string, feature = "nudges"): string | undefined => {
  const r = t.bot.services.outbox.enqueue({ threadId, threadKind: "group", text: "nhắc" }, { priority: 3, idempotencyKey: `s${++n}`, feature, correlationId: "t", cleared: "lesson-reminder" });
  return t.bot.services.outbox.get(r.id)?.state;
};

describe("“Vinh bắt đầu đi”", () => {
  it("is asked back once, naming the work and the groups; one yes starts everything but the monthly report", async () => {
    const t = await start();
    t.bot.services.modes.set("nudges", "off", { kind: "admin-page" }, "test");
    t.ai.reply(hears(/bat dau di/), calls("vinh.start"));
    const asked = await say(t, "Vinh bắt đầu đi");
    for (const x of ["cho tất cả các lớp", "nhắc lịch học, link Zoom và báo cáo", "chuyển lời gia đình cho thầy cô", "2 nhóm chính, 1 nhóm giáo viên và 2 nhóm riêng", "Đang tắt nên em để yên: Nhắc học viên nộp bài"]) expect(asked).toContain(x);
    expect(asked).not.toContain("Báo cáo tháng");
    expect(modes(t).get("reminders")).toBe("shadow");
    expect(await say(t, "ừ em")).toContain("bắt đầu rồi");
    const now = modes(t);
    expect(now.get("nudges")).toBe("off"); // a person switched it off: the start leaves it
    expect([...now].filter(([, m]) => m === "shadow").map(([f]) => f)).toEqual(["zoom-attendance", "monthly-report"]); // the relay has a switch of its own
    expect(now.get("hand-marked")).toBe("auto");
    expect(t.bot.services.settings.effective<{ lapse: boolean }>("hand-marked").lapse).toBe(false);
  });

  it("starts on the yes of a colleague who may decide it too, tagged, right after or as a heart; nobody is asked twice", async () => {
    const t = await start();
    const { directory: d } = t.bot.services;
    d.grantRole("bql-tri", "bql");
    const ask = async (): Promise<string> => {
      await t.bot.services.commands.run({ action: "vinh.pause", args: {}, requester: { kind: "admin-page" }, reason: "test" });
      t.ai.reply(hears(/bat dau di/), calls("vinh.start", { classes: ["B2.2"] }));
      return say(t, "Vinh bắt đầu đi, lớp B2.2 nhé");
    };
    expect(await ask()).toContain("chưa ở nhóm giáo viên nào của lớp");
    await t.say(CONTROL, "bql-tri", "@Linglot được nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(t.channel.sent.at(-1)?.text).toContain("bắt đầu rồi");
    expect(modes(t).get("nudges")).toBe("auto");

    await t.run(11 * 60_000);
    await ask();
    expect(await say(t, "được nhé", "bql-tri")).toContain("bắt đầu rồi");
    expect(modes(t).get("nudges")).toBe("auto");

    // A teacher may not decide it: theirs is no yes.
    await t.run(11 * 60_000);
    await ask();
    await t.say(CONTROL, TEACHER, "ok em");
    await t.flush();
    expect(modes(t).get("nudges")).toBe("shadow");
  });

  it("takes a heart as the yes to the very question it is put on, not to another one of his nor to a notice", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("bql-tri", "bql");
    t.ai.reply(hears(/bat dau lop b1\.9/), calls("vinh.start", { classes: ["B1.9"] }));
    t.ai.reply(hears(/bat dau lop b2\.2/), calls("vinh.start", { classes: ["B2.2"] }));
    const last = (): string => (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND state = 'sent' ORDER BY seq DESC LIMIT 1").get(CONTROL) as { id: string }).id;
    const heart = async (senderId: string, targetMsgId: string): Promise<void> => {
      t.channel.deliver({ threadId: CONTROL, senderId, kind: "reaction", reaction: { emoji: "❤", targetMsgId } });
      await t.run(60_000);
    };
    const started = (): string[] => t.bot.services.settings.effective<{ classes: string[] }>("outbox").classes;

    await say(t, "Vinh bắt đầu lớp B1.9 nhé");
    await say(t, "Vinh bắt đầu lớp B2.2 nhé", "bql-tri");
    const second = last();
    t.bot.services.outbox.enqueue({ threadId: CONTROL, threadKind: "group", text: "Tin buổi sáng" }, { priority: 3, idempotencyKey: "notice", feature: "control-room", correlationId: "n", cleared: "lesson-reminder" });
    await t.flush();
    expect(t.channel.sent.at(-1)?.text).toBe("Tin buổi sáng");
    await heart(BOSS, last());
    expect(modes(t).get("nudges")).toBe("shadow");
    await heart(BOSS, second);
    expect(modes(t).get("nudges")).toBe("auto");
    expect(started()).toEqual(["B2.2"]);
  });

  it("says so when it recognises no group of the class", async () => {
    const t = await start();
    t.ai.reply(hears(/bat dau voi lop b1\.4/), calls("vinh.start", { classes: ["B1.4"] }));
    expect(await say(t, "Vinh bắt đầu với lớp B1.4 trước")).toContain("chưa nhận ra nhóm Zalo nào");
    const done = await say(t, "ừ");
    expect(done).toContain("bắt đầu rồi");
    expect(done).not.toContain("0 nhóm");
  });

  it("for one class first: the other classes' groups still get drafts, and another class can be added", async () => {
    const t = await start();
    t.ai.reply(hears(/bat dau voi lop b1\.9/), calls("vinh.start", { classes: ["B1.9"] })).reply(hears(/bat dau voi lop b2\.2/), calls("vinh.start", { classes: ["B2.2"] }));
    expect(send(t, "p19")).toBe("draft");
    expect(await say(t, "Vinh bắt đầu với lớp B1.9 trước")).toContain("riêng lớp B1.9");
    await say(t, "đúng rồi");
    expect([send(t, "p19"), send(t, "p22"), send(t, "m22")]).toEqual(["queued", "draft", "draft"]);
    // Held back since: a class that joins does not switch it on, and the question does not name it.
    t.bot.services.modes.set("friday-progress", "shadow", { kind: "admin-page" }, "test");
    t.bot.services.modes.set("weekly-stats", "shadow", { kind: "admin-page" }, "test");
    const asked = await say(t, "Vinh bắt đầu với lớp B2.2");
    expect(asked).toContain("riêng lớp B1.9, B2.2");
    expect(asked).not.toContain("bảng thống kê thứ 6 và thứ 2;");
    expect(asked).toMatch(/vẫn để nháp: [^.]*thống kê/iu);
    await say(t, "ừ");
    expect([send(t, "p19"), send(t, "p22")]).toEqual(["queued", "queued"]);
    expect([modes(t).get("friday-progress"), modes(t).get("weekly-stats"), modes(t).get("nudges")]).toEqual(["shadow", "shadow", "auto"]);
  });

  it("a yes with a question in it: he starts, says what he lacks in that class, and answers the question as well", async () => {
    const t = await start();
    t.ai.reply(hears(/vao lam viec o lop b2\.2/), calls("vinh.start", { classes: ["B2.2"] }));
    expect(await say(t, "Vinh vào làm việc ở lớp B2.2 nhé")).toContain("chưa có link file Google Sheets của lớp");
    t.ai.agrees = (x) => (/^ASKED:\n.*bắt đầu làm thật.*MESSAGE:\nBắt đầu luôn/su.test(x) ? "em vào được file lớp B2.2 chưa?" : undefined);
    t.ai.reply((i) => `${i.system ?? ""}${i.text ?? ""}`.includes("em phải trả lời hay làm nốt: «em vào được file lớp B2.2 chưa?»"), { reply: "Dạ em chưa có link file lớp B2.2 ạ." });
    const before = t.channel.sent.length;
    await say(t, "Bắt đầu luôn, em vào được file lớp B2.2 chưa?");
    const [started, answer, ...more] = t.channel.sent.slice(before).filter((m) => m.threadId === CONTROL).map((m) => m.text);
    expect(started).toMatch(/bắt đầu rồi.*Lớp B2\.2 em còn chưa biết: danh sách học viên.*gửi link vào đây/u);
    expect([answer, more]).toEqual(["Dạ em chưa có link file lớp B2.2 ạ.", []]);
    expect(modes(t).get("nudges")).toBe("auto");
  });

  /** A question about a class that waits in the control room for somebody of the management, whatever is talked about there later. */
  const waitsSince = async (t: TestBot): Promise<() => string> => {
    await t.bot.services.commands.run({ action: "class.request", args: { op: "zoom", classId: "B1.9", text: "B1.9 link phòng học https://zoom.us/j/123456" }, requester: { kind: "person", zaloId: TEACHER, threadId: TEACHER }, reason: "conversation, message m-1" });
    await t.flush();
    await t.run(60_000);
    return () => (t.bot.services.db.prepare("SELECT state FROM asks WHERE code = '#A1'").get() as { state: string }).state;
  };

  it("a bare yes, also a mistyped one, is for what he asked last: an older question in the room stays open, and gets the next yes once that talk is over", async () => {
    const t = await start();
    const older = await waitsSince(t);
    expect(older()).toBe("open");
    t.ai.reply(hears(/lam viec o lop b2\.2/), calls("vinh.start", { classes: ["B2.2"] }));
    expect(await say(t, "Vinh làm việc ở lớp B2.2 nhé")).toContain("đồng ý thì em bắt đầu ạ?");
    expect(await say(t, "đòng ý")).toContain("bắt đầu rồi");
    expect(older()).toBe("open");
    await t.run(11 * 60_000);
    await say(t, "đồng ý");
    await t.bot.services.asks.idle();
    expect(older()).toBe("approved");
  });

  it("a question of his waits while they have him do something else first; the yes after that starts it, and nobody is asked twice", async () => {
    const t = await start();
    const older = await waitsSince(t);
    t.ai.reply(hears(/lam viec o lop/), calls("vinh.start", { classes: ["B1.9", "B2.2"] }))
      .reply(hears(/nhac co goi/), calls("notebook.remind", { text: "gọi cô Lan", at: "mai 8h sáng" }, "Vâng, 8h sáng mai em nhắc cô nhé. Còn hai lớp kia cô duyệt giúp em ạ!"))
      .reply(hears(/co, lam luon nhe o 2 lop do/), () => ({ agreed: true }))
      // The very same start asked for once more, the classes in another order, is that yes too.
      .reply(hears(/bat dau 2 lop ay di/), calls("vinh.start", { classes: ["B2.2", "B1.9"] }));
    for (const yes of ["Có, làm luôn nhé ở 2 lớp đó", "bắt đầu 2 lớp ấy đi em"]) {
      await t.bot.services.commands.run({ action: "vinh.pause", args: {}, requester: { kind: "admin-page" }, reason: "test" });
      await say(t, "Vinh làm việc ở lớp B1.9 và B2.2 nhé");
      expect(await say(t, "mai 8h sáng nhắc cô gọi cô Lan nhé")).toContain("8h sáng mai em nhắc cô");
      // A heart on that answer is for that answer.
      const thought = t.ai.calls.length;
      const { id: targetMsgId } = t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND state = 'sent' ORDER BY seq DESC LIMIT 1").get(CONTROL) as { id: string };
      t.channel.deliver({ threadId: CONTROL, senderId: BOSS, kind: "reaction", reaction: { emoji: "❤", targetMsgId } });
      await t.run(60_000);
      expect(t.ai.calls.length, yes).toBe(thought);
      expect(modes(t).get("nudges"), yes).toBe("shadow");
      expect(await say(t, yes)).toContain("bắt đầu rồi");
      expect(modes(t).get("nudges"), yes).toBe("auto");
    }
    expect(older()).toBe("open");
  });

  it("asks for no yes to a class he cannot work in: that is said at once, and nothing starts", async () => {
    const t = await start();
    const seen: string[] = [];
    t.ai.reply(hears(/vinh lam lop kem/), (i: AiInput) => {
      const before = resultsOf(i).find((r) => r.action === "vinh.start");
      if (before === undefined) return { tools: [{ action: "vinh.start", args: { classes: ["B1.9", "IELTS MINH ANH 1-1"] } }] };
      seen.push(before.text);
      return { reply: "Lớp kèm 1-1 em chưa làm được ạ." };
    });
    expect(await say(t, "Vinh làm lớp kèm của Minh Anh nhé")).toBe("Lớp kèm 1-1 em chưa làm được ạ.");
    expect(seen[0]).toContain("lớp “IELTS MINH ANH 1-1” chưa làm được");
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks").get()).toEqual({ n: 0 });
    expect(modes(t).get("reminders")).toBe("shadow");
  });

  it("is the management's to say", async () => {
    const t = await start();
    t.ai.reply(hears(/bat dau di/), calls("vinh.start"));
    await say(t, "Vinh bắt đầu đi", TEACHER);
    expect(modes(t).get("reminders")).toBe("shadow");
    const asked = await say(t, "Vinh bắt đầu đi");
    await say(t, `${/#A\d+/u.exec(asked)?.[0] ?? ""} ok`);
    await t.bot.services.asks.idle();
    expect(modes(t).get("reminders")).toBe("auto");
  });
});

describe("“Vinh tạm nghỉ”", () => {
  it("for one class: only drafts there, what waited for it is dropped, and the other class goes on", async () => {
    const t = await start();
    t.ai.reply(hears(/bat dau voi/), calls("vinh.start", { classes: ["B1.9", "B2.2"] }));
    await say(t, "Vinh bắt đầu với lớp B1.9 và B2.2");
    expect(await say(t, "ừ em")).toContain("bắt đầu rồi");
    const wait = (threadId: string): string => t.bot.services.outbox.enqueue({ threadId, threadKind: "group", text: "mai" }, { priority: 3, idempotencyKey: `later-${threadId}`, feature: "nudges", correlationId: "t", notBefore: vnDate(2026, 12, 22, 9, 0) }).id;
    const [here, there] = [wait("p22"), wait("p19")];
    t.ai.reply(hears(/tam nghi lop b2\.2/), calls("vinh.pause", { classes: ["B2.2"] })).reply(hears(/tam nghi lop b1\.4/), calls("vinh.pause", { classes: ["B1.4"] }));
    expect(await say(t, "Vinh tạm nghỉ lớp B1.4 nhé")).toContain("chưa bắt đầu ở lớp B1.4");
    expect(await say(t, "Vinh tạm nghỉ lớp B2.2 đã nhé")).toMatch(/tạm nghỉ lớp B2\.2 rồi ạ.*bỏ 1 tin.*Lớp B1\.9 em vẫn làm/u);
    expect([here, there].map((id) => t.bot.services.outbox.get(id)?.state)).toEqual(["cancelled", "queued"]);
    expect([send(t, "p22"), send(t, "p19"), modes(t).get("nudges")]).toEqual(["draft", "queued", "auto"]);
  });

  it("puts everything back to drafts at once and drops what was waiting", async () => {
    const t = await start();
    await t.bot.services.commands.run({ action: "vinh.start", args: {}, requester: { kind: "admin-page" }, reason: "test" });
    for (const m of t.bot.services.modes.list()) if (m.mode === "shadow" && m.feature !== "monthly-report") t.bot.services.modes.set(m.feature, "auto", { kind: "admin-page" }, "test");
    const waiting = t.bot.services.outbox.enqueue({ threadId: "p19", threadKind: "group", text: "mai" }, { priority: 3, idempotencyKey: "later", feature: "nudges", correlationId: "t", notBefore: vnDate(2026, 12, 22, 9, 0) });
    t.ai.reply(hears(/tam nghi/), calls("vinh.pause"));
    expect(await say(t, "Vinh tạm nghỉ")).toContain("quay về soạn nháp");
    expect(t.bot.services.outbox.get(waiting.id)?.state).toBe("cancelled");
    expect(modes(t).get("nudges")).toBe("shadow");
    expect(send(t, "p19")).toBe("draft");
  });
});

describe("a request that was declined", () => {
  const request = async (t: TestBot): Promise<string> => {
    await t.bot.services.commands.run({ action: "control.broadcast", args: { targets: "B1.9", text: "Mai cả lớp nghỉ nhé" }, requester: { kind: "person", zaloId: BOSS, threadId: CONTROL }, reason: "test" });
    await t.flush();
    const { code } = t.bot.services.db.prepare("SELECT code FROM asks WHERE state = 'open'").get() as { code: string };
    return code;
  };
  const open = (t: TestBot): string[] => t.bot.services.asks.openAsks().map((a) => a.code);

  it("is gone from the waiting list, by “#A1 không” or by “hủy yêu cầu #A1”, and nothing is sent", async () => {
    const t = await start();
    const first = await request(t);
    expect(open(t)).toEqual([first]);
    await say(t, `${first} không`);
    expect(open(t)).toEqual([]);
    const second = await request(t);
    expect(second).not.toBe(first); // a number is not given out again
    await say(t, `hủy yêu cầu ${second} đi em`);
    expect(open(t)).toEqual([]);
    const third = await request(t);
    t.ai.reply(hears(/duyet luc nay bo di/), calls("control.dropRequest", {}, `Dạ em bỏ yêu cầu ${third} rồi ạ.`));
    await say(t, "Vinh ơi cái em xin duyệt lúc nãy bỏ đi");
    expect(open(t)).toEqual([]);
    await t.run(3_600_000);
    await t.flush();
    expect(t.channel.sent.filter((m) => m.threadId === "m19")).toEqual([]);
  });
});
