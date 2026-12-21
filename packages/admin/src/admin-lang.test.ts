import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "@linglot/core";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "./index.js";
import type { T } from "./i18n.js";
import * as catalogue from "./strings.js";

/**
 * The admin page in its three languages. Every word of it comes from the catalogue (strings.ts): rendered in English,
 * no page may show a Vietnamese word other than the data it lists (group and person names, the bot's own reasons) and
 * the switch's own "Tiếng Việt" and "Song ngữ"; rendered in Vietnamese, none shows the English line; in Song ngữ both.
 */

const VI_LETTERS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;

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

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

let tb: TestBot;
let srv: AdminServer;
let base: string;
let csrf: string;
const pages = new Map<string, Map<string, string>>(); // lang -> what -> html

function fetchPage(path: string, cookie: string, method = "GET", body = ""): Promise<Res> {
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

const cookieFor = (lang: string): string => `${base}; lgl_lang=${lang}`;
const form = (o: Record<string, string>): string => new URLSearchParams({ _csrf: csrf, ...o }).toString();

/** What a person reads: the text between the tags and the attributes a browser shows or speaks. */
function visibleText(html: string): string {
  const attrs = [...html.matchAll(/\s(?:title|aria-label|alt|data-no-file|data-uploading|data-failed)="([^"]*)"/g)].map((m) => m[1]);
  const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]*>/g, " ");
  return `${text} ${attrs.join(" ")}`.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");
}

beforeAll(async () => {
  tb = await createTestBot();
  const deps: AdminDeps = {
    bot: tb.bot, channel: tb.channel, secrets: new NoSecrets(), qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([]),
    backupNow: () => Promise.resolve({ file: "x", bytes: 1 }),
    restore: () => Promise.resolve(),
    move: () => Promise.resolve("x"),
  };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
  const signIn = await fetchPage(`/?t=${token}`, "");
  base = (signIn.headers["set-cookie"] as string[]).map((c) => c.split(";")[0]).join("; ");
  csrf = /lgl_csrf=([0-9a-f]+)/.exec(base)?.[1] ?? "";

  // States that show the most: a paused job, a support bundle, a stopped Zalo channel, a stored override, an alert.
  tb.bot.services.machine.controlGroupId = "control";
  tb.channel.members.set("control", [{ id: "u1", displayName: "Lan", isSelf: false }]);
  const job = tb.bot.services.scheduler.list()[0]?.key;
  if (job) tb.bot.services.scheduler.pause(job, "Lỗi 3 lần liên tiếp");
  mkdirSync(join(tb.dir, "support"), { recursive: true });
  writeFileSync(join(tb.dir, "support", "linglot-bao-loi-20261218T020000.zip"), "x");
  tb.bot.services.settings.setOverride("updates", "autoAt", "04:00", "admin-page", "Sửa từ Bảng điều khiển");
  tb.bot.services.alerts.raise({ level: "warn", key: "k", titleVi: "Đồng hồ máy tính bị lệch", detailVi: "Chỉnh giờ.", titleEn: "The computer's clock is wrong", detailEn: "Fix the time." });
  tb.channel.takeover();
  tb.channel.takeover();

  for (const lang of ["vi", "en", "both"]) {
    const got = new Map<string, string>();
    const c = cookieFor(lang);
    for (const p of ["/", "/zalo", "/tinh-nang", "/cai-dat", "/bao-tri", "/dang-nhap", "/quen-mat-khau", "/thiet-lap"]) got.set(p, (await fetchPage(p, c)).body);
    got.set("confirm update", (await fetchPage("/bao-tri/cap-nhat", c, "POST", form({}))).body);
    got.set("confirm rollback", (await fetchPage("/bao-tri/quay-lai", c, "POST", form({}))).body);
    got.set("confirm auto", (await fetchPage("/tinh-nang/doi-che-do", c, "POST", form({ feature: tb.bot.services.modes.list()[0]?.feature ?? "", mode: "auto" }))).body);
    // A refused change leaves a flash message on the next page.
    await fetchPage("/cai-dat/sua", c, "POST", form({ scope: "outbox", path: "globalPerMinute", value: "7", typed: "" }));
    got.set("flash", (await fetchPage("/cai-dat", c)).body);
    got.set("not found", (await fetchPage("/khong-co", c)).body);
    pages.set(lang, got);
  }
});

