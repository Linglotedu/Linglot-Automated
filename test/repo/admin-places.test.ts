import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Alerts, bot replies and admin texts tell people where to click. Every place they name must exist on the admin page:
 * - "Bảng điều khiển, mục X" / "Bảng điều khiển → X" / "mục X của Bảng điều khiển": X is a menu item (layout.ts NAV);
 * - "bấm “X”", "ô “X”", "phần “X”": X is a button, field or heading the admin page really shows (its source holds
 *   the words outside of such a quotation).
 * Scanned: shipped sources (.ts, not tests), templates and defaults of packages/, packs/, apps/ and installer/.
 */
const repo = resolve(import.meta.dirname, "..", "..");
const ADMIN_SRC = join(repo, "packages", "admin", "src");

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
const sources = ["packages", "packs", "apps", "installer"].flatMap((d) => files(join(repo, d), shipped));

const nav = [...readFileSync(join(ADMIN_SRC, "layout.ts"), "utf8").matchAll(/labelVi: "([^"]+)"/gu)].map((m) => m[1] as string);
/** What the admin page shows, without its own “…” quotations (which name places rather than show them). */
const adminShows = files(ADMIN_SRC, shipped).map((f) => readFileSync(f, "utf8").replace(/“[^”]*”/gu, "")).join("\n");

type Place = { file: string; kind: "menu" | "label"; name: string };

export function placesIn(text: string): { kind: "menu" | "label"; name: string }[] {
  const out: { kind: "menu" | "label"; name: string }[] = [];
  const word = "\\p{Lu}[\\p{Ll}]*(?: \\p{Ll}+)?";
  for (const m of text.matchAll(new RegExp(`Bảng điều khiển(?:,| →) (?:mục )?(${word})`, "gu"))) out.push({ kind: "menu", name: m[1] as string });
  for (const m of text.matchAll(new RegExp(`mục (${word}) của Bảng điều khiển`, "gu"))) out.push({ kind: "menu", name: m[1] as string });
  for (const m of text.matchAll(/(?:[Bb]ấm|ô|phần) “([^”]+)”/gu)) out.push({ kind: "label", name: m[1] as string });
  return out;
}

const menuOk = (name: string): boolean => nav.some((n) => name === n || name.startsWith(`${n} `));

describe("texts that name a place on the admin page", () => {
  it("finds the menu and the quoted labels (self-test of the scanner)", () => {
    expect(placesIn("Hãy chọn ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”, rồi bấm “Lưu hai nhóm”.")).toEqual([
      { kind: "menu", name: "Cài đặt" },
      { kind: "label", name: "Nhóm điều khiển" },
      { kind: "label", name: "Lưu hai nhóm" },
    ]);
    expect(placesIn("Nhập ở mục “Cài đặt” của Bảng điều khiển; xem Bảng điều khiển → Bảo trì.")).toEqual([{ kind: "menu", name: "Bảo trì" }]);
    expect(menuOk("Zalo")).toBe(true);
    expect(menuOk("Phòng họp")).toBe(false);
  });

  it("every named menu item and label exists", () => {
    expect(nav).toEqual(["Trạng thái", "Zalo", "Tính năng", "Cài đặt", "Bảo trì"]);
    const wrong: Place[] = [];
    let seen = 0;
    for (const file of sources) {
      for (const p of placesIn(readFileSync(file, "utf8"))) {
        seen++;
        const ok = p.kind === "menu" ? menuOk(p.name) : adminShows.includes(p.name);
        if (!ok) wrong.push({ file: relative(repo, file), ...p });
      }
    }
    expect(seen).toBeGreaterThan(10);
    expect(wrong).toEqual([]);
  });
});
