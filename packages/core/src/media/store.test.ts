import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_MEDIA_BYTES, MediaError, type AttachmentRef, type DownloadedMedia } from "../channel/channel.js";
import { MAX_FILE_BYTES, MEDIA_KEEP_DAYS, MediaStore } from "./store.js";

const DAY = 86_400_000;
let dir: string;
let now: Date;
let downloads: AttachmentRef[];
let serve: (ref: AttachmentRef, max: number) => Promise<DownloadedMedia>;

const store = () =>
  new MediaStore({
    dir: join(dir, "media"),
    clock: { now: () => now },
    download: (ref, max) => {
      downloads.push(ref);
      return serve(ref, max);
    },
  });
const photo = (refId: string): AttachmentRef => ({ kind: "photo", refId, url: "https://photo.example.test/x.jpg" });
const bytes = (s: string) => new TextEncoder().encode(s);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-media-"));
  now = new Date("2026-12-21T03:00:00Z");
  downloads = [];
  serve = () => Promise.resolve({ bytes: bytes("ảnh bài tập"), mime: "image/jpeg; charset=binary" });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("MediaStore", () => {
  it("has a photo nothing opens turned into one that opens, as it comes in", async () => {
    const jxl = new Uint8Array([0xff, 0x0a, 0x2a, 0x34]);
    serve = () => Promise.resolve({ bytes: jxl, mime: "image/jxl" });
    const deps = { dir: join(dir, "media"), clock: { now: () => now }, download: () => serve(photo("q"), 0) };
    expect((await new MediaStore(deps).get(photo("q"))).mime).toBe("image/jxl");
    // Kept from before it could be turned: fetched again, then converted.
    const seen: string[] = [];
    const converting = new MediaStore({ ...deps, convert: (f) => (seen.push(f.mime), Promise.resolve({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mime: "image/jpeg" })) });
    const f = await converting.get(photo("q"));
    expect([f.mime, f.path.endsWith(".jpg"), seen]).toEqual(["image/jpeg", true, ["image/jxl"]]);
  });

  it("keeps the same picture sent twice at the same moment", async () => {
    const s = store();
    const [a, b] = await Promise.all([s.get(photo("one")), s.get(photo("two"))]);
    expect(b.path).toBe(a.path);
  });

  it("tries again when the network hiccups, not when the file is gone", async () => {
    let tries = 0;
    serve = () => (++tries < 3 ? Promise.reject(new MediaError("failed", "network")) : Promise.resolve({ bytes: new Uint8Array([1]), mime: "image/jpeg" }));
    expect((await store().get(photo("hiccup"))).bytes).toBe(1);
    expect(tries).toBe(3);
    tries = 0;
    serve = () => (tries++, Promise.reject(new MediaError("not-found", "gone")));
    await expect(store().get(photo("gone"))).rejects.toMatchObject({ reason: "not-found" });
    expect(tries).toBe(1);
  });

  it("knows a photo by its bytes, whatever the server calls it: Zalo says image/jpg", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
    for (const [n, label] of ["image/jpg", "application/octet-stream", "text/html", "image/jpeg; charset=x"].entries()) {
      serve = () => Promise.resolve({ bytes: jpeg, mime: label });
      const f = await store().get(photo(`z${n}`));
      expect([f.mime, f.path.endsWith(".jpg")], label).toEqual(["image/jpeg", true]);
    }
  });

  it("downloads once, stores the file under its SHA-256 and serves the second get from disk", async () => {
    const s = store();
    const first = await s.get(photo("m1"));
    const sha = createHash("sha256").update(bytes("ảnh bài tập")).digest("hex");
    expect(first).toMatchObject({ sha256: sha, mime: "image/jpeg", bytes: bytes("ảnh bài tập").byteLength });
    expect(first.path).toBe(join(dir, "media", `${sha}.jpg`));
    expect(readFileSync(first.path, "utf8")).toBe("ảnh bài tập");
    expect(await store().get(photo("m1"))).toEqual(first);
    expect(downloads).toHaveLength(1);
  });

  it("downloads the same attachment once when asked twice at the same time", async () => {
    const s = store();
    const [a, b] = await Promise.all([s.get(photo("m1")), s.get(photo("m1"))]);
    expect(a).toEqual(b);
    expect(downloads).toHaveLength(1);
  });

  it("turns any failure into a MediaError and keeps the channel's reason", async () => {
    serve = () => Promise.reject(new Error("socket hang up"));
    await expect(store().get(photo("m1"))).rejects.toMatchObject({ name: "MediaError", reason: "failed" });
    serve = () => Promise.reject(new MediaError("not-found", "gone"));
    await expect(store().get(photo("m2"))).rejects.toMatchObject({ reason: "not-found" });
    serve = () => Promise.resolve({ bytes: new Uint8Array(MAX_FILE_BYTES + 1), mime: "image/png" });
    await expect(store().get(photo("m3"))).rejects.toMatchObject({ reason: "too-large" });
    await expect(store().get({ ...photo("m4"), size: MAX_FILE_BYTES + 1 })).rejects.toBeInstanceOf(MediaError);
    expect(downloads.map((d) => d.refId)).toEqual(["m1", "m2", "m3"]);
  });

  it("asks for a big file once more, as a big one, and gives up on one that is over the limit", async () => {
    const limits: number[] = [];
    serve = (_, max) => {
      limits.push(max);
      return max < MAX_FILE_BYTES ? Promise.reject(new MediaError("too-large", "x")) : Promise.resolve({ bytes: new Uint8Array(5), mime: "application/pdf" });
    };
    expect((await store().get(photo("m1"))).bytes).toBe(5);
    serve = (_, max) => { limits.push(max); return Promise.reject(new MediaError("too-large", "x")); };
    await expect(store().get(photo("m2"))).rejects.toMatchObject({ reason: "too-large" });
    expect(limits).toEqual([MAX_MEDIA_BYTES, MAX_FILE_BYTES, MAX_MEDIA_BYTES, MAX_FILE_BYTES]);
  });

  it(`forgets what was stored more than ${MEDIA_KEEP_DAYS} days ago and downloads it again`, async () => {
    const s = store();
    const old = await s.get(photo("m1"));
    // The disk's own clock says the file has sat for a while (the sweep leaves files from the last hour alone).
    const past = new Date(Date.now() - 2 * DAY);
    utimesSync(old.path, past, past);
    now = new Date(now.getTime() + (MEDIA_KEEP_DAYS + 1) * DAY);
    expect(await s.sweep()).toBe(2);
    expect(existsSync(old.path)).toBe(false);
    expect(readdirSync(join(dir, "media"))).toEqual([]);
    await s.get(photo("m1"));
    expect(downloads).toHaveLength(2);
  });

  it("judges a leftover file's age by the bot's clock, not the machine's", async () => {
    const s = store();
    await s.get(photo("m1"));
    const media = join(dir, "media");
    const tmp = join(media, "leftover.jpg.1.tmp");
    writeFileSync(tmp, "half");
    // Far from the machine's time on purpose: only the bot's clock can tell that this file has sat for two hours.
    now = new Date("2031-06-01T03:00:00Z");
    const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000);
    utimesSync(tmp, twoHoursAgo, twoHoursAgo);
    await s.sweep();
    expect(existsSync(tmp)).toBe(false);
  });

  it(`keeps what is younger than ${MEDIA_KEEP_DAYS} days`, async () => {
    const s = store();
    const kept = await s.get(photo("m1"));
    now = new Date(now.getTime() + (MEDIA_KEEP_DAYS - 1) * DAY);
    expect(await s.sweep()).toBe(0);
    expect(existsSync(kept.path)).toBe(true);
  });
});
