import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "./index.js";

/**
 * Alerts, bot replies, admin texts and the Vietnamese guides tell people where to click. Every place they name must
 * be something the admin page really renders (collected from the pages below, in the states that show them):
 * - a menu or page: "Bảng điều khiển, mục X", "Bảng điều khiển → X", "mục X của Bảng điều khiển", "ở mục X",
 *   "trang X", and in the guides "mục **X**", "trang **X**": X is a menu item or a page or section heading;
 * - a control: “X” or **X** after bấm, nhấn, chọn, mở, ô, phần, nút: X is a button, link, field label, heading,
 *   folded line or menu item on some page.
 * Places outside the admin page (Windows, Zalo, the installer) are listed in OUTSIDE.
 */
const repo = resolve(import.meta.dirname, "..", "..", "..");

/** Things the guides name that are not on the admin page. */
const OUTSIDE = new Set([
  "This PC", "File Explorer", "Extract All", "More info", "Run anyway", "Có", "Yes", "Giải nén tất cả", "Thùng rác", "Tải về",
  "Cai dat Linglot.cmd", "Cập nhật Linglot", "Báo lỗi cho Tri", "Bảng điều khiển Linglot", "Unblock", "OK", "Properties", "Apply",
  "Assets", "Linglot-CaiDat.zip", "Extract All…", "Extract", "Thời gian và ngôn ngữ", "Đồng bộ ngay", "Bảng điều khiển", "GitHub",
]);

class NoSecrets implements SecretStore {
  get(): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }
  set(): Promise<void> {
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([]);
  }
  meta(): Promise<SecretMeta | undefined> {
    return Promise.resolve(undefined);
  }
}

function files(dir: string, keep: (name: string) => boolean): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "fixtures") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full, keep));
    else if (keep(name)) out.push(full);
  }
  return out;
}

const shipped = (name: string): boolean => (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) || name.endsWith(".md") || name.endsWith(".yaml");

type Place = { kind: "menu" | "label"; name: string };

export function placesIn(text: string, markdown: boolean): Place[] {
  const out: Place[] = [];
  // A name: a capitalised word and at most one more lower-case word ("Bảo trì", "Zalo"); whole words only.
  const word = "\\p{Lu}\\p{L}*(?: \\p{Ll}+)?";
  // "thư mục" is a folder, not a menu.
  const b = "(?<!\\p{L})(?<!thư )";
  const menu = [`Bảng điều khiển(?:,| →) (?:mục )?(${word})`, `${b}mục (${word}) của Bảng điều khiển`, `${b}ở mục (${word})`, `${b}trang (${word})`];
  for (const re of menu) for (const m of text.matchAll(new RegExp(re, "gu"))) out.push({ kind: "menu", name: m[1] as string });
  const verbs = `${b}(?:[Bb]ấm|[Nn]hấn|[Cc]họn|[Mm]ở|ô|[Pp]hần|nút)`;
  for (const m of text.matchAll(new RegExp(`${verbs} “([^”]+)”`, "gu"))) out.push({ kind: "label", name: m[1] as string });
  if (markdown) {
    for (const m of text.matchAll(new RegExp(`${b}(?:mục|trang) \\*\\*([^*]+)\\*\\*`, "gu"))) out.push({ kind: "menu", name: m[1] as string });
    for (const m of text.matchAll(new RegExp(`${verbs} \\*\\*([^*]+)\\*\\*`, "gu"))) out.push({ kind: "label", name: m[1] as string });
  }
  return out;
}

/**
 * The same for English texts (the English alerts and catalogue, docs/guides): "the dashboard, X", "under X" for a menu,
 * and a control in “X” or **X** after press, click, choose, open or tick.
 */
export function placesInEn(text: string, markdown: boolean): Place[] {
  const out: Place[] = [];
  const word = "\\p{Lu}\\p{L}*(?: \\p{Ll}+)?";
  for (const re of [`dashboard(?:,| →) (${word})`, `(?<!\\p{L})under (${word})`]) for (const m of text.matchAll(new RegExp(re, "gu"))) out.push({ kind: "menu", name: m[1] as string });
  const verbs = "(?<!\\p{L})(?:[Pp]ress|[Cc]lick|[Cc]hoose|[Oo]pen|[Tt]ick)";
  for (const m of text.matchAll(new RegExp(`${verbs} “([^”]+)”`, "gu"))) out.push({ kind: "label", name: m[1] as string });
  if (markdown) for (const m of text.matchAll(new RegExp(`${verbs} \\*\\*([^*]+)\\*\\*`, "gu"))) out.push({ kind: "label", name: m[1] as string });
  return out;
}

const textOf = (inner: string): string => inner.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

