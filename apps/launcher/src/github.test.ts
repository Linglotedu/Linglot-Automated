import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { downloadToFile, latestRelease, noteOf } from "./github.js";

const TOKEN = "ghp_secretTestToken123";
type Seen = { host: string; path: string; auth: string | undefined; accept: string | undefined };

let api: Server;
let files: Server;
let apiUrl: string;
let filesUrl: string;
let seen: Seen[];
let releases: unknown[];
let page2: unknown[];
let manifests: Map<string, unknown>;
let dir: string;

const listen = (s: Server, host?: string): Promise<number> =>
  new Promise((r) => s.listen(0, host, () => r((s.address() as { port: number }).port)));
const record = (req: IncomingMessage, host: string): void =>
  void seen.push({ host, path: req.url ?? "", auth: req.headers.authorization, accept: req.headers.accept });

function release(version: string, body: string, o: { draft?: boolean; prerelease?: boolean; tag?: string } = {}): unknown {
  const asset = (name: string) => ({ name, url: `${apiUrl}/repos/linglot/app/releases/assets/${encodeURIComponent(`${version}/${name}`)}` });
  return {
    tag_name: o.tag ?? `v${version}`, body, draft: o.draft ?? false, prerelease: o.prerelease ?? false,
    assets: [asset(`linglot-${version}-win-x64.zip`), asset(`linglot-${version}-win-x64.zip.sha256`), asset("manifest.json")],
  };
}
const manifest = (version: string, build: number) => ({ version, build, commit: "abc", node: "24.24.0", minLauncher: "1", createdAt: "2026-12-18T00:00:00Z" });

beforeEach(async () => {
  seen = [];
  releases = [];
  page2 = [];
  manifests = new Map();
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu thử nghiệm "));
  api = createServer((req, res) => {
    record(req, "api");
    const url = req.url ?? "";
    if (url === "/repos/linglot/app/releases?per_page=30") {
      const link = page2.length > 0 ? { link: `<${apiUrl}/repos/linglot/app/releases?per_page=30&page=2>; rel="next", <${apiUrl}/x>; rel="last"` } : {};
      res.writeHead(200, { "content-type": "application/json", ...link }).end(JSON.stringify(releases));
      return;
    }
    if (url === "/repos/linglot/app/releases?per_page=30&page=2") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(page2));
      return;
    }
    const m = /^\/repos\/linglot\/app\/releases\/assets\/(.+)$/.exec(url);
    if (m) {
      res.writeHead(302, { location: `${filesUrl}/dl/${m[1]}?sig=abc` }).end();
      return;
    }
    res.writeHead(404).end();
  });
  files = createServer((req, res) => {
    record(req, "files");
    const key = decodeURIComponent((req.url ?? "").replace(/^\/dl\//, "").replace(/\?.*$/, ""));
    const [version, name] = key.split("/");
    if (name === "manifest.json" && manifests.has(version!)) {
      res.writeHead(200).end(JSON.stringify(manifests.get(version!)));
      return;
    }
    res.writeHead(200).end(`content of ${key}`);
  });
  apiUrl = `http://127.0.0.1:${await listen(api, "127.0.0.1")}`;
  filesUrl = `http://localhost:${await listen(files)}`;
});
afterEach(async () => {
  await new Promise((r) => api.close(r));
  await new Promise((r) => files.close(r));
  rmSync(dir, { recursive: true, force: true });
});

