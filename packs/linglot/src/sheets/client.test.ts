import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { a1Of, columnLetters, GoogleSheetsClient, parseA1 } from "./client.js";
import { GoogleAuth, RosterNotConfigured, SHEETS_SCOPE } from "./google-auth.js";

type Call = { url: string; method: string; body?: unknown };

function fakeGoogle(values: unknown[][] = [], updatedRange: string | null = "'THỐNG KÊ BÀI TẬP'!A5:B6", grid: object[] = []) {
  const calls: Call[] = [];
  const f = ((url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", ...(typeof init?.body === "string" && url.includes("sheets.googleapis") ? { body: JSON.parse(init.body) as unknown } : {}) });
    const json = (body: unknown): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    if (url === "https://oauth2.googleapis.com/token") return json({ access_token: "tok-1", expires_in: 3600 });
    if (url.includes("?fields=sheets.properties")) return json({ sheets: [{ properties: { title: "DANH SÁCH B2.2", sheetId: 0 } }, { properties: { title: "THỐNG KÊ BÀI TẬP", sheetId: 77 } }] });
    if (url.includes("merges")) return json({ sheets: grid });
    if (url.includes(":append")) return json(updatedRange === null ? {} : { updates: { updatedRange } });
    if (url.includes("/values/")) return json({ values });
    return json({});
  }) as unknown as typeof fetch;
  return { f, calls: () => calls.filter((c) => !c.url.includes("oauth2")) };
}

const client = (g: ReturnType<typeof fakeGoogle>) => new GoogleSheetsClient({ token: () => Promise.resolve("tok-1"), fetch: g.f });

describe("A1 helpers", () => {
  it("convert both ways", () => {
    expect(columnLetters(1)).toBe("A");
    expect(columnLetters(26)).toBe("Z");
    expect(columnLetters(27)).toBe("AA");
    expect(a1Of(11, 2)).toBe("B11");
    expect(parseA1("AB12")).toEqual({ row: 12, col: 28 });
    expect(() => parseA1("12B")).toThrow();
  });
});