/** Menu items, headings, buttons, links, labels, folded lines and options of rendered pages. */
export function renderedLabels(html: string): { menu: string[]; labels: string[] } {
  const menu: string[] = [];
  const labels: string[] = [];
  for (const m of html.matchAll(/<nav[^>]*>([\s\S]*?)<\/nav>/g)) for (const a of (m[1] ?? "").matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g)) menu.push(textOf(a[1] ?? ""));
  for (const m of html.matchAll(/<(h2|h3)[^>]*>([\s\S]*?)<\/\1>/g)) menu.push(textOf(m[2] ?? ""));
  for (const m of html.matchAll(/<(button|summary|label|a|option|h2|h3|strong|th)[^>]*>([\s\S]*?)<\/\1>/g)) labels.push(textOf(m[2] ?? ""));
  return { menu, labels };
}

let tb: TestBot;
let srv: AdminServer;
let deps: AdminDeps;
const seen = { menu: new Set<string>(), labels: new Set<string>() };
const seenEn = { menu: new Set<string>(), labels: new Set<string>() };
/** Things the English guides and texts name that are not on the admin page. */
const OUTSIDE_EN = new Set(["Personal", "Extract All", "Extract All…", "Extract", "Linglot-CaiDat.zip", "Cai dat Linglot.cmd", "Cập nhật Linglot", "Báo lỗi cho Tri", "Bảng điều khiển Linglot", "More info", "Run anyway", "Yes", "Unblock", "OK", "Properties", "Apply", "Assets", "Time & language", "Sync now", "Settings → Time → Sync now", "Report a problem to Tri", "Linglot dashboard", "Update Linglot", "This PC", "File Explorer", "Downloads", "Recycle Bin", "GitHub"]);

function fetchPage(path: string, cookie: string, method = "GET", body = ""): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port: srv.port, path, method, headers: { host: `127.0.0.1:${srv.port}`, cookie, "content-type": "application/x-www-form-urlencoded" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", fail);
    req.end(body);
  });
}

beforeAll(async () => {
  tb = await createTestBot();
  deps = {
    bot: tb.bot, channel: tb.channel, secrets: new NoSecrets(), qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([]),
    backupNow: () => Promise.resolve({ file: "x", bytes: 1 }),
    restore: () => Promise.resolve(),
    move: () => Promise.resolve("x"),
  };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
  const signIn = await fetchPage(`/?t=${token}`, "");
  const base = (signIn.headers["set-cookie"] as string[]).map((c) => c.split(";")[0]).join("; ");
  const csrf = /lgl_csrf=([0-9a-f]+)/.exec(base)?.[1] ?? "";
  // Every page is read twice: in Vietnamese for the Vietnamese texts, in English for the English ones.
  const cookie = `${base}; lgl_lang=vi`;
  const cookieEn = `${base}; lgl_lang=en`;
  const into = (html: string, to: typeof seen): void => {
    const r = renderedLabels(html);
    for (const x of r.menu) to.menu.add(x);
    for (const x of r.labels) to.labels.add(x);
  };
  const collect = (html: string): void => into(html, seen);
  const fetchBoth = async (path: string, method = "GET", body = ""): Promise<void> => {
    collect((await fetchPage(path, cookie, method, body)).body);
    into((await fetchPage(path, cookieEn, method, body)).body, seenEn);
  };
  const form = (o: Record<string, string>): string => new URLSearchParams({ _csrf: csrf, ...o }).toString();

  // Every page in the states that show the most: a paused job, a support bundle, a stopped Zalo channel, confirmations.
  tb.bot.services.settings.setOverride("updates", "autoAt", "04:00", "admin-page", "thử");
  // The setup page before any control group is chosen (its group form).
  delete tb.bot.services.machine.controlGroupId;
  await fetchBoth("/thiet-lap");
  tb.bot.services.machine.controlGroupId = "control";
  tb.channel.members.set("control", [{ id: "u1", displayName: "Cô Lan", isSelf: false }]);
  const job = tb.bot.services.scheduler.list()[0]?.key;
  if (job) tb.bot.services.scheduler.pause(job, "Lỗi 3 lần liên tiếp");
  mkdirSync(join(tb.dir, "support"), { recursive: true });
  writeFileSync(join(tb.dir, "support", "linglot-bao-loi-20261218T020000.zip"), "x");
  tb.channel.takeover();
  tb.channel.takeover();
  for (const p of ["/", "/zalo", "/tinh-nang", "/cai-dat", "/bao-tri", "/dang-nhap", "/quen-mat-khau", "/thiet-lap"]) await fetchBoth(p);
  // Sending stopped: the status page offers to start it again.
  tb.bot.services.settings.setOverride("outbox", "paused", true, "admin-page", "thử");
  await fetchBoth("/");
  tb.bot.services.settings.setOverride("outbox", "paused", false, "admin-page", "thử");
  await fetchPage("/bao-tri/tu-cap-nhat", cookie, "POST", form({ auto: "off" }));
  await fetchBoth("/bao-tri");
  await fetchBoth("/bao-tri/cap-nhat", "POST", form({}));
  await fetchBoth("/bao-tri/quay-lai", "POST", form({}));
  await fetchBoth("/tinh-nang/doi-che-do", "POST", form({ feature: tb.bot.services.modes.list()[0]?.feature ?? "", mode: "auto" }));
  // The answer after a restore (its own page, it needs no database).
  mkdirSync(join(tb.dir, "backups"), { recursive: true });
  writeFileSync(join(tb.dir, "backups", "linglot-20261218-023000.tar.gz"), "x");
  await fetchBoth("/bao-tri/khoi-phuc", "POST", form({ file: "linglot-20261218-023000.tar.gz", typed: "KHOI PHUC" }));
  // The moved page (the bot has stopped).
  writeFileSync(join(tb.dir, "backups", "linglot-move-20261218T020000.lglbk"), "LGLBK1");
  await tb.bot.stop();
  writeFileSync(join(tb.dir, "MOVED.txt"), "x");
  await fetchBoth("/");
});

