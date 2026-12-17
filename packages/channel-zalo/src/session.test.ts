import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "./session.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu phiên "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const creds = (tag: string) => ({ imei: `imei-${tag}`, userAgent: "ua", cookie: [{ key: "c", value: tag }] });

describe("SessionStore", () => {
  it("returns undefined when there is no file or it is damaged", () => {
    const file = join(dir, "zalo-session.json");
    const s = new SessionStore(file);
    expect(s.load()).toBeUndefined();
    writeFileSync(file, "{not json");
    expect(s.load()).toBeUndefined();
    writeFileSync(file, JSON.stringify({ imei: 1 }));
    expect(s.load()).toBeUndefined();
  });

  it("round-trips a session and leaves no temp file behind", () => {
    const s = new SessionStore(join(dir, "sub", "zalo-session.json"));
    s.save(creds("a"));
    expect(s.load()).toEqual(creds("a"));
    expect(readdirSync(join(dir, "sub"))).toEqual(["zalo-session.json"]);
  });

  it("a crash during the write leaves the old file intact", () => {
    const file = join(dir, "zalo-session.json");
    const s = new SessionStore(file);
    s.save(creds("old"));
    const crashing = new SessionStore(file, {
      rename: () => {
        throw new Error("power cut");
      },
    });
    expect(() => crashing.save(creds("new"))).toThrow("power cut");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(creds("old"));
    expect(readdirSync(dir)).toEqual(["zalo-session.json"]);
  });
});