describe("GoogleSheetsClient", () => {
  it("lists tabs and reads a tab unformatted, numbers as text", async () => {
    const g = fakeGoogle([["Phạm Minh Hiền", 9.5, true]]);
    const c = client(g);
    expect(await c.tabs("sheet-b2-2")).toEqual(["DANH SÁCH B2.2", "THỐNG KÊ BÀI TẬP"]);
    expect(await c.read("sheet-b2-2", "THỐNG KÊ BÀI TẬP")).toEqual([["Phạm Minh Hiền", "9.5", "true"]]);
    expect(g.calls()[1]?.url).toBe(`https://sheets.googleapis.com/v4/spreadsheets/sheet-b2-2/values/${encodeURIComponent("'THỐNG KÊ BÀI TẬP'")}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`);
  });

  it("moves rows, adds empty ones and sets cells in one request, counting as Google does", async () => {
    const g = fakeGoogle();
    await client(g).arrange("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [{ op: "insert", row: 9, count: 5 }, { op: "insert", row: 7, count: 1, like: true }, { op: "move", row: 4, to: 12 }, { op: "move", row: 12, to: 6 }, { op: "set", a1: "B12", value: "x" }, { op: "set", a1: "A4", value: 1 }]);
    const sent = g.calls().filter((c) => c.method === "POST");
    expect(sent).toHaveLength(1);
    const rows = (startIndex: number, endIndex: number): object => ({ sheetId: 77, dimension: "ROWS", startIndex, endIndex });
    expect((sent[0]?.body as { requests: object[] }).requests).toMatchObject([
      { insertDimension: { range: rows(8, 13), inheritFromBefore: true } },
      { updateCells: { range: { startRowIndex: 8, endRowIndex: 13 } } },
      { insertDimension: { range: rows(6, 7) } },
      { copyPaste: { source: { startRowIndex: 5, endRowIndex: 6 }, destination: { startRowIndex: 6, endRowIndex: 7 }, pasteType: "PASTE_FORMAT" } },
      { copyPaste: { source: { startRowIndex: 5, endRowIndex: 6 }, pasteType: "PASTE_DATA_VALIDATION" } },
      { moveDimension: { source: rows(3, 4), destinationIndex: 12 } },
      { moveDimension: { source: rows(11, 12), destinationIndex: 5 } },
      { updateCells: { rows: [{ values: [{ userEnteredValue: { stringValue: "x" } }] }] } },
      { updateCells: { rows: [{ values: [{ userEnteredValue: { numberValue: 1 } }] }] } },
    ]);
  });

  const cellAt = (row: number, col: number, toRow = row, toCol = col): object => ({ sheetId: 77, startRowIndex: row - 1, endRowIndex: toRow, startColumnIndex: col - 1, endColumnIndex: toCol });

  it("writes text as text and numbers as numbers with the 0.0# format, in one request", async () => {
    const g = fakeGoogle();
    await client(g).write("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [
      { a1: "A2", value: "9.5" },
      { a1: "B2", value: 9.5 },
    ]);
    const [meta, sent, ...more] = g.calls();
    expect(meta?.url).toContain("fields=sheets.properties(title,sheetId)");
    expect(more).toEqual([]);
    expect(sent).toEqual({
      url: "https://sheets.googleapis.com/v4/spreadsheets/sheet-b2-2:batchUpdate",
      method: "POST",
      body: {
        requests: [
          { updateCells: { range: cellAt(2, 1), rows: [{ values: [{ userEnteredValue: { stringValue: "9.5" } }] }], fields: "userEnteredValue" } },
          { updateCells: { range: cellAt(2, 2), rows: [{ values: [{ userEnteredValue: { numberValue: 9.5 }, userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "0.0#" } } }] }], fields: "userEnteredValue,userEnteredFormat.numberFormat" } },
        ],
      },
    });
  });

  it("tells which cells of a tab are joined over several rows", async () => {
    const at = (startRowIndex: number, endRowIndex: number, startColumnIndex: number, endColumnIndex: number): object => ({ sheetId: 77, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex });
    const g = fakeGoogle([], null, [{ properties: { title: "KẾ HOẠCH", sheetId: 5 }, merges: [at(279, 283, 2, 3), at(270, 271, 1, 3)] }, { properties: { title: "GV CHÍNH", sheetId: 6 } }]);
    const c = client(g);
    expect([...(await c.joined("sheet-b2-2"))]).toEqual([["KẾ HOẠCH", [{ row: 279, col: 2, rows: 4 }]], ["GV CHÍNH", []]]);
    expect(await c.tabId("sheet-b2-2", "GV CHÍNH")).toBe(6);
    expect(g.calls()).toHaveLength(1);
  });

  it("never parts joined cells that begin before or above the new week", async () => {
    const joined = (startRowIndex: number, startColumnIndex: number, endRowIndex: number, endColumnIndex: number): object => ({ sheetId: 77, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex });
    const g = fakeGoogle([], null, [{ properties: { sheetId: 77, gridProperties: { columnCount: 20 } }, merges: [joined(1, 5, 2, 10), joined(0, 9, 3, 10)] }]);
    await client(g).write("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [], [{ from: "C2", to: "I2:K2", merge: true }]);
    expect(JSON.stringify(g.calls())).toContain("mergeCells");
    expect(JSON.stringify(g.calls())).not.toContain("unmergeCells");
  });

  it("copies looks and dropdowns first, never a value: makes room to the right, parts what was joined there, joins the header", async () => {
    const g = fakeGoogle([], null, [{ properties: { sheetId: 0 } }, { properties: { sheetId: 77, gridProperties: { columnCount: 9 } }, merges: [{ sheetId: 77, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 8, endColumnIndex: 9 }, { sheetId: 77, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 2 }] }]);
    await client(g).write("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [{ a1: "I3", value: 8, like: "C4" }], [{ from: "C1", to: "I1:K1", merge: true }]);
    const sent = g.calls().filter((c) => c.method === "POST");
    expect(sent).toHaveLength(1);
    const paste = (source: object, destination: object): object[] => ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].map((pasteType) => ({ copyPaste: { source, destination, pasteType } }));
    expect((sent[0]?.body as { requests: object[] }).requests).toEqual([
      { appendDimension: { sheetId: 77, dimension: "COLUMNS", length: 2 } },
      { unmergeCells: { range: cellAt(1, 9) } },
      ...paste(cellAt(1, 3), cellAt(1, 9, 1, 11)),
      { mergeCells: { range: cellAt(1, 9, 1, 11), mergeType: "MERGE_ALL" } },
      ...paste(cellAt(4, 3), cellAt(3, 9)),
      { updateCells: { range: cellAt(3, 9), rows: [{ values: [{ userEnteredValue: { numberValue: 8 } }] }], fields: "userEnteredValue" } },
    ]);
  });

  it("appends below the last used row with INSERT_ROWS, then formats the numbers", async () => {
    const g = fakeGoogle([["Họ tên", "Workbook"], ["Na Uy", "8"], [], ["  "]]);
    const out = await client(g).append("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [["THỐNG KÊ TUẦN 12"], ["Na Uy", 9.5]]);
    // "  " is not empty: the last used row is 4, so the rows go from row 5.
    expect(out).toEqual({ firstRow: 5 });
    const append = g.calls().find((c) => c.url.includes(":append"));
    expect(append?.url).toBe(`https://sheets.googleapis.com/v4/spreadsheets/sheet-b2-2/values/${encodeURIComponent("'THỐNG KÊ BÀI TẬP'!A5")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`);
    expect(append?.body).toEqual({ majorDimension: "ROWS", values: [["THỐNG KÊ TUẦN 12"], ["Na Uy", ""]] });
    const fmt = g.calls().at(-1)?.body as { requests: { updateCells: { range: unknown } }[] };
    expect(fmt.requests.map((r) => r.updateCells.range)).toEqual([{ sheetId: 77, startRowIndex: 5, endRowIndex: 6, startColumnIndex: 1, endColumnIndex: 2 }]);
  });

  it("takes the first row from where Sheets says it put the rows, not from the earlier read", async () => {
    // A person typed two rows between the read and the append: Sheets put the rows at 7–8, not 5–6.
    const g = fakeGoogle([["Họ tên", "Workbook"], ["Na Uy", "8"], [], ["  "]], "'THỐNG KÊ BÀI TẬP'!A7:B8");
    expect(await client(g).append("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [["THỐNG KÊ TUẦN 12"], ["Na Uy", 9.5]])).toEqual({ firstRow: 7 });
    const fmt = g.calls().at(-1)?.body as { requests: { updateCells: { range: unknown } }[] };
    expect(fmt.requests.map((r) => r.updateCells.range)).toEqual([{ sheetId: 77, startRowIndex: 7, endRowIndex: 8, startColumnIndex: 1, endColumnIndex: 2 }]);
  });

  it("throws, writing no numbers, when the append response has no range or a range of another size", async () => {
    for (const range of [null, "'THỐNG KÊ BÀI TẬP'!A7:B9", "nonsense"]) {
      const g = fakeGoogle([["Họ tên"]], range);
      await expect(client(g).append("sheet-b2-2", "THỐNG KÊ BÀI TẬP", [["THỐNG KÊ TUẦN 12"], ["Na Uy", 9.5]])).rejects.toThrow(/append/);
      expect(g.calls().some((c) => c.url.endsWith(":batchUpdate"))).toBe(false);
    }
  });
});

describe("GoogleAuth", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "bot@invented.iam.example", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });

  it("asks for the scope it was given", async () => {
    let assertion = "";
    const f = ((_url: string, init?: RequestInit) => {
      assertion = new URLSearchParams(init?.body as string).get("assertion") ?? "";
      return Promise.resolve(new Response(JSON.stringify({ access_token: "tok-9", expires_in: 3600 }), { status: 200 }));
    }) as unknown as typeof fetch;
    const auth = new GoogleAuth({ serviceAccountJson: () => Promise.resolve(sa), fetch: f, now: () => Date.parse("2026-12-21T00:00:00Z"), scope: SHEETS_SCOPE });
    expect(await auth.token()).toBe("tok-9");
    const claims = JSON.parse(Buffer.from(assertion.split(".")[1] as string, "base64url").toString()) as { scope: string };
    expect(claims.scope).toBe("https://www.googleapis.com/auth/spreadsheets");
  });

  it("throws RosterNotConfigured without a key, before any network call", async () => {
    let calls = 0;
    const f = (() => {
      calls++;
      return Promise.reject(new Error("no network"));
    }) as unknown as typeof fetch;
    const auth = new GoogleAuth({ serviceAccountJson: () => Promise.resolve(undefined), fetch: f, now: Date.now, scope: SHEETS_SCOPE });
    await expect(auth.token()).rejects.toBeInstanceOf(RosterNotConfigured);
    await expect(auth.check()).rejects.toThrow(/Chưa cấu hình khóa Google/);
    expect(calls).toBe(0);
  });
});
