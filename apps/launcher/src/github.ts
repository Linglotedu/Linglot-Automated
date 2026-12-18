import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseManifest, type ReleaseManifest } from "./manifest.js";

/** Where releases come from: GitHub Releases of `machine.releaseRepo` (or a local fake server in tests). */
export type GithubOptions = {
  /** `owner/name`. */
  repo: string;
  /** For a private repository: sent as `Authorization: Bearer`, only to the API host. */
  token?: string;
  fetchImpl?: typeof fetch;
  /** Default `https://api.github.com`. */
  apiBase?: string;
  /** The running version's build: `notesVi` lists only releases above it. */
  runningBuild?: number;
  /** Origins allowed besides GitHub's own and the API base (fake servers in tests). */
  origins?: string[];
};

export type LatestRelease = {
  version: string;
  build: number;
  /** The newest release's own notes (its body). */
  notesMd: string;
  /** "Bản <version>: <notes>" for every release newer than `runningBuild`, oldest first. */
  notesVi: string[];
  /** API asset URLs (download with `Accept: application/octet-stream`). */
  assetUrl: string;
  shaUrl: string;
  manifest: ReleaseManifest;
};

type GhAsset = { name?: unknown; url?: unknown };
type GhRelease = { tag_name?: unknown; body?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };

const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const API_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const MAX_REDIRECTS = 5;

/** Token, fetch and extra allowed origins (the API base when it is not api.github.com; fake servers in tests). */
export type Http = { token?: string; fetchImpl?: typeof fetch; origins?: string[] };

/** The only places release files are fetched from (GitHub's API, its site, and its asset storage hosts). */
export const GITHUB_ORIGINS = ["https://api.github.com", "https://github.com", "https://objects.githubusercontent.com", "https://release-assets.githubusercontent.com"];
const MAX_PAGES = 5;

const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
};

/** Host and path only: never the query (signed download URLs) and never a header. */
const where = (url: string): string => {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return "(bad URL)";
  }
};

/**
 * GET with redirects followed by hand, so the token goes only to the host it was meant for: after a redirect to
 * another origin (GitHub's asset storage) the Authorization header is dropped for good.
 */
export async function githubGet(url: string, o: Http & { accept: string; timeoutMs?: number }): Promise<Response> {
  const doFetch = o.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(o.timeoutMs ?? API_TIMEOUT_MS);
  const allowed = new Set([...GITHUB_ORIGINS, ...(o.origins ?? [])]);
  let current = url;
  let token = o.token;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowed.has(originOf(current))) throw new Error(`Địa chỉ tải không thuộc GitHub, không tải (${where(current)})`);
    const headers: Record<string, string> = { accept: o.accept, "user-agent": "linglot-launcher", "x-github-api-version": "2022-11-28" };
    if (token !== undefined) headers.authorization = `Bearer ${token}`;
    const res = await doFetch(current, { headers, redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new Error(`GitHub chuyển hướng mà không nói tới đâu (${where(current)})`);
      const next = new URL(location, current);
      if (next.origin !== new URL(current).origin) token = undefined;
      current = next.href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`GitHub trả lời mã ${res.status} (${where(current)})`);
    }
    return res;
  }
  throw new Error(`GitHub chuyển hướng quá nhiều lần (${where(url)})`);
}

async function getJson(url: string, o: Http, accept: string): Promise<unknown> {
  const res = await githubGet(url, { ...o, accept });
  return await res.json();
}

