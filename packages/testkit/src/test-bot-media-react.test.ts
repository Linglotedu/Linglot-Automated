import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFeature, defineObserver, definePack, MediaError, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "./test-bot.js";

/** A feature that reacts 👍 to every message in a group and confirms each photo it could get, or asks for it again. */
const watcher = defineFeature({
  id: "photo-watch",
  version: "1.0.0",
  title: { vi: "Xem ảnh thử", en: "Photo watch" },
  source: [],
  defaultMode: "shadow",
  settings: { schema: z.object({}), defaults: {} },
  observers: [
    defineObserver({
      id: "on-message",
      on: "message.received",
      filter: (e) => e.kind === "message" && e.fromSelf !== true,
      handle: async (ctx, e) => {
        ctx.react(e.ref, "👍", { idempotencyKey: `photo-watch:react:${e.msgId}` });
        for (const a of e.attachments) {
          try {
            const file = await ctx.media.get(a);
            ctx.send({ threadId: e.threadId, threadKind: e.threadKind, text: `Đã nhận ảnh ${file.sha256.slice(0, 8)}` }, { idempotencyKey: `photo-watch:got:${a.refId}` });
          } catch (err) {
            if (!(err instanceof MediaError)) throw err;
            ctx.send({ threadId: e.threadId, threadKind: e.threadKind, text: `Chưa mở được ảnh (${err.reason}), bạn gửi lại giúp nhé` }, { idempotencyKey: `photo-watch:ask:${a.refId}` });
          }
        }
      },
    }),
  ],
});
const pack = definePack({ id: "photo-pack", migrations: [], services: () => ({}), features: [watcher] });

let tb: TestBot | undefined;
const bot = async (mode: Mode): Promise<TestBot> => {
  tb = await createTestBot({ pack, modes: { "photo-watch": mode }, start: vnDate(2026, 12, 21, 10, 0) });
  return tb;
};
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

describe("FeatureCtx.react", () => {
  it("in shadow stores a draft that never reaches the channel", async () => {
    const t = await bot("shadow");
    await t.say("test", "user-1", "chào", { msgId: "m1" });
    await t.flush();
    await t.run(60_000);
    expect(t.channel.reactions).toEqual([]);
    const drafts = t.bot.services.drafts.list({ feature: "photo-watch" });
    expect(drafts.map((d) => [d.threadId, d.reaction?.emoji, d.reaction?.ref.msgId])).toEqual([["test", "👍", "m1"]]);
  });

  it("in auto reacts once for one key, even when the same message comes twice", async () => {
    const t = await bot("auto");
    await t.say("test", "user-1", "chào", { msgId: "m1" });
    await t.say("test", "user-1", "chào", { msgId: "m1" });
    await t.flush();
    expect(t.channel.reactions.map((r) => [r.ref.msgId, r.emoji])).toEqual([["m1", "👍"]]);
  });
});

describe("FeatureCtx.media", () => {
  it("gives a feature the photo on disk, and a failed download becomes a question, not a crash", async () => {
    const t = await bot("auto");
    t.channel.addMedia("p1", "ảnh bài tập", "image/jpeg");
    await t.say("test", "user-1", "", { msgId: "m1", attachments: [{ kind: "photo", refId: "p1", url: "https://photo.example.test/p1.jpg" }] });
    await t.say("test", "user-1", "", { msgId: "m2", attachments: [{ kind: "photo", refId: "p2", url: "https://photo.example.test/p2.jpg" }] });
    await t.flush();
    const texts = t.channel.sent.map((m) => m.text);
    expect(texts.some((x) => x?.startsWith("Đã nhận ảnh"))).toBe(true);
    expect(texts).toContain("Chưa mở được ảnh (not-found), bạn gửi lại giúp nhé");
    expect(t.channel.downloads.map((d) => d.refId)).toEqual(["p1", "p2"]);
  });
});