afterAll(async () => {
  await srv.close();
  await tb.close();
});

describe("places named in texts and guides exist on the admin page", () => {
  it("the scanner finds menus and labels (self-test)", () => {
    expect(placesIn("Hãy chọn ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”, rồi bấm “Lưu hai nhóm”.", false)).toEqual([
      { kind: "menu", name: "Cài đặt" },
      { kind: "label", name: "Nhóm điều khiển" },
      { kind: "label", name: "Lưu hai nhóm" },
    ]);
    expect(placesIn("Xem ở mục Bảo trì; mở trang Zalo rồi bấm **Đăng nhập lại**, phần **Tự cập nhật**.", true)).toEqual([
      { kind: "menu", name: "Bảo trì" },
      { kind: "menu", name: "Zalo rồi" },
      { kind: "label", name: "Đăng nhập lại" },
      { kind: "label", name: "Tự cập nhật" },
    ]);
    expect(renderedLabels('<nav><a href="/">Trạng thái</a></nav><h2>Sao lưu</h2><button type="submit" disabled>Lưu <b>khoá</b></button>')).toEqual({ menu: ["Trạng thái", "Sao lưu"], labels: ["Trạng thái", "Sao lưu", "Lưu khoá"] });
  });

  it("every named menu, heading and control is rendered by some page", () => {
    expect([...seen.menu]).toEqual(expect.arrayContaining(["Trạng thái", "Zalo", "Tính năng", "Cài đặt", "Bảo trì"]));
    // "trang Zalo rồi…" names the menu item "Zalo": the name may run on past it.
    const menuOk = (n: string): boolean => [...seen.menu, ...OUTSIDE].some((m) => n === m || n.startsWith(`${m} `));
    const labelOk = (n: string): boolean => OUTSIDE.has(n) || menuOk(n) || [...seen.labels].some((l) => l === n || l.startsWith(n));
    const sources = [
      ...["packages", "packs", "apps", "installer"].flatMap((d) => files(join(repo, d), shipped)).map((f) => ({ f, md: false })),
      ...files(join(repo, "docs", "huong-dan"), (n) => n.endsWith(".md")).map((f) => ({ f, md: true })),
    ];
    const wrong: string[] = [];
    let count = 0;
    for (const { f, md } of sources) {
      for (const p of placesIn(readFileSync(f, "utf8"), md)) {
        count++;
        if (!(p.kind === "menu" ? menuOk(p.name) : labelOk(p.name))) wrong.push(`${relative(repo, f)}: ${p.kind} “${p.name}”`);
      }
    }
    expect(count).toBeGreaterThan(50);
    expect(wrong).toEqual([]);
  });

  it("every menu and control named in English (texts, the catalogue, docs/guides) is rendered by some English page", () => {
    expect([...seenEn.menu]).toEqual(expect.arrayContaining(["Status", "Zalo", "Features", "Settings", "Maintenance"]));
    const menuOk = (n: string): boolean => [...seenEn.menu, ...OUTSIDE_EN].some((m) => n === m || n.startsWith(`${m} `));
    const labelOk = (n: string): boolean => OUTSIDE_EN.has(n) || menuOk(n) || [...seenEn.labels].some((l) => l === n || l.startsWith(n));
    const sources = [
      ...["packages", "packs", "apps", "installer"].flatMap((d) => files(join(repo, d), shipped)).map((f) => ({ f, md: false })),
      ...files(join(repo, "docs", "guides"), (n) => n.endsWith(".md")).map((f) => ({ f, md: true })),
    ];
    const wrong: string[] = [];
    let count = 0;
    for (const { f, md } of sources) {
      for (const p of placesInEn(readFileSync(f, "utf8"), md)) {
        count++;
        if (!(p.kind === "menu" ? menuOk(p.name) : labelOk(p.name))) wrong.push(`${relative(repo, f)}: ${p.kind} “${p.name}”`);
      }
    }
    expect(count).toBeGreaterThan(30);
    expect(wrong).toEqual([]);
  });
});
