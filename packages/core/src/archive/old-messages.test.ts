import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IncomingEvent, OldMessagesPage } from "../channel/channel.js";
import { OldMessages } from "./old-messages.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "old-messages-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const message = (id: string): IncomingEvent => ({
  kind: "message", msgId: id, cliMsgId: id, threadId: "g1", threadKind: "group", senderId: "ph-1", senderName: "Mẹ An", fromSelf: false,
  text: `tin ${id}`, attachments: [], mentions: [], at: new Date("2026-12-01T03:00:00Z"),
}) as unknown as IncomingEvent;

function setup(read: (id: string, from?: OldMessagesPage["next"]) => Promise<OldMessagesPage>) {
  let now = new Date("2026-12-22T05:00:00Z");
  const groups = [{ zaloId: "g1" }];
  const oldMessages = vi.fn(read);
  const reader = new OldMessages({
    dataDir: dir, clock: { now: () => now }, log: { info: () => undefined, warn: () => undefined },
    groups: () => groups, channel: { status: () => ({ connected: true }), oldMessages }, pause: () => Promise.resolve(),
  });
  return { reader, oldMessages, groups, later: (days: number) => (now = new Date(now.getTime() + days * 86_400_000)) };
}
const file = (): string => join(dir, "old-messages", "g1.jsonl");

it("reads a group page by page to its beginning, then asks nothing more", async () => {
  const next = { before: "2", old: true };
  const { reader, oldMessages } = setup((_, from) => Promise.resolve(from ? { messages: [message("1")] } : { messages: [message("2")], next }));
  await reader.run(true);
  await reader.run(true);
  expect(oldMessages.mock.calls).toEqual([["g1", undefined], ["g1", next]]);
  expect(readFileSync(file(), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { text: string }).text)).toEqual(["tin 2", "tin 1"]);
});

it("gives a group up after three failures", async () => {
  const { reader, oldMessages } = setup(() => Promise.reject(new Error("no")));
  await reader.run(true);
  await reader.run(true);
  expect(oldMessages).toHaveBeenCalledTimes(3);
});

it("deletes a group's copy after a week although the account left the group, and starts afresh from a damaged note", async () => {
  const { reader, groups, later } = setup(() => Promise.resolve({ messages: [message("1")] }));
  await reader.run(true);
  groups.length = 0;
  later(8);
  await reader.run(true);
  expect(existsSync(file())).toBe(false);
  writeFileSync(file(), "{}\n");
  writeFileSync(join(dir, "old-messages", "progress.json"), "{broken");
  await reader.run(true);
  expect(existsSync(file())).toBe(false);
});

it("deletes the copy when switched off, and after a week by itself", async () => {
  const { reader, later } = setup(() => Promise.resolve({ messages: [message("1")] }));
  await reader.run(true);
  expect(existsSync(file())).toBe(true);
  later(8);
  await reader.run(true);
  expect(existsSync(file())).toBe(false);
  await reader.run(false);
  expect(existsSync(join(dir, "old-messages"))).toBe(false);
});