afterAll(async () => {
  await srv.close();
  await tb.close();
});

/** Vietnamese the English page may show: data (names from the test bot, the bot's own Vietnamese reasons) and the switch. */
function leftoverVietnamese(text: string): string[] {
  // Setting values are data too: the persona's Vietnamese forms of address ("thầy cô", "gia đình", "thầy").
  const allowed = ["Tiếng Việt", "Song ngữ", "Lỗi 3 lần liên tiếp", "thầy cô", "gia đình", "thầy"];
  const groups = tb.bot.services.directory.activeGroups().map((g) => g.name);
  let rest = text;
  for (const a of [...allowed, ...groups]) rest = rest.split(a).join(" ");
  return rest.split(/(?<=[.!?:;)\]])\s+/u).filter((s) => VI_LETTERS.test(s)).map((s) => s.trim().slice(0, 120));
}

describe("the admin page in three languages", () => {
  it("in English, shows no Vietnamese word outside the data", () => {
    const found: string[] = [];
    for (const [what, html] of pages.get("en") ?? []) for (const s of leftoverVietnamese(visibleText(html))) found.push(`${what}: ${s}`);
    expect(found).toEqual([]);
    expect(pages.get("en")?.get("/")).toContain('<html lang="en">');
    expect(pages.get("en")?.get("/")).toContain("<strong>Zalo: disconnected</strong>");
  });

  it("in Vietnamese, shows no English line, and in Song ngữ shows Vietnamese first and English smaller under it", () => {
    for (const [what, html] of pages.get("vi") ?? []) expect(html, what).not.toContain('class="en"');
    const both = pages.get("both")?.get("/cai-dat") ?? "";
    expect(both).toContain('Lưu hai nhóm<span class="en" lang="en">Save both groups</span>');
    expect(both).toContain("Tiếng Việt và tiếng Anh / Vietnamese and English"); // the Song ngữ hint, as plain text
    expect(pages.get("both")?.get("/zalo")).toContain('Quét mã QR mới<span class="en" lang="en">Scan a new QR code</span>');
    expect(pages.get("vi")?.get("/zalo")).toContain("Quét mã QR mới</button>");
    expect(pages.get("en")?.get("/zalo")).toContain("Scan a new QR code</button>");
  });

  it("shows the switch Tiếng Việt · English · Song ngữ on every page, marking the current position", () => {
    for (const lang of ["vi", "en", "both"]) {
      const html = pages.get(lang)?.get("/bao-tri") ?? "";
      expect(html).toMatch(/Tiếng Việt<\/a> · <a[^>]*>English<\/a> · <a[^>]*>Song ngữ<\/a>/u);
      expect(html).toContain(`href="/ngon-ngu?l=${lang}&amp;back=%2Fbao-tri" aria-current="true"`);
    }
  });

  it("names the alert and the flash message in the page's language", () => {
    expect(pages.get("en")?.get("/bao-tri")).toContain("The computer&#39;s clock is wrong");
    expect(pages.get("vi")?.get("/bao-tri")).toContain("Đồng hồ máy tính bị lệch");
    expect(pages.get("en")?.get("flash")).toContain("the confirmation word CHANGE (or THAY DOI) was not typed");
    expect(pages.get("en")?.get("/cai-dat")).toContain("Type CHANGE (or THAY DOI) to confirm");
    expect(pages.get("vi")?.get("/cai-dat")).toContain("Gõ chữ THAY DOI (hoặc CHANGE) để xác nhận");
  });

  it("answers in plain text in the browser's language too", () => {
    expect(pages.get("en")?.get("not found")).toBe("There is no such page.\n");
    expect(pages.get("both")?.get("not found")).toBe("Không có trang này. / There is no such page.\n");
  });
});

