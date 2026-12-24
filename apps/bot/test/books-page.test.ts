import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "@linglot/admin";
import { createLinglotPack } from "@linglot/pack-linglot";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import type { CliEnv } from "../src/cli/env.js";
import { loadBook } from "../src/cli/load-book.js";

/** The dashboard page "Sách" on the real feature: a prepared book is loaded, looked at, changed and deleted. */

let tb: TestBot;
let srv: AdminServer;
let cookie: string;
let csrf: string;
beforeAll(async () => {
  tb = await createTestBot({ pack: createLinglotPack(), enabled: ["answer-keys"], modes: { "answer-keys": "shadow" } });
  const secrets: AdminDeps["secrets"] = { get: () => Promise.resolve(undefined), set: () => Promise.resolve(), list: () => Promise.resolve([]), meta: () => Promise.resolve(undefined) };
  const deps: AdminDeps = { bot: tb.bot, channel: tb.channel, secrets, qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "test", doctor: () => Promise.resolve([]), backupNow: () => Promise.resolve({ file: "x", bytes: 1 }) };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
  const r = await fetch(`http://127.0.0.1:${srv.port}/?t=${token}`, { redirect: "manual" });
  const set = r.headers.getSetCookie().map((c) => c.split(";")[0] ?? "");
  cookie = `${set.join("; ")}; lgl_lang=vi`;
  csrf = (set.find((c) => c.startsWith("lgl_csrf=")) ?? "").slice("lgl_csrf=".length);
});
afterAll(async () => {
  await srv.close();
  await tb.close();
});

const at = (path: string): string => `http://127.0.0.1:${srv.port}${path}`;
const get = async (path = "/sach"): Promise<string> => (await fetch(at(path), { headers: { cookie } })).text();
const post = (path: string, fields: Record<string, string>): Promise<Response> =>
  fetch(at(`/sach/${path}`), { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, nonce: path, ...fields }) });

it("takes a book in, shows its pages and classes, and changes and deletes it", async () => {
  const { db } = tb.bot.services;
  const bookOf = (c: string): unknown => (db.prepare("SELECT book_id AS b FROM p_linglot_class_books WHERE class_id = ?").get(c) as { b: string } | undefined)?.b;
  for (const c of ["B2.2", "B2.3"]) db.prepare("INSERT INTO p_linglot_classes (id, level, updated_at) VALUES (?, 'B2', '2026-12-01')").run(c);
  const sheet = (page: number, answer?: string): unknown => ({ pages: [page], tasks: "", key: answer === undefined ? [] : [{ exercise: "1", item: "1", answers: [answer] }] });
  const prepared = (title: string, sheets: unknown[]): string => {
    const folder = join(tb.dir, title);
    mkdirSync(folder);
    writeFileSync(join(folder, "book.json"), JSON.stringify({ bookId: "Prepare 5", title, answersFrom: "Teacher's Book Prepare 5", sheets }));
    for (const i of sheets.keys()) writeFileSync(join(folder, `000${i + 1}.jpg`), "ảnh");
    return folder;
  };
  const folder = prepared("Workbook Prepare 5", [sheet(36, "went"), sheet(37)]);
  const said: string[] = [];
  const load = (at: string): Promise<number> => loadBook({ clock: tb.clock, out: (l: string) => said.push(l), err: (l: string) => said.push(l) } as unknown as CliEnv, { flags: {}, positionals: [at], dataDir: tb.dir });

  // The command line works beside the running bot; the dashboard shows the book at once.
  expect(await load(tb.dir)).toBe(64);
  expect(await load(folder)).toBe(0);
  expect(said.at(-1)).toBe("✓ Đã thêm Workbook Prepare 5: 2 ảnh, 2 trang có số, 1 trang có đáp án.");
  expect(await get()).toContain("2 trang (36–37)");
  expect(await get()).toContain("1.1 went");
  // Each volume shows its own answers, though a class has them all as one book.
  const { id } = db.prepare("SELECT id FROM p_linglot_library").get() as { id: string };
  expect(await load(prepared("Student's Book Prepare 5", [sheet(36, "gone"), sheet(37, "seen")]))).toBe(0);
  expect((await get()).match(/Có đáp án: \d trang|1\.1 \w+/gu)).toEqual(["Có đáp án: 2 trang", "1.1 gone", "1.1 seen", "Có đáp án: 1 trang", "1.1 went"]);
  // A class is on its level's book until one is chosen for it, and again when the choice is taken back.
  const usual = (page: string): number => page.split('<option value="">Theo trình độ: Prepare 6</option>').length - 1;
  expect(usual(await get())).toBe(2);
  await post("lop", { lop: "B2.2", sach: "Prepare 5", nonce: "c0" });
  await post("lop", { lop: "B2.3", sach: "Prepare 5", nonce: "c1" });
  await post("lop", { lop: "B2.3", sach: "", nonce: "c2" });
  expect([bookOf("B2.2"), bookOf("B2.3")]).toEqual(["Prepare 5", undefined]);
  expect((await get()).split('<option value="Prepare 5" selected>')).toHaveLength(2);

  expect(await get(`/sach?xem=${id}&trang=36`)).toContain(`trang?id=${id}&amp;trang=36`);
  const picture = await fetch(at(`/sach/trang?id=${id}&trang=37`), { headers: { cookie } });
  expect([picture.status, picture.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
  expect((await fetch(at(`/sach/trang?id=../..&trang=37`), { headers: { cookie } })).status).toBe(404);

  await post("sua", { id, ten: "Prepare 5 Workbook" });
  expect(await get()).toContain("Prepare 5 Workbook");
  await post("xoa", { id });
  expect(await get()).toContain("Prepare 5 Workbook");
  await post("xoa", { id, chac: "yes", nonce: "again" });
  expect(await get()).not.toContain("Prepare 5 Workbook");
  expect(existsSync(join(tb.dir, "media", "kept", "books", id))).toBe(false);
}, 60_000);