describe("latestRelease", () => {
  it("picks the highest build, takes its manifest asset, and lists the notes of every newer release oldest first", async () => {
    releases = [
      release("2026.12.22-60", "Sửa lỗi gửi bài tập"),
      release("2026.12.25-70", "Bản thử", { prerelease: true }),
      release("2026.12.24-65", "Bản nháp", { draft: true }),
      release("2026.12.20-57", "Thêm nhắc học phí"),
      release("2026.12.21-58", "Thêm trang cài đặt"),
      release("2026.12.19-50", "Bản cũ"),
    ];
    manifests.set("2026.12.22-60", manifest("2026.12.22-60", 60));
    const r = await latestRelease({ repo: "linglot/app", apiBase: apiUrl, runningBuild: 50, origins: [filesUrl] });
    expect(r).toMatchObject({ version: "2026.12.22-60", build: 60, notesMd: "Sửa lỗi gửi bài tập", manifest: { build: 60, node: "24.24.0" } });
    expect(r!.notesVi).toEqual(["Bản 2026.12.20-57: Thêm nhắc học phí", "Bản 2026.12.21-58: Thêm trang cài đặt", "Bản 2026.12.22-60: Sửa lỗi gửi bài tập"]);
    expect(r!.assetUrl).toContain(encodeURIComponent("2026.12.22-60/linglot-2026.12.22-60-win-x64.zip"));
    expect(r!.shaUrl).toContain(".sha256");
    // Only the chosen release's manifest is fetched.
    expect(seen.filter((s) => s.path.includes("manifest.json")).length).toBe(2);
  });

  it("follows the next page while it can still hold releases newer than the running one", async () => {
    releases = [release("2026.12.22-60", "Mới nhất")];
    page2 = [release("2026.12.21-58", "Giữa"), release("2026.12.19-50", "Đang chạy")];
    manifests.set("2026.12.22-60", manifest("2026.12.22-60", 60));
    const r = await latestRelease({ repo: "linglot/app", apiBase: apiUrl, runningBuild: 50, origins: [filesUrl] });
    expect(r!.notesVi).toEqual(["Bản 2026.12.21-58: Giữa", "Bản 2026.12.22-60: Mới nhất"]);
    seen = [];
    await latestRelease({ repo: "linglot/app", apiBase: apiUrl, runningBuild: 60, origins: [filesUrl] });
    expect(seen.some((s) => s.path.includes("page=2"))).toBe(false);
  });

  it("refuses to follow an asset to a host that is not GitHub (or explicitly allowed)", async () => {
    releases = [release("2026.12.22-60", "x")];
    manifests.set("2026.12.22-60", manifest("2026.12.22-60", 60));
    await expect(latestRelease({ repo: "linglot/app", apiBase: apiUrl })).rejects.toThrow(/không thuộc GitHub/);
    expect(seen.some((s) => s.host === "files")).toBe(false);
    await expect(downloadToFile(`${filesUrl}/dl/x`, join(dir, "x.part"), {})).rejects.toThrow(/không thuộc GitHub/);
  });

  it("returns null when there is no release", async () => {
    expect(await latestRelease({ repo: "linglot/app", apiBase: apiUrl, origins: [filesUrl] })).toBeNull();
  });

  it("refuses a manifest that disagrees with the release", async () => {
    releases = [release("2026.12.22-60", "x")];
    manifests.set("2026.12.22-60", manifest("2026.12.22-61", 60));
    await expect(latestRelease({ repo: "linglot/app", apiBase: apiUrl, origins: [filesUrl] })).rejects.toThrow(/manifest/);
  });

  it("sends the token to the API only: not to the host the asset redirects to", async () => {
    releases = [release("2026.12.22-60", "x")];
    manifests.set("2026.12.22-60", manifest("2026.12.22-60", 60));
    const r = await latestRelease({ repo: "linglot/app", apiBase: apiUrl, token: TOKEN, origins: [filesUrl] });
    await downloadToFile(r!.assetUrl, join(dir, "bundle.zip.part"), { token: TOKEN, origins: [apiUrl, filesUrl] });
    expect(readFileSync(join(dir, "bundle.zip.part"), "utf8")).toBe("content of 2026.12.22-60/linglot-2026.12.22-60-win-x64.zip");
    const apiSeen = seen.filter((s) => s.host === "api");
    const fileSeen = seen.filter((s) => s.host === "files");
    expect(apiSeen.length).toBeGreaterThan(0);
    expect(apiSeen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(fileSeen.length).toBe(2);
    expect(fileSeen.every((s) => s.auth === undefined)).toBe(true);
    expect(apiSeen.filter((s) => s.path.includes("/assets/")).every((s) => s.accept === "application/octet-stream")).toBe(true);
  });

  it("sends no Authorization header for a public repository (no token)", async () => {
    await latestRelease({ repo: "linglot/app", apiBase: apiUrl, origins: [filesUrl] });
    expect(seen.every((s) => s.auth === undefined)).toBe(true);
  });

  it("rejects a repository name that is not owner/name", async () => {
    await expect(latestRelease({ repo: "../../etc", apiBase: apiUrl, origins: [filesUrl] })).rejects.toThrow(/repository owner\/name/);
  });
});

describe("noteOf (one update note)", () => {
  it("keeps <!-- vi --> on its own first line, with Bản <v>: on the next", () => {
    expect(noteOf("2026.12.20-7", "<!-- vi -->\n## Sửa lỗi\n\nSửa A.\n<!-- en -->\n## Fixes\n\nFixed A.\n")).toBe(
      "<!-- vi -->\nBản 2026.12.20-7:\n## Sửa lỗi\n\nSửa A.\n<!-- en -->\n## Fixes\n\nFixed A.\n",
    );
  });
  it("leaves a body without markers as before", () => {
    expect(noteOf("1", "Sửa A.")).toBe("Bản 1: Sửa A.");
    expect(noteOf("1", undefined)).toBe("Bản 1");
  });
});

describe("noteOf finds the marker as the dashboard parser does", () => {
  it("accepts spaces, a CR or a BOM around the marker and keeps lines before it", () => {
    expect(noteOf("7", "\uFEFF<!-- vi --> \r\nSửa lỗi.\r\n<!-- en -->\r\nFix.")).toBe("<!-- vi -->\nBản 7:\nSửa lỗi.\n<!-- en -->\nFix.");
    expect(noteOf("7", "Cần khởi động lại máy.\n\n<!-- vi -->\nSửa lỗi.\n<!-- en -->\nFix.")).toBe("Cần khởi động lại máy.\n\n<!-- vi -->\nBản 7:\nSửa lỗi.\n<!-- en -->\nFix.");
  });
});