describe("the language switch", () => {
  it("remembers the choice in a cookie and goes back to the page; it is not a setting and writes no audit row", async () => {
    const before = new AuditLog(tb.bot.services.db).list({ limit: 1000 }).length;
    const r = await fetchPage("/ngon-ngu?l=en&back=%2Fcai-dat", cookieFor("both"));
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/cai-dat");
    expect(String(r.headers["set-cookie"])).toMatch(/^lgl_lang=en; SameSite=Strict; Path=\/; Max-Age=\d+/);
    expect(new AuditLog(tb.bot.services.db).list({ limit: 1000 }).length).toBe(before);
    expect(tb.bot.services.settings.overrides().some((o) => o.scope.includes("lang"))).toBe(false);
  });

  it("goes back only to a page of the menu, and ignores an unknown language", async () => {
    const away = await fetchPage("/ngon-ngu?l=vi&back=%2F%2Fevil.example", cookieFor("both"));
    expect(away.headers.location).toBe("/");
    const odd = await fetchPage("/ngon-ngu?l=fr&back=%2Fzalo", cookieFor("both"));
    expect(odd.headers.location).toBe("/zalo");
    expect(odd.headers["set-cookie"]).toBeUndefined();
  });

  it("needs the access token like every page", async () => {
    expect((await fetchPage("/ngon-ngu?l=en&back=%2F", "")).status).toBe(401);
  });

  it("accepts the English confirmation word CHANGE like THAY DOI", async () => {
    const r = await fetchPage("/cai-dat/sua", cookieFor("en"), "POST", form({ scope: "outbox", path: "globalPerMinute", value: "7", typed: "change" }));
    expect(r.status).toBe(303);
    expect(tb.bot.services.settings.effective<{ globalPerMinute: number }>("outbox").globalPerMinute).toBe(7);
  });
});

describe("the catalogue", () => {
  /** Every constant text of the catalogue (functions are checked by rendering the pages). */
  function texts(o: unknown, path: string, out: [string, T][]): void {
    if (o === null || typeof o !== "object") return;
    const x = o as Record<string, unknown>;
    if (typeof x.vi === "string" && typeof x.en === "string") {
      out.push([path, x as T]);
      return;
    }
    for (const [k, v] of Object.entries(x)) texts(v, `${path}.${k}`, out);
  }

  it("has both languages for every text, and no Vietnamese in the English", () => {
    const all: [string, T][] = [];
    for (const [k, v] of Object.entries(catalogue)) texts(v, k, all);
    expect(all.length).toBeGreaterThan(200);
    const names = /Tiếng Việt|Song ngữ|tiếng Anh|cô Hà|DANH SÁCH|THAY DOI|KHOI PHUC|CHUYEN MAY/gu;
    for (const [path, x] of all) {
      if (path === "COMMON.levelWord.off") continue;
      expect(x.vi.trim(), path).not.toBe("");
      expect(x.en.trim(), path).not.toBe("");
      expect(VI_LETTERS.test(x.en.replace(names, "")), `${path}: ${x.en}`).toBe(false);
    }
  });
});

describe("round 1 fixes on the page", () => {
  it("names a change the dashboard made in the page's language, keeps bold values bold, and keeps a label with its sentence", () => {
    const en = pages.get("en")?.get("/cai-dat") ?? "";
    expect(en).toContain("Dashboard, ");
    expect(en).toContain("Changed from the dashboard");
    expect(pages.get("vi")?.get("/bao-tri")).toContain(">Tự cập nhật: đang bật<");
    expect(pages.get("en")?.get("/bao-tri")).toContain(">Automatic update: on<");
    expect(pages.get("both")?.get("/")).toMatch(/<div class="fix">Việc cần làm: [^<]+<span class="en" lang="en">What to do: /u);
    expect(pages.get("vi")?.get("/bao-tri")).toMatch(/<strong>Đồng hồ máy tính bị lệch<\/strong><br>Chỉnh giờ\./u);
  });

  it("goes back to the menu section of the page the switch was used on", async () => {
    const r = await fetchPage("/ngon-ngu?l=en&back=%2Fbao-tri%2Fcap-nhat", cookieFor("both"));
    expect(r.headers.location).toBe("/bao-tri");
    expect(pages.get("en")?.get("confirm update")).toContain("back=%2Fbao-tri\"");
  });

  it("shows a refused setting's reason in English on the English page", async () => {
    await fetchPage("/cai-dat/sua", cookieFor("en"), "POST", form({ scope: "outbox", path: "globalPerMinute", value: "0", typed: "change" }));
    const page = (await fetchPage("/cai-dat", cookieFor("en"))).body;
    expect(page).toContain("Invalid value 0 for setting");
    expect(leftoverVietnamese(visibleText(page))).toEqual([]);
  });
});
