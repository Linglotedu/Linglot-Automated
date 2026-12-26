import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Clock } from "../time/clock.js";
import { vnDate } from "../time/vn-time.js";
import { currentCorrelationId, newCorrelationId, withCorrelation } from "./correlation.js";
import { createLogger, type ClosableLogger } from "./logger.js";

function fakeClock(start: Date): Clock & { set(d: Date): void } {
  let now = start;
  return {
    now: () => now,
    sleep: async () => {},
    setTimer: () => () => {},
    set: (d) => {
      now = d;
    },
  };
}

let dir: string;
let handle: ClosableLogger | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-log-"));
});
afterEach(async () => {
  await handle?.close();
  handle = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const lines = (file: string): Record<string, unknown>[] =>
  readFileSync(join(dir, file), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

describe("correlation", () => {
  it("is visible inside withCorrelation, also after an await, and gone outside", async () => {
    expect(currentCorrelationId()).toBeUndefined();
    await withCorrelation("c1", async () => {
      await Promise.resolve();
      expect(currentCorrelationId()).toBe("c1");
    });
    expect(currentCorrelationId()).toBeUndefined();
    expect(newCorrelationId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("createLogger", () => {
  it("adds the correlation id inside withCorrelation only", () => {
    const clock = fakeClock(vnDate(2026, 12, 18, 10));
    handle = createLogger({ dir, clock });
    handle.info("outside");
    withCorrelation("c1", () => handle!.info("inside"));
    const out = lines("bot-2026-12-18.log");
    expect(out[0]).not.toHaveProperty("correlationId");
    expect(out[1]).toMatchObject({ msg: "inside", correlationId: "c1" });
  });

  it("redacts sensitive keys at the top level and one level down", () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    handle.info({ text: "xin chào", apiKey: "k", msg2: { token: "t", cookie: "c", content: "x", password: "p", session: "s", ok: 1 } }, "hi");
    const [line] = lines("bot-2026-12-18.log");
    expect(line).toMatchObject({ text: "[redacted]", apiKey: "[redacted]" });
    expect(line!.msg2).toEqual({ token: "[redacted]", cookie: "[redacted]", content: "[redacted]", password: "[redacted]", session: "[redacted]", ok: 1 });
    expect(JSON.stringify(line)).not.toContain("xin chào");
  });

  it("logs an event through the allowlist serializer without its text or payload", () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    handle.info(
      {
        event: {
          kind: "message", msgId: "m1", threadId: "t1", threadKind: "group", senderId: "u1",
          attachments: [{ url: "https://x" }, { url: "https://y" }], at: 1000,
          text: "bí mật", raw: { cookie: "zzz" },
        },
      },
      "incoming",
    );
    const [line] = lines("bot-2026-12-18.log");
    expect(line!.event).toEqual({ kind: "message", msgId: "m1", threadId: "t1", threadKind: "group", senderId: "u1", attachments: 2, at: 1000 });
    expect(JSON.stringify(line)).not.toContain("bí mật");
    expect(JSON.stringify(line)).not.toContain("zzz");
  });

  it("switches file at Vietnam midnight, not UTC midnight", () => {
    const clock = fakeClock(vnDate(2026, 12, 18, 23, 59));
    handle = createLogger({ dir, clock });
    handle.info("before");
    clock.set(vnDate(2026, 12, 19, 0, 1)); // 17:01 UTC on the 18th
    handle.info("after");
    expect(readdirSync(dir).sort()).toEqual(["bot-2026-12-18.log", "bot-2026-12-19.log"]);
    expect(lines("bot-2026-12-18.log").map((l) => l.msg)).toEqual(["before"]);
    expect(lines("bot-2026-12-19.log").map((l) => l.msg)).toEqual(["after"]);
  });

  it("deletes bot logs older than retentionDays at start and leaves other files alone", () => {
    mkdirSync(dir, { recursive: true });
    for (const f of ["bot-2026-09-01.log", "bot-2026-09-19.log", "bot-2026-09-20.log", "bot-2026-12-17.log", "notes.txt"]) {
      writeFileSync(join(dir, f), "x\n");
    }
    handle = createLogger({ dir, retentionDays: 90, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    // 2026-12-18 minus 90 days = 2026-09-19: that day is kept, older is deleted.
    expect(readdirSync(dir).sort()).toEqual(["bot-2026-09-19.log", "bot-2026-09-20.log", "bot-2026-12-17.log", "notes.txt"]);
  });

  it("keeps the log of the program that holds Zalo in files of its own, and each program clears only its own", async () => {
    mkdirSync(dir, { recursive: true });
    for (const f of ["bot-2026-09-01.log", "zalo-2026-09-01.log"]) writeFileSync(join(dir, f), "x\n");
    const clock = fakeClock(vnDate(2026, 12, 18, 10));
    const zalo = createLogger({ dir, clock, program: "zalo" });
    zalo.info({}, "ready");
    await zalo.close();
    expect(readdirSync(dir).sort()).toEqual(["bot-2026-09-01.log", "zalo-2026-12-18.log"]);
    expect(lines("zalo-2026-12-18.log").map((l) => l.msg)).toEqual(["ready"]);
    handle = createLogger({ dir, clock });
    expect(readdirSync(dir)).toEqual(["zalo-2026-12-18.log"]);
  });

  it("creates the directory when it does not exist and appends to an existing file", async () => {
    const nested = join(dir, "a", "b");
    const clock = fakeClock(vnDate(2026, 12, 18, 10));
    handle = createLogger({ dir: nested, clock });
    handle.info("one");
    await handle.close();
    handle = createLogger({ dir: nested, clock });
    handle.info("two");
    const rows = readFileSync(join(nested, "bot-2026-12-18.log"), "utf8").trim().split("\n");
    expect(rows).toHaveLength(2);
  });

  it('redacts deep and case-variant keys, and keeps pino msg', () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    handle.info({ a: { b: { c: { Content: 'bí mật 1' } } }, payload: { message: { text: 'bí mật 2' } }, req: { headers: { Cookie: 'ck', Authorization: 'au', zpw_sek: 'z', IMEI: 'i', userAgent: 'u', accessToken: 't', secretKey: 's' } }, ok: 'fine' }, 'plain message');
    const [line] = lines('bot-2026-12-18.log');
    const s = JSON.stringify(line);
    for (const leak of ['bí mật', 'ck', '"au"', '"z"', '"i"', '"u"', '"t"', '"s"']) expect(s).not.toContain(leak);
    expect(line).toMatchObject({ msg: 'plain message', ok: 'fine' });
    expect(s).toContain('[redacted]');
  });

  it('cuts off objects deeper than 6 levels and truncates long strings', () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    handle.info({ d: { e: { f: { g: { h: { i: { j: 'x' } } } } } }, long: 'y'.repeat(500) });
    const [line] = lines('bot-2026-12-18.log');
    expect(JSON.stringify(line!.d)).toContain('[deep]');
    expect(line!.long).toBe('y'.repeat(300) + '…');
  });

  it('logs an error without its message and logs an event under another key without text', () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    const err = Object.assign(new Error('tin nhắn riêng tư'), { code: 'E_ZALO' });
    handle.error({ err }, 'failed');
    handle.error({ error: err, incoming: { kind: 'message', text: 'riêng tư 2', content: 'riêng tư 3' } }, 'failed 2');
    const raw = readFileSync(join(dir, 'bot-2026-12-18.log'), 'utf8');
    expect(raw).not.toContain('riêng tư');
    expect(lines('bot-2026-12-18.log')[0]!.err).toMatchObject({ type: 'Error', code: 'E_ZALO' });
  });

  it('survives a write failure, reports it once, and recovers', () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      mkdirSync(join(dir, 'bot-2026-12-18.log'));
      handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
      expect(() => { handle!.info('lost 1'); handle!.info('lost 2'); }).not.toThrow();
      expect(stderr).toHaveBeenCalledTimes(1);
      rmSync(join(dir, 'bot-2026-12-18.log'), { recursive: true });
      handle.info('back');
      expect(lines('bot-2026-12-18.log').map((l) => l.msg)).toEqual(['back']);
    } finally {
      stderr.mockRestore();
    }
  });

  it('rejects a retentionDays that is not a positive whole number', () => {
    for (const bad of [NaN, 0, -1, 1.5]) expect(() => createLogger({ dir, retentionDays: bad })).toThrow(/retentionDays/);
  });

  it('never lets an error message reach msg when no message is given', () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    const mk = () => new Error('riêng tư\n    at secret text');
    handle.error(mk());
    handle.error({ err: mk() });
    handle.error({ error: mk() });
    const raw = readFileSync(join(dir, 'bot-2026-12-18.log'), 'utf8');
    expect(raw).not.toContain('riêng tư');
    expect(raw).not.toContain('secret text');
    expect(lines('bot-2026-12-18.log').map((l) => l.msg)).toEqual(['error', 'error', 'error']);
  });

  it('redacts keys that merely contain a sensitive word, but keeps safe structural keys', () => {
    handle = createLogger({ dir, clock: fakeClock(vnDate(2026, 12, 18, 10)) });
    handle.info({ userToken: 'a1', sessionId: 'a2', authHeader: 'a3', phoneNumber: 'a4', msgText: 'a5', messageBody: 'a6', msgId: 'm1', messageId: 'm2', cliMsgId: 'm3', textLength: 5 }, 'keys');
    const [line] = lines('bot-2026-12-18.log');
    for (const k of ['userToken', 'sessionId', 'authHeader', 'phoneNumber', 'msgText', 'messageBody']) expect(line![k]).toBe('[redacted]');
    expect(line).toMatchObject({ msgId: 'm1', messageId: 'm2', cliMsgId: 'm3', textLength: 5, msg: 'keys' });
  });
});
