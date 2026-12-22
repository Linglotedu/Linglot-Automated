import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "@linglot/admin";
import { createLinglotPack, samplePdf } from "@linglot/pack-linglot";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";

/** The dashboard page "Sách" on the real feature: a PDF is uploaded, read, looked at, changed and deleted. */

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
const upload = (query: string, body: Buffer, token = csrf): Promise<Response> => fetch(at(`/sach/tai-len?${query}`), { method: "POST", headers: { cookie, "x-csrf": token }, body: new Uint8Array(body) });
const post = (path: string, fields: Record<string, string>): Promise<Response> =>
  fetch(at(`/sach/${path}`), { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, nonce: path, ...fields }) });

it("takes a book in, shows its pages and classes, and changes and deletes it", async () => {
  const { db } = tb.bot.services;
  const bookOf = (c: string): unknown => (db.prepare("SELECT book_id AS b FROM p_linglot_class_books WHERE class_id = ?").get(c) as { b: string } | undefined)?.b;
  for (const c of ["B2.2", "B2.3"]) db.prepare("INSERT INTO p_linglot_classes (id, level, updated_at) VALUES (?, 'B2', '2026-12-01')").run(c);
  const uploads = join(tb.dir, "media", "kept", "books", "uploads");
  tb.ai.reply((i) => (i.system ?? "").includes("page numbers printed on"), { pages: [{ image: 1, numbers: [36] }, { image: 2, numbers: [37] }] });

  expect((await upload("ten=X", samplePdf(2), "wrong")).status).toBe(403);
  expect((await upload("ten=X", Buffer.from("not a pdf"))).status).toBe(400);
  expect((await upload("", samplePdf(2))).status).toBe(400);
  expect((await upload("ten=Workbook%20Prepare%205&lop=B2.2", samplePdf(2))).status).toBe(200);
  expect(await get()).toContain("Đang chờ đọc");
  await tb.run(60_000);
  await vi.waitFor(async () => expect(await get()).toContain("2 trang (36–37)"), { timeout: 20_000, interval: 100 });
  expect(readdirSync(uploads)).toEqual([]);
  expect([bookOf("B2.2"), bookOf("B2.3")]).toEqual(["Prepare 5", undefined]);

  const { id } = db.prepare("SELECT id FROM p_linglot_library").get() as { id: string };
  expect(await get(`/sach?xem=${id}&trang=36`)).toContain(`trang?id=${id}&amp;trang=36`);
  const picture = await fetch(at(`/sach/trang?id=${id}&trang=37`), { headers: { cookie } });
  expect([picture.status, picture.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
  expect((await fetch(at(`/sach/trang?id=../..&trang=37`), { headers: { cookie } })).status).toBe(404);

  await post("sua", { id, ten: "Prepare 5 Workbook", lop: "B2.3" });
  expect(await get()).toContain("Prepare 5 Workbook");
  expect([bookOf("B2.2"), bookOf("B2.3")]).toEqual([undefined, "Prepare 5"]);
  await post("lop", { lop: "B2.2", sach: "Prepare 5", nonce: "c1" });
  await post("lop", { lop: "B2.3", sach: "", nonce: "c2" });
  expect([bookOf("B2.2"), bookOf("B2.3")]).toEqual(["Prepare 5", undefined]);
  expect(await get()).toContain('<option value="Prepare 5" selected>');
  await post("xoa", { id });
  expect(await get()).toContain("Prepare 5 Workbook");
  await post("xoa", { id, chac: "yes", nonce: "again" });
  expect(await get()).toContain("Chưa có sách nào");
  expect(existsSync(join(uploads, "..", id))).toBe(false);
}, 60_000);