/** Downloads a release asset to `dest` (streamed). */
export async function downloadToFile(url: string, dest: string, o: Http): Promise<void> {
  const res = await githubGet(url, { ...o, accept: "application/octet-stream", timeoutMs: DOWNLOAD_TIMEOUT_MS });
  if (!res.body) throw new Error(`Tệp tải về rỗng (${where(url)})`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

/** A release asset as text (the `.sha256` file). */
export async function downloadText(url: string, o: Http): Promise<string> {
  const res = await githubGet(url, { ...o, accept: "application/octet-stream" });
  return res.text();
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** The build a release tag names (`v2026.12.20-57` → 57: the version is `YYYY.M.D-<run_number>` and build = run_number). */
const buildFromVersion = (version: string): number | undefined => {
  const m = /-(\d+)$/.exec(version);
  return m ? Number(m[1]) : undefined;
};

type Candidate = { version: string; build: number | undefined; body: string; zip: string; sha: string; manifest: string };

function candidate(r: GhRelease): Candidate | undefined {
  if (r.draft === true || r.prerelease === true || typeof r.tag_name !== "string" || !Array.isArray(r.assets)) return undefined;
  const version = r.tag_name.replace(/^v/, "");
  if (!VERSION.test(version)) return undefined;
  const zipName = `linglot-${version}-win-x64.zip`;
  const url = (name: string): string | undefined => {
    const a = (r.assets as GhAsset[]).find((x) => x.name === name);
    return typeof a?.url === "string" ? a.url : undefined;
  };
  const zip = url(zipName);
  const sha = url(`${zipName}.sha256`);
  const manifest = url("manifest.json");
  if (!zip || !sha || !manifest) return undefined;
  return { version, build: buildFromVersion(version), body: typeof r.body === "string" ? r.body.trim() : "", zip, sha, manifest };
}

/**
 * The newest published release (highest build), with notes for every release newer than `runningBuild`. Lists
 * `GET /repos/{repo}/releases?per_page=30` (and its next pages while needed, at most 5); a release's build is read from its tag (`…-<build>`), or from its
 * `manifest.json` asset when the tag does not say. The chosen release's `manifest.json` asset is always fetched and
 * must agree with the tag. Null when there is no usable release.
 */
export async function latestRelease(o: GithubOptions): Promise<LatestRelease | null> {
  if (!REPO.test(o.repo)) throw new Error(`Tên kho GitHub không hợp lệ (cần dạng chủ/tên, repository owner/name): ${o.repo}`);
  const base = (o.apiBase ?? "https://api.github.com").replace(/\/$/, "");
  const http: Http = {
    ...(o.token !== undefined ? { token: o.token } : {}), ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
    origins: [originOf(base), ...(o.origins ?? [])],
  };
  // Newest first, 30 a page; further pages (Link: rel="next", at most 5) only while they can still hold newer releases.
  const found: Candidate[] = [];
  let next: string | undefined = `${base}/repos/${o.repo}/releases?per_page=30`;
  for (let page = 0; next !== undefined && page < MAX_PAGES; page++) {
    const res = await githubGet(next, { ...http, accept: "application/vnd.github+json" });
    const list: unknown = await res.json();
    if (!Array.isArray(list)) throw new Error("Danh sách bản phát hành của GitHub không đọc được");
    const cands = (list as GhRelease[]).map(candidate).filter((c): c is Candidate => c !== undefined);
    found.push(...cands);
    const reachedRunning = o.runningBuild !== undefined && cands.some((c) => c.build !== undefined && c.build <= o.runningBuild!);
    next = reachedRunning ? undefined : /<([^>]+)>\s*;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1];
  }
  const manifestOf = async (c: Candidate): Promise<ReleaseManifest> => parseManifest(await getJson(c.manifest, http, "application/octet-stream"), `manifest.json of ${c.version}`);
  for (const c of found) {
    if (c.build !== undefined) continue;
    try {
      c.build = (await manifestOf(c)).build;
    } catch {
      // a release whose build cannot be told is left out
    }
  }
  const usable = found.filter((c): c is Candidate & { build: number } => c.build !== undefined).sort((a, b) => a.build - b.build);
  const top = usable[usable.length - 1];
  if (!top) return null;
  const manifest = await manifestOf(top);
  if (manifest.version !== top.version || manifest.build !== top.build) {
    throw new Error(`manifest.json của bản ${top.version} ghi ${manifest.version} (build ${manifest.build}), không khớp`);
  }
  const newer = usable.filter((c) => o.runningBuild === undefined || c.build > o.runningBuild);
  return {
    version: top.version, build: top.build, notesMd: top.body,
    notesVi: newer.map((c) => noteOf(c.version, c.body)),
    assetUrl: top.zip, shaUrl: top.sha, manifest,
  };
}

/**
 * One update note: "Bản <v>: <body>". A body split into languages has a `<!-- vi -->` line (the first line whose trimmed
 * text is the marker, the same rule as the dashboard's parser in packages/core/src/i18n/notes.ts); that line stays on
 * its own with "Bản <v>:" on the next line, and any lines before it (a preface added on GitHub) are kept.
 */
export function noteOf(version: string, body: string | undefined): string {
  if (!body) return `Bản ${version}`;
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === "<!-- vi -->");
  if (at < 0) return `Bản ${version}: ${body}`;
  return [...lines.slice(0, at), "<!-- vi -->", `Bản ${version}:`, ...lines.slice(at + 1)].join("\n");
}

/** The release functions the updater uses, bound to one repository. The token is read for each call (it may change). */
export type ReleaseSource = {
  release(runningBuild: number): Promise<LatestRelease | null>;
  download(url: string, dest: string): Promise<void>;
  fetchText(url: string): Promise<string>;
};

export function githubReleaseSource(o: { repo: string; getToken: () => Promise<string | undefined>; fetchImpl?: typeof fetch; apiBase?: string; origins?: string[] }): ReleaseSource {
  const origins = [...(o.apiBase ? [originOf(o.apiBase)] : []), ...(o.origins ?? [])];
  const http = async (): Promise<Http> => {
    let token: string | undefined;
    try {
      token = await o.getToken();
    } catch {
      // no readable token: try without (a public repository needs none)
    }
    return { ...(token ? { token } : {}), ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}), origins };
  };
  return {
    release: async (runningBuild) => latestRelease({ repo: o.repo, runningBuild, ...(o.apiBase ? { apiBase: o.apiBase } : {}), ...(await http()) }),
    download: async (url, dest) => downloadToFile(url, dest, await http()),
    fetchText: async (url) => downloadText(url, await http()),
  };
}
