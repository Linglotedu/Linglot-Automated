import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "@linglot/admin";
import { createLinglotPack } from "@linglot/pack-linglot";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { httpAdminClient } from "../src/cli/admin-client.js";

/** The dashboard page "Sổ tay của Vinh" on the real feature: it shows, undoes, edits, marks done, and copies without names. */

let tb: TestBot;
let srv: AdminServer;
let cookie: string;
let csrf: string;
beforeAll(async () => {
  tb = await createTestBot({ pack: createLinglotPack(), enabled: ["notebook", "nudges"], modes: { notebook: "auto" } });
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

const get = async (): Promise<string> => (await fetch(`http://127.0.0.1:${srv.port}/so-tay`, { headers: { cookie } })).text();
const post = async (path: string, fields: Record<string, string>): Promise<string> =>
  (await fetch(`http://127.0.0.1:${srv.port}/so-tay/${path}`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }) })).text();

it("shows what he follows and what to fix, with undo, edit, status and a copy without names", async () => {
  const s = tb.bot.services;
  s.directory.grantRole("bql-hoa", "bql");
  const run = (action: string, args: Record<string, unknown>) => s.commands.run({ action, args, requester: { kind: "person", zaloId: "bql-hoa", threadId: "control" }, reason: "test" });
  const files = (text: string, as: Record<string, unknown>): Promise<unknown> => {
    tb.ai.reply((i) => (i.text ?? "").startsWith("CHANGE:"), { why: "", fits: true }).reply((i) => (i.text ?? "").endsWith(`TOLD:\n${text}`), { gist: "", missed: "", told: text, wrong: false, kind: "", tool: "", setting: "", value: "", left: "", who: "", scope: "", until: "", internal: false, ids: [], ...as });
    return run("memory.update", { text });
  };
  await files("Nhắc bài lúc 20h", { kind: "setting", setting: "homework-reminder-time", value: "20:00" });
  await files("Nhắn ngắn gọn thôi", { kind: "change" });
  await files("Khối B2 nghỉ Tết đến 5/2", { kind: "fact", scope: "B2" });
  expect(await get()).toContain("Cho Vinh làm theo");
  await post("lam-theo", { id: "1", nonce: "z", text: "Nhắn ngắn gọn thôi" });
  await run("notebook.note", { text: "Gửi file nghe cho bạn Hoài An" });
  let page = await get();
  for (const x of ["Nhắc bài lúc 20h", "Trả về như trước", "Nhắn ngắn gọn thôi", "Gửi file nghe"]) expect(page).toContain(x);

  await post("bo", { id: "1", nonce: "a" });
  expect(s.settings.overrides("nudges")).toEqual([]);
  await post("sua", { id: "2", nonce: "b", text: "Nhắn ngắn, không biểu tượng" });
  const copied = await post("chep", {});
  expect(copied).toContain("Gửi file nghe cho bạn [tên]");
  expect(copied).not.toContain("Hoài An");
  await post("viec", { id: "2", nonce: "c", status: "done", comment: "đã thêm", tell: "yes" });
  page = await get();
  expect(page).not.toContain("Nhắc bài lúc 20h");
  expect(page).toContain("Nhắn ngắn, không biểu tượng");
  expect(page).toContain("đã thêm");
  expect(s.db.prepare("SELECT tell FROM f_notebook_note_people WHERE note_id = 2").get()).toEqual({ tell: "due" });

  // What he was told of the centre stands there too: who may hear it can be changed, and it can be dropped.
  const fact = () => s.db.prepare("SELECT text, audience, forgotten_by FROM p_linglot_notes").get();
  expect(page).toContain("Khối B2 nghỉ Tết đến 5/2");
  await post("sua", { id: "1", nonce: "d", text: "Khối B2 nghỉ Tết đến hết 5/2", fact: "staff" });
  expect(fact()).toEqual({ text: "Khối B2 nghỉ Tết đến hết 5/2", audience: "staff", forgotten_by: null });
  await post("bo", { id: "1", nonce: "e", fact: "yes" });
  expect(fact()).toMatchObject({ forgotten_by: "admin-page" });
  expect(await get()).not.toContain("Khối B2 nghỉ Tết");

  // The same from the command line, after a release: an entry closed with its reason, a memory dropped, nobody told.
  await run("notebook.note", { text: "Tạo file mới cho lớp" });
  const open = s.db.prepare("SELECT id FROM f_notebook_notes WHERE status = 'new'").all().map((r) => (r as { id: number }).id);
  const api = httpAdminClient({ port: srv.port, tokenFile: join(tb.dir, "config", "admin-token"), fetchImpl: fetch });
  for (const id of open) expect(await api.settleNote("done", id, "có từ bản hôm nay")).toEqual({ state: "ok" });
  expect(s.db.prepare("SELECT DISTINCT status, comment FROM f_notebook_notes WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(open))).toEqual([{ status: "done", comment: "có từ bản hôm nay" }]);
  expect(s.db.prepare("SELECT COUNT(*) AS n FROM f_notebook_note_people WHERE tell = 'due' AND note_id IN (SELECT value FROM json_each(?))").get(JSON.stringify(open))).toEqual({ n: 0 });
  expect(await api.settleNote("forget", 2, "")).toEqual({ state: "ok" });
  expect(await get()).not.toContain("Nhắn ngắn, không biểu tượng</");
  for (const does of ["done", "forget"] as const) expect(await api.settleNote(does, 999, "")).toEqual({ state: "missing" });
});
