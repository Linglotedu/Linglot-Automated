import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SignInLimit, signInLimitFile } from "./sign-in-limit.js";

let dir: string;
let now: number;
const clock = { now: () => new Date(now) };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "đăng nhập "));
  now = Date.parse("2026-12-18T03:00:00Z");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("SignInLimit", () => {
  it("allows one sign-in per 2 minutes and 5 per hour, kept in a file that a new instance reads", () => {
    const file = signInLimitFile(dir);
    const a = new SignInLimit({ file, clock });
    expect(a.state()).toEqual({ left: 5 });
    a.record();
    const b = new SignInLimit({ file, clock }); // e.g. after a restart, or the admin page's own instance
    expect(b.state()).toEqual({ left: 4, nextAt: new Date(now + 2 * 60_000) });
    for (let i = 0; i < 4; i++) {
      now += 2 * 60_000;
      expect(b.state().nextAt).toBeUndefined();
      b.record();
    }
    now += 2 * 60_000;
    expect(a.state()).toEqual({ left: 0, nextAt: new Date(Date.parse("2026-12-18T04:00:00Z")) });
    now = Date.parse("2026-12-18T04:00:00Z");
    expect(a.state()).toEqual({ left: 1 });
  });

  it("treats a missing or damaged file as no sign-ins", () => {
    const file = signInLimitFile(dir);
    writeFileSync(join(dir, "x"), "");
    expect(new SignInLimit({ file, clock }).state()).toEqual({ left: 5 });
    new SignInLimit({ file, clock }).record();
    writeFileSync(file, "{not json");
    expect(new SignInLimit({ file, clock }).state()).toEqual({ left: 5 });
  });
});
