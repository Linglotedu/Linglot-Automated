import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CsvRoster, GoogleSheetRoster, parseCsv, RosterNotConfigured } from "../../src/roster/sheet-source.js";

describe("parseCsv", () => {
  it("handles quotes, commas, doubled quotes and CRLF", () => {
    expect(parseCsv('a,"b,c",d\r\n"x ""y""",,z\n')).toEqual([["a", "b,c", "d"], ['x "y"', "", "z"]]);
  });
});

describe("CsvRoster", () => {
  it("reads a class's csv and reports a class without one as not configured", async () => {
    const r = new CsvRoster({ "B2.2": "STT,Họ tên\n1,Na Uy\n2,Minh Hiền\n" });
    expect(await r.read("B2.2")).toEqual([{ name: "Na Uy", row: 2 }, { name: "Minh Hiền", row: 3 }]);
    await expect(r.read("B2.3")).rejects.toBeInstanceOf(RosterNotConfigured);
  });
});

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const saJson = JSON.stringify({ client_email: "bot@invented.iam.example", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });

type Call = { url: string; init?: RequestInit };

function fakeGoogle(opts: { tabs?: string[]; expiresIn?: number; tokenStatus?: number } = {}) {
  const calls: Call[] = [];
  let tokens = 0;
  const f = ((url: string, init?: RequestInit) => {
    calls.push({ url, ...(init ? { init } : {}) });
    const json = (body: unknown, status = 200): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
    if (url === "https://oauth2.googleapis.com/token") {
      if (opts.tokenStatus) return json({}, opts.tokenStatus);
      return json({ access_token: `tok-${++tokens}`, expires_in: opts.expiresIn ?? 3600 });
    }
    if (url.includes("fields=sheets.properties.title")) return json({ sheets: (opts.tabs ?? ["Lịch", "DANH SÁCH"]).map((title) => ({ properties: { title } })) });
    if (url.includes("/values/")) return json({ values: [["STT", "Họ tên"], ["1", "Na Uy"], ["2", "Minh Hiền"]] });
    return json({}, 404);
  }) as unknown as typeof fetch;
  return { f, calls, tokens: () => tokens };
}

describe("GoogleSheetRoster", () => {
  const make = (g: ReturnType<typeof fakeGoogle>, over: Partial<ConstructorParameters<typeof GoogleSheetRoster>[0]> = {}, now = { t: Date.parse("2026-12-21T00:00:00Z") }) =>
    new GoogleSheetRoster({ serviceAccountJson: () => Promise.resolve(saJson), sheets: () => ({ "B2.2": "sheet-id-1" }), fetch: g.f, now: () => now.t, ...over });

  it("signs an RS256 JWT, finds the DANH SÁCH tab and parses it", async () => {
    const g = fakeGoogle();
    expect(await make(g).read("B2.2")).toEqual([{ name: "Na Uy", row: 2 }, { name: "Minh Hiền", row: 3 }]);
    const tokenCall = g.calls[0] as Call;
    const body = new URLSearchParams(tokenCall.init?.body as string);
    expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [h, c, s] = (body.get("assertion") as string).split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(c, "base64url").toString()) as Record<string, unknown>;
    expect(claims).toMatchObject({ iss: "bot@invented.iam.example", scope: "https://www.googleapis.com/auth/spreadsheets.readonly", aud: "https://oauth2.googleapis.com/token" });
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
    expect(g.calls[1]?.url).toBe("https://sheets.googleapis.com/v4/spreadsheets/sheet-id-1?fields=sheets.properties.title");
    expect((g.calls[1]?.init?.headers as Record<string, string>).authorization).toBe("Bearer tok-1");
    expect(g.calls[2]?.url).toContain("/values/'DANH%20S%C3%81CH'?");
  });

  it("keeps the access token until 60 s before it expires", async () => {
    const g = fakeGoogle({ expiresIn: 3600 });
    const now = { t: Date.parse("2026-12-21T00:00:00Z") };
    const r = make(g, {}, now);
    await r.read("B2.2");
    now.t += 3600_000 - 61_000;
    await r.read("B2.2");
    expect(g.tokens()).toBe(1);
    now.t += 2_000;
    await r.read("B2.2");
    expect(g.tokens()).toBe(2);
  });

  it("does nothing, and says so in Vietnamese, without the key or a sheet for the class", async () => {
    const g = fakeGoogle();
    await expect(make(g, { serviceAccountJson: () => Promise.resolve(undefined) }).read("B2.2")).rejects.toThrow(/Chưa cấu hình khóa Google/);
    await expect(make(g).read("B2.3")).rejects.toThrow(/chưa có liên kết bảng tính/);
    await expect(make(g, { serviceAccountJson: () => Promise.resolve("not json") }).read("B2.2")).rejects.toBeInstanceOf(RosterNotConfigured);
    expect(g.calls).toEqual([]);
  });

  it("fails clearly when Google refuses the key or the tab is missing", async () => {
    await expect(make(fakeGoogle({ tokenStatus: 400 })).read("B2.2")).rejects.toThrow(/Google từ chối/);
    await expect(make(fakeGoogle({ tabs: ["Lịch"] })).read("B2.2")).rejects.toThrow(/không có tab "DANH SÁCH"/);
  });

  it("finds the tab by its folded title", async () => {
    expect(await make(fakeGoogle({ tabs: ["danh sach lop"] })).read("B2.2")).toHaveLength(2);
  });
});
