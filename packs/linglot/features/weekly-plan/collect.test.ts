import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { asking, db, MAIN, dm, FEATURE, GV, material, photo, sentTo, startWeeklyPlan, toGv, until, calendar, classes, type Options } from "../../test/fixtures/weekly-plan-bot.js";
import { weeklyPlanMigrations } from "./migrations.js";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});
const start = async (o: Options = {}): Promise<TestBot> => (tb = await startWeeklyPlan(o));
const asksOf = toGv;

describe("weekly-plan: collecting supplementary work", () => {
  it("Thursday 20:00: one DM to the GV (not before), once across a restart; nothing to a class with no lesson that week", async () => {
    const t = await start();
    await until(t, 24, 19, 59);
    expect(asking(t)).toEqual([]);
    await until(t, 24, 20, 0);
    expect(asking(t)).toHaveLength(1);
    expect(asking(t)[0]).toContain("28/12");
    expect(asking(t)[0]).toContain("03/01");
    await t.restart();
    await until(t, 24, 23, 0);
    expect(asking(t)).toHaveLength(1);
  }, 60_000);

  it("a class with no lesson in the coming week (the timetable ends) is not asked", async () => {
    const t = await start();
    classes(t).setSlots("B2.2", [], "2026-12-28", "test");
    calendar(t).generate("B2.2", "2026-12-21", 14);
    await until(t, 24, 21, 0);
    expect(asking(t)).toEqual([]);
  }, 60_000);

  it("Friday 20:00: the reminder goes when nothing came, once across a restart", async () => {
    const t = await start();
    await until(t, 25, 19, 59);
    expect(asksOf(t, "nhắc lại")).toEqual([]);
    await until(t, 25, 20, 0);
    expect(asksOf(t, "nhắc lại")).toHaveLength(1);
    await t.restart();
    await until(t, 25, 22, 0);
    expect(asksOf(t, "nhắc lại")).toHaveLength(1);
  }, 60_000);

  it("Friday 20:00: no reminder when the GV already sent something", async () => {
    const t = await start();
    await until(t, 24, 21, 0);
    await dm(t, GV, "Làm thêm bài 4 trang 47 nhé");
    await until(t, 25, 20, 30);
    expect(asksOf(t, "nhắc lại")).toEqual([]);
  }, 60_000);

  for (const word of ["không có", "Khong co a", "none", "No supplementary"]) {
    it(`no reminder when the GV answers "${word}", and the plan then says there is no supplementary work`, async () => {
      const t = await start();
      await until(t, 24, 21, 0);
      await dm(t, GV, word);
      await until(t, 25, 20, 30);
      expect(asksOf(t, "nhắc lại")).toEqual([]);
      expect(db(t).prepare("SELECT state FROM f_weekly_plan_collect").all()).toEqual([{ state: "none" }]);
    }, 60_000);
  }

  it("three photos then a text are stored in the order they arrived, with a redelivery adding nothing", async () => {
    const t = await start();
    await until(t, 24, 21, 0);
    await dm(t, GV, "", [photo(1)]);
    await dm(t, GV, "", [photo(2)]);
    await dm(t, GV, "", [{ kind: "file", refId: "file-3", name: "bai-bo-tro.pdf" }]);
    await dm(t, GV, "Các em làm trước thứ 7 nhé");
    expect(material(t)).toEqual(["photo:photo-1", "photo:photo-2", "file:file-3", "text:Các em làm trước thứ 7 nhé"]);
    const lastId = (db(t).prepare("SELECT msg_id FROM f_weekly_plan_material ORDER BY seq DESC LIMIT 1").get() as { msg_id: string }).msg_id;
    await t.say(GV, GV, "Các em làm trước thứ 7 nhé", { threadKind: "user", msgId: lastId });
    expect(material(t)).toHaveLength(4);
  }, 60_000);

  it("a supplementary file is saved on this machine under its own name, so Sunday's post can send it", async () => {
    const t = await start();
    t.channel.addMedia("file-9", "pdf bytes", "application/pdf");
    await until(t, 24, 21, 0);
    await dm(t, GV, "", [{ kind: "file", refId: "file-9", name: "Đề tuần 3.pdf" }]);
    await vi.waitFor(() => expect(material(t)[0]).toMatch(/^file:.*[\\/]Đề tuần 3\.pdf$/u));
    expect(readFileSync((db(t).prepare("SELECT media_ref FROM f_weekly_plan_material").get() as { media_ref: string }).media_ref, "utf8")).toBe("pdf bytes");
  }, 60_000);

  it("only the class's GV, only in a direct message, only between the ask and the draft; approval words are not material", async () => {
    const t = await start();
    // The draft comes at Thursday 22:00 for this test (the window is the same: after the ask, before the draft).
    t.bot.services.settings.setOverride(FEATURE, "draftAt.weekday", 4, "test", "test", "B2.2");
    t.bot.services.settings.setOverride(FEATURE, "draftAt.at", "22:00", "test", "test", "B2.2");
    await dm(t, GV, "Gửi sớm quá"); // Thursday 19:00: before the ask
    await until(t, 24, 21, 0);
    await dm(t, "ph-nguyen-an", "Em gửi bài bổ trợ");
    await t.say(MAIN, GV, "Bài trong nhóm chính", { threadKind: "group" });
    await dm(t, GV, "ok");
    await dm(t, GV, "#A1 đồng ý");
    expect(material(t)).toEqual([]);
    await dm(t, GV, "Bài thật");
    await until(t, 24, 21, 30);
    await dm(t, GV, "Bài thứ hai");
    await until(t, 24, 22, 5);
    await dm(t, GV, "Gửi muộn, sau khi đã soạn kế hoạch");
    expect(material(t)).toEqual(["text:Bài thật", "text:Bài thứ hai"]);
  }, 60_000);

  it("a GV of two classes: a message without the class gets one question; \"B2.2: …\" goes to B2.2", async () => {
    const t = await start({ sunday: true, twoClassesOfGv: true });
    await until(t, 24, 21, 0);
    await dm(t, GV, "Làm thêm bài 4");
    await dm(t, GV, "", [photo(1)]);
    expect(material(t)).toEqual([]);
    expect(material(t, "B1.7")).toEqual([]);
    expect(sentTo(t, GV).filter((x) => x.includes("lớp nào"))).toHaveLength(0);
    await t.flush();
    const questions = sentTo(t, GV).filter((x) => x.includes("lớp nào"));
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain("B1.7, B2.2");
    await dm(t, GV, "B2.2: Làm thêm bài 4");
    await dm(t, GV, "b1.7: Học từ vựng unit 6");
    expect(material(t)).toEqual(["text:Làm thêm bài 4"]);
    expect(material(t, "B1.7")).toEqual(["text:Học từ vựng unit 6"]);
    await dm(t, GV, "B1.7: không có");
    expect(db(t).prepare("SELECT class_id, state FROM f_weekly_plan_collect").all()).toEqual([{ class_id: "B1.7", state: "closed" }]);
  }, 60_000);

  it("the feature is built right: additive migration, own tables, maxMode confirm", async () => {
    const t = await start();
    for (const m of weeklyPlanMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
    expect(t.bot.services.modes.get(FEATURE)).toBe("confirm");
    expect(() => t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "x")).toThrow(/may not go above confirm/);
  }, 60_000);
});
