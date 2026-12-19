import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AiCallOpts, AiClient, AiInput } from "../ai/types.js";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { withCorrelation } from "../log/correlation.js";
import type { IntentInfo } from "./intent.js";
import { argsSchemaFor, IntentLog, isGrounded, isVerbatim, NATURAL_DEFAULTS, NaturalResolver, type AddressMode, type IntentLogRow, type NaturalSettings } from "./natural.js";
import type { ActionInfo, ActionSummary } from "./types.js";

const nonce = z.string().min(1).default(() => "fresh-nonce");
const ACTIONS: Record<string, ActionInfo> = {
  "c.status": { id: "c.status", args: z.object({ nonce }), readOnly: true, noConfirm: true, description: { vi: "Tình hình bot", en: "Bot status" } },
  "c.sent": { id: "c.sent", args: z.object({ classId: z.string().regex(/^[A-Z]\d\.\d+$/).optional(), nonce }), readOnly: true, noConfirm: true, grounded: ["classId"] },
  "c.broadcast": { id: "c.broadcast", args: z.object({ targets: z.string().min(1), text: z.string().min(1), nonce }), noConfirm: true, verbatim: ["text"], grounded: ["targets"] },
  "c.stop": { id: "c.stop", args: z.object({ nonce }), noConfirm: true },
  "c.ping": { id: "c.ping", args: z.object({}), readOnly: true },
  "c.refuse": { id: "c.refuse", args: z.object({ nonce }), readOnly: true, noConfirm: true },
  "f.absence": { id: "f.absence", args: z.object({ nonce }), noConfirm: true, family: "notice" },
};
const INTENTS: Record<string, IntentInfo> = {
  "c.status": { label: { vi: "Trạng thái", en: "Status" }, example: { vi: "trạng thái", en: "status" }, triggers: [] },
  "c.sent": { label: { vi: "Đã gửi gì hôm nay", en: "What was sent today" }, example: { vi: "đã gửi gì hôm nay", en: "what was sent today" }, triggers: [] },
  "c.broadcast": {
    label: { vi: "Gửi thông báo tới các nhóm", en: "Send to groups" }, example: { vi: "gửi các nhóm B1.7: <nội dung>", en: "send to groups B1.7: <message>" }, triggers: [],
    command: (a) => ({ vi: `gửi các nhóm ${String(a.targets)}: ${String(a.text)}`, en: `send to groups ${String(a.targets)}: ${String(a.text)}` }),
  },
  "c.stop": { label: { vi: "Dừng gửi", en: "Stop sending" }, example: { vi: "dừng gửi", en: "stop sending" }, triggers: [] },
};
const ALL: ActionSummary[] = [
  { id: "c.status", feature: "c", noConfirm: true, readOnly: true },
  { id: "c.sent", feature: "c", noConfirm: true, readOnly: true },
  { id: "c.broadcast", feature: "c", noConfirm: true },
  { id: "c.stop", feature: "c", noConfirm: true },
  { id: "c.ping", feature: "c", readOnly: true },
  { id: "c.refuse", feature: "c", hidden: true, noConfirm: true, readOnly: true },
  { id: "f.absence", feature: "f", noConfirm: true, family: "notice" },
];

/** A scripted AI client: answers every extract with `reply` (or throws it), and keeps what it was given. */
class StubAi implements AiClient {
  calls: { input: AiInput; o: AiCallOpts }[] = [];
  constructor(public reply: unknown) {}
  extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T> {
    this.calls.push({ input, o });
    if (this.reply instanceof Error) return Promise.reject(this.reply);
    if (this.reply === "hang") return new Promise<T>(() => undefined);
    return Promise.resolve(schema.parse(this.reply));
  }
  write(): Promise<string> {
    return Promise.reject(new Error("not used"));
  }
  classify<K extends string>(): Promise<{ choice: K; confidence: number }> {
    return Promise.reject(new Error("not used"));
  }
  spend() {
    return { monthUsd: 0, capUsd: 30, byFeature: {}, dayUsd: 0 };
  }
}

/** A clock whose timers fire only when `fire()` is called. */
function manualClock() {
  const timers: (() => void)[] = [];
  return {
    now: () => new Date("2026-12-21T01:30:00Z"),
    setTimer: (_at: Date, fn: () => void) => {
      timers.push(fn);
      return () => {
        const i = timers.indexOf(fn);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    fire: () => timers.splice(0).forEach((f) => f()),
    pending: () => timers.length,
  };
}

function setup(reply: unknown, settings: Partial<NaturalSettings> = {}) {
  const ai = new StubAi(reply);
  const clock = manualClock();
  const rows: IntentLogRow[] = [];
  const logs: string[] = [];
  const r = new NaturalResolver({
    ai, clock,
    action: (id) => ACTIONS[id],
    intent: (id) => INTENTS[id],
    settings: () => ({ ...NATURAL_DEFAULTS, ...settings }),
    log: { info: (_o: unknown, m?: string) => void logs.push(`info ${m ?? ""}`), warn: (_o: unknown, m?: string) => void logs.push(`warn ${m ?? ""}`) },
    record: (row) => void rows.push(row),
  });
  const resolve = (text: string, allowed: ActionSummary[] = ALL, mode: AddressMode = "direct") => r.resolve({ text, roles: ["bql"], threadKind: "control", allowed, mode, persona: "Vinh" });
  return { ai, clock, rows, logs, resolve, r };
}

const act = (action: string, confidence: number, args: Record<string, unknown> = {}) => ({ kind: "action", action, args, confidence, reason: "test" });

describe("NaturalResolver: what the model is told", () => {
  it("sends only the message as text, and the role, thread kind, time and allowed actions as context", async () => {
    const t = setup({ kind: "none", confidence: 0.9 });
    await t.resolve("bot ơi hôm nay gửi mấy tin rồi");
    expect(t.ai.calls).toHaveLength(1);
    const { input, o } = t.ai.calls[0]!;
    expect(input.text).toBe("bot ơi hôm nay gửi mấy tin rồi");
    expect(input.images).toBeUndefined();
    expect(o).toEqual({ tier: "fast", feature: "core-commands", prompt: "intent" });
    const system = input.system ?? "";
    expect(system).toContain("Requester role: bql");
    expect(system).toContain("Thread: control");
    expect(system).toContain("2026-12-21 08:30 (Monday, Vietnam time)");
    for (const id of ["c.status", "c.sent", "c.broadcast", "c.stop", "c.ping"]) expect(system).toContain(`"${id}"`);
    // A hidden action (a refusal) is never offered, and the nonce is never asked for.
    expect(system).not.toContain("c.refuse");
    expect(system).not.toContain("nonce");
  });

  it("offers only the allowed actions, and does not call the AI when none is left", async () => {
    const t = setup(act("c.stop", 0.99));
    expect(await t.resolve("dừng hết đi", [ALL[0]!])).toEqual({ kind: "none" });
    expect(t.ai.calls[0]!.input.system).not.toContain("c.stop");
    const t2 = setup(act("c.status", 0.99));
    expect(await t2.resolve("tình hình sao", [ALL[5]!])).toBeNull();
    expect(t2.ai.calls).toEqual([]);
  });

  it("describes an action with its own description, else its label, else its id", () => {
    const ctx = NaturalResolver.context({ roles: [], threadKind: "dm" }, new Date("2026-12-21T01:30:00Z"), [
      { info: ACTIONS["c.status"]!, label: INTENTS["c.status"]!.label },
      { info: ACTIONS["c.stop"]!, label: INTENTS["c.stop"]!.label, example: INTENTS["c.stop"]!.example },
      { info: ACTIONS["c.ping"]!, label: { vi: "c.ping", en: "c.ping" } },
    ]);
    expect(ctx).toContain("Requester role: none");
    expect(ctx).toContain('"description":"Bot status / Tình hình bot"');
    expect(ctx).toContain('"description":"Stop sending / Dừng gửi"');
    expect(ctx).toContain('"description":"c.ping"');
    expect(ctx).toContain('"changesSomething":true');
  });

  it("gives the argument schema without the nonce", () => {
    const s = argsSchemaFor(ACTIONS["c.broadcast"]!.args);
    expect(Object.keys(s.properties as object)).toEqual(["targets", "text"]);
    expect(s.required).toEqual(["targets", "text"]);
  });
});

describe("NaturalResolver: thresholds and side effects", () => {
  it("runs a read-only command it is sure of, and asks first between 0.6 and 0.85", async () => {
    expect(await setup(act("c.status", 0.9)).resolve("how's the bot doing")).toEqual({ kind: "run", action: "c.status", args: { nonce: "fresh-nonce" }, confidence: 0.9 });
    expect(await setup(act("c.status", 0.85)).resolve("x")).toMatchObject({ kind: "run" });
    expect(await setup(act("c.status", 0.7)).resolve("x")).toEqual({
      kind: "ask", action: "c.status", args: { nonce: "fresh-nonce" }, confidence: 0.7, label: { vi: "Trạng thái", en: "Status" }, example: { vi: "trạng thái", en: "status" },
    });
    expect(await setup(act("c.status", 0.59)).resolve("x")).toEqual({ kind: "clarify" });
  });

  it("never runs an action with side effects: it reads back the exact command, however sure", async () => {
    expect(await setup(act("c.stop", 1)).resolve("tạm dừng hết đi")).toEqual({
      kind: "confirm", action: "c.stop", args: { nonce: "fresh-nonce" }, confidence: 1, label: { vi: "Dừng gửi", en: "Stop sending" }, command: { vi: "dừng gửi", en: "stop sending" },
    });
    // Read-only but not noConfirm: still asks.
    expect(await setup(act("c.ping", 0.99)).resolve("ping")).toMatchObject({ kind: "confirm", action: "c.ping", command: { vi: "c.ping", en: "c.ping" } });
    expect(await setup(act("c.stop", 0.5)).resolve("stop?")).toEqual({ kind: "clarify" });
  });

  it("reads back the values when the intent has no command form", async () => {
    const out = await setup(act("c.sent", 0.7, { classId: "B1.7" })).resolve("lớp B1.7 hôm nay có gì");
    expect(out).toMatchObject({ kind: "ask", args: { classId: "B1.7", nonce: "fresh-nonce" } });
  });

  it("answers untagged control-group talk only when it is aimed at the account and the command is plain", async () => {
    const quiet = (reply: Record<string, unknown>, addressed: boolean | null = true) => setup({ ...reply, addressed }).resolve("x", ALL, "quiet");
    expect(await quiet(act("c.status", 0.9))).toMatchObject({ kind: "run" });
    // Review fix: a side effect said to a colleague is never read back from untagged talk, however sure.
    expect(await quiet(act("c.stop", 0.99))).toEqual({ kind: "none" });
    expect(await quiet(act("c.status", 0.9), false)).toEqual({ kind: "none" });
    expect(await quiet(act("c.status", 0.9), null)).toEqual({ kind: "none" });
    expect(await quiet(act("c.status", 0.7))).toEqual({ kind: "none" });
    expect(await quiet(act("c.stop", 0.7))).toEqual({ kind: "none" });
    expect(await quiet({ kind: "clarify", confidence: 0.4 })).toEqual({ kind: "none" });
    expect(await quiet(act("c.broadcast", 0.95, { targets: "B1.7", text: "rewritten" }))).toEqual({ kind: "none" });
  });

  it("answers a message naming Vinh only when the model judged it aimed at him, not at the city", async () => {
    const named = (reply: Record<string, unknown>, addressed?: boolean, mode: AddressMode = "named") => setup({ ...reply, ...(addressed === undefined ? {} : { addressed }) }).resolve("Vinh hôm nay mưa to", ALL, mode);
    expect(await named(act("c.status", 0.95), false)).toEqual({ kind: "none" });
    expect(await named(act("c.status", 0.95))).toEqual({ kind: "none" });
    expect(await named(act("c.status", 0.7), true)).toMatchObject({ kind: "ask" });
    expect(await named({ kind: "clarify", confidence: 0.3 }, true)).toEqual({ kind: "clarify" });
    // In a class or family group: a sure command or a clarify only.
    expect(await named(act("c.status", 0.7), true, "strict")).toEqual({ kind: "none" });
    expect(await named(act("c.status", 0.9), true, "strict")).toMatchObject({ kind: "run" });
    expect(await named({ kind: "clarify", confidence: 0.3 }, true, "strict")).toEqual({ kind: "clarify" });
    // A tag or a direct message needs no judgement.
    expect(await named(act("c.status", 0.9), false, "direct")).toMatchObject({ kind: "run" });
  });

  it("answers an untagged family question only with a sure tool that runs without a read-back", async () => {
    const family = (reply: Record<string, unknown>, addressed: boolean | null = true) => setup({ ...reply, addressed }).resolve("con em còn thiếu bài gì ạ", ALL, "family");
    expect(await family(act("c.status", 0.9))).toMatchObject({ kind: "run", action: "c.status" });
    expect(await family(act("f.absence", 0.9))).toMatchObject({ kind: "run", action: "f.absence" });
    // Family members talking to each other, an unsure guess, a read-back or a clarify: nothing.
    expect(await family(act("c.status", 0.9), false)).toEqual({ kind: "none" });
    expect(await family(act("c.status", 0.7))).toEqual({ kind: "none" });
    expect(await family(act("f.absence", 0.7))).toEqual({ kind: "none" });
    expect(await family(act("c.stop", 0.99))).toEqual({ kind: "none" });
    expect(await family({ kind: "clarify", confidence: 0.3 })).toEqual({ kind: "none" });
    expect(await family({ kind: "human", confidence: 0.9 })).toEqual({ kind: "human" });
  });

  it("runs a family notice on a sure guess, like a read-only command", async () => {
    expect(await setup(act("f.absence", 0.9)).resolve("tối nay cháu ốm xin nghỉ ạ")).toMatchObject({ kind: "run", action: "f.absence" });
  });

  it("hands a sincere 'is this automated?' to a person when it was aimed at the account", async () => {
    expect(await setup({ kind: "human", confidence: 0.9 }).resolve("em là bot à?")).toEqual({ kind: "human" });
    expect(await setup({ kind: "human", confidence: 0.9, addressed: true }).resolve("Vinh là người thật hả", ALL, "named")).toEqual({ kind: "human" });
    expect(await setup({ kind: "human", confidence: 0.9, addressed: false }).resolve("con bot này hay ghê", ALL, "quiet")).toEqual({ kind: "none" });
  });

  it("tells the model who the account speaks as and how the message reached it", async () => {
    const t = setup({ kind: "none", confidence: 0.9 });
    await t.r.resolve({ text: "Vinh ơi check giúp cô", roles: ["bql"], threadKind: "control", allowed: ALL, mode: "named", persona: "Vinh", startsWithName: true });
    const system = t.ai.calls[0]!.input.system ?? "";
    expect(system).toContain("Account speaks as: Vinh");
    expect(system).toContain("Addressing: not tagged; it contains the name");
    expect(system).toContain("the message starts with the name");
  });

  it("passes clarify and none through", async () => {
    expect(await setup({ kind: "clarify", confidence: 0.4 }).resolve("làm cái đó đi")).toEqual({ kind: "clarify" });
    expect(await setup({ kind: "none", confidence: 0.95 }).resolve("kể chuyện cười đi")).toEqual({ kind: "none" });
  });
});

describe("NaturalResolver: validation", () => {
  it("treats an unknown action, an action not allowed or bad arguments as not understood", async () => {
    expect(await setup(act("c.deleteEverything", 0.99)).resolve("xoá hết")).toEqual({ kind: "none" });
    expect(await setup(act("c.refuse", 0.99)).resolve("x")).toEqual({ kind: "none" });
    expect(await setup(act("c.sent", 0.99, { classId: "lớp bảy" })).resolve("x")).toEqual({ kind: "none" });
    expect(await setup(act("c.broadcast", 0.99, { targets: "B1.7" })).resolve("x")).toEqual({ kind: "none" });
    expect(await setup({ kind: "action", confidence: 0.99 }).resolve("x")).toEqual({ kind: "none" });
  });

  it("never takes a nonce from the model", async () => {
    expect(await setup(act("c.status", 0.95, { nonce: "replayed" })).resolve("x")).toMatchObject({ args: { nonce: "fresh-nonce" } });
  });
});

describe("NaturalResolver: the person's own words", () => {
  const text = "nhắn lớp B1.7 với B2.2 là Mai cả lớp nghỉ học nhé";

  it("keeps a message cut out exactly as typed", async () => {
    const out = await setup(act("c.broadcast", 0.95, { targets: "B1.7, B2.2", text: "Mai cả lớp nghỉ học nhé" })).resolve(text);
    expect(out).toEqual({
      kind: "confirm", action: "c.broadcast", args: { targets: "B1.7, B2.2", text: "Mai cả lớp nghỉ học nhé", nonce: "fresh-nonce" }, confidence: 0.95,
      label: { vi: "Gửi thông báo tới các nhóm", en: "Send to groups" },
      command: { vi: "gửi các nhóm B1.7, B2.2: Mai cả lớp nghỉ học nhé", en: "send to groups B1.7, B2.2: Mai cả lớp nghỉ học nhé" },
    });
  });

  it("strips quotes the model put around the words", async () => {
    const out = await setup(act("c.broadcast", 0.95, { targets: "B1.7", text: "“Mai cả lớp nghỉ học”" })).resolve(text);
    expect(out).toMatchObject({ kind: "confirm", args: { text: "Mai cả lớp nghỉ học" } });
  });

  it("shows the command to type when the words were rewritten, translated or lost their accents", async () => {
    for (const rewritten of ["Ngày mai cả lớp nghỉ học.", "Tomorrow the class is off", "Mai ca lop nghi hoc nhe", "mai cả lớp nghỉ học nhé", ""]) {
      const out = await setup(act("c.broadcast", 0.99, { targets: "B1.7", text: rewritten })).resolve(text);
      expect(out?.kind === "type" || out?.kind === "none", rewritten).toBe(true);
      if (rewritten !== "") expect(out).toEqual({ kind: "type", action: "c.broadcast", confidence: 0.99, label: INTENTS["c.broadcast"]!.label, example: INTENTS["c.broadcast"]!.example });
    }
  });

  it("compares NFC and NFD forms of the same letters as equal", () => {
    expect(isVerbatim("nghỉ học".normalize("NFD"), "mai nghỉ học nhé")).toBe(true);
    expect(isVerbatim("nghi hoc", "mai nghỉ học nhé")).toBe(false);
    expect(isVerbatim("  ", "mai")).toBe(false);
  });
});

describe("NaturalResolver: classes and groups the person named", () => {
  it("shows the command to type when the model names a class the message never mentions", async () => {
    const text = "nhắn lớp B1.7 là Mai nghỉ nhé";
    expect(await setup(act("c.broadcast", 0.95, { targets: "B1.7, B9.9", text: "Mai nghỉ nhé" })).resolve(text)).toMatchObject({ kind: "type", action: "c.broadcast" });
    expect(await setup(act("c.broadcast", 0.95, { targets: "lớp B1.7", text: "Mai nghỉ nhé" })).resolve(text)).toMatchObject({ kind: "confirm" });
    expect(await setup(act("c.sent", 0.95, { classId: "B2.2" })).resolve("lớp B1.7 hôm nay có gì")).toMatchObject({ kind: "type" });
    expect(await setup(act("c.sent", 0.95, { classId: "B1.7" })).resolve("lop b1.7 hom nay co gi")).toMatchObject({ kind: "run" });
  });

  it("takes a GV's only class for a request that names none, and tells the model which it is", async () => {
    const s = setup(act("c.sent", 0.95, {}));
    const ask = (text: string) => s.r.resolve({ text, roles: ["gv"], threadKind: "dm", allowed: ALL, mode: "direct", persona: "Vinh", ownClass: "B2.2" });
    expect(await ask("lớp mình hôm nay gửi gì")).toMatchObject({ kind: "run", action: "c.sent", args: { classId: "B2.2" } });
    expect(s.ai.calls[0]?.input.system).toContain("Requester's class: B2.2");
    // The model may fill that class itself: it counts as said. Another class still has to be in the message.
    s.ai.reply = act("c.sent", 0.95, { classId: "B2.2" });
    expect(await ask("lớp mình hôm nay gửi gì")).toMatchObject({ kind: "run", args: { classId: "B2.2" } });
    s.ai.reply = act("c.sent", 0.95, { classId: "B1.7" });
    expect(await ask("lớp mình hôm nay gửi gì")).toMatchObject({ kind: "type" });
    // An action without a class is left as it is; without an own class nothing is filled.
    s.ai.reply = act("c.status", 0.95, {});
    expect(await ask("tình hình sao rồi")).toMatchObject({ kind: "run", args: { nonce: "fresh-nonce" } });
    expect(await setup(act("c.sent", 0.95, {})).resolve("hôm nay gửi gì")).toMatchObject({ kind: "run", args: {} });
    expect(await setup(act("c.sent", 0.95, {})).resolve("hôm nay gửi gì")).not.toMatchObject({ args: { classId: "B2.2" } });
  });

  it("accepts every main group or the test group in either language when the message says so", () => {
    expect(isGrounded("tất cả nhóm chính", "báo hết các nhóm chính là mai nghỉ")).toBe(true);
    expect(isGrounded("all main groups", "thông báo tất cả các lớp: mai nghỉ")).toBe(true);
    expect(isGrounded("test group", "gửi thử vào nhóm thử nghiệm nhé")).toBe(true);
    expect(isGrounded("all main groups", "nhắn lớp B1.7: mai nghỉ")).toBe(false);
    expect(isGrounded("B1.7 và B2.2", "nhắn B1.7 với B2.2 nha")).toBe(true);
    expect(isGrounded("B1.1", "nhắn B1.17 nha")).toBe(false);
  });
});

describe("NaturalResolver: fallback", () => {
  it("returns null without calling the AI when switched off", async () => {
    const t = setup(act("c.status", 0.99), { enabled: false });
    expect(await t.resolve("tình hình sao")).toBeNull();
    expect(t.ai.calls).toEqual([]);
  });

  it("returns null when the AI has no key, is over budget, has its breaker open or fails, and logs without the text", async () => {
    for (const [name, level] of [["AiUnavailableError", "info"], ["AiBudgetError", "info"], ["AiSchemaError", "warn"], ["Error", "warn"]] as const) {
      const err = new Error("provider said no");
      err.name = name;
      const t = setup(err);
      expect(await t.resolve("tình hình sao")).toBeNull();
      expect(t.rows).toEqual([{ kind: "failed", outcome: name }]);
      expect(t.logs).toEqual([`${level} natural-language command: AI not used, rules only`]);
    }
  });

  it("gives up after the timeout and leaves no timer behind", async () => {
    const t = setup("hang", { timeoutMs: 5000 });
    const p = t.resolve("tình hình sao");
    await Promise.resolve();
    t.clock.fire();
    expect(await p).toBeNull();
    expect(t.rows).toEqual([{ kind: "failed", outcome: "IntentTimeoutError" }]);
    const t2 = setup(act("c.status", 0.9));
    await t2.resolve("x");
    expect(t2.clock.pending()).toBe(0);
  });

  it("records the action, the confidence and the outcome, never the text", async () => {
    const t = setup(act("c.stop", 0.92));
    await t.resolve("tạm dừng hết đi");
    expect(t.rows).toEqual([{ kind: "action", action: "c.stop", confidence: 0.92, outcome: "confirm" }]);
  });
});

describe("IntentLog", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("writes one row per resolution with the correlation id", () => {
    dir = mkdtempSync(join(tmpdir(), "intent-log-"));
    const db = openDatabase(join(dir, "t.db"));
    const clock = { now: () => new Date("2026-12-21T01:30:00Z") };
    migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
    const log = new IntentLog(db, clock);
    withCorrelation("corr-1", () => log.record({ kind: "action", action: "c.stop", confidence: 0.9, outcome: "confirm" }));
    expect(db.prepare("SELECT at, correlation_id, kind, action, confidence, outcome FROM intent_log").all()).toEqual([
      { at: "2026-12-21T01:30:00.000Z", correlation_id: "corr-1", kind: "action", action: "c.stop", confidence: 0.9, outcome: "confirm" },
    ]);
    db.close();
  });
});

describe("NaturalResolver: conversation (chat)", () => {
  const chat = (confidence: number, extra: Record<string, unknown> = {}) => ({ kind: "chat", addressed: true, confidence, reason: "test", ...extra });
  const ask = (t: ReturnType<typeof setup>, text: string, mode: AddressMode, chatOn = true, allowed: ActionSummary[] = ALL) =>
    t.r.resolve({ text, roles: ["staff"], threadKind: "control", allowed, mode, persona: "Vinh", chat: chatOn });

  it("routes small talk about Vinh to chat, and a question that needs facts to chat with facts", async () => {
    const t = setup(chat(0.92));
    expect(await ask(t, "Vinh đang làm gì đấy", "named")).toEqual({ kind: "chat", facts: false, confidence: 0.92 });
    expect(t.ai.calls[0]!.input.system).toContain("Conversation (kind \"chat\") possible here: yes");
    const f = setup(chat(0.9, { facts: true }));
    expect(await ask(f, "Vinh ơi mai lớp có học không", "direct")).toEqual({ kind: "chat", facts: true, confidence: 0.9 });
    expect(f.rows.at(-1)).toMatchObject({ kind: "chat", outcome: "chat-check" });
  });

  it("is none where chat is off, when not addressed, and for unsure untagged control-room talk", async () => {
    expect(await ask(setup(chat(0.95)), "cảm ơn em", "direct", false)).toEqual({ kind: "none" });
    expect(await ask(setup({ ...chat(0.95), addressed: false }), "Vinh hôm nay mưa", "named")).toEqual({ kind: "none" });
    expect(await ask(setup(chat(0.7)), "hay quá", "quiet")).toEqual({ kind: "none" });
    expect(await ask(setup(chat(0.9)), "cảm ơn em nhé", "quiet")).toMatchObject({ kind: "chat" });
  });

  it("still asks the model with no allowed action when chat is possible (a parent), and not otherwise", async () => {
    const t = setup(chat(0.9));
    expect(await ask(t, "chào em", "direct", true, [])).toMatchObject({ kind: "chat" });
    const off = setup(chat(0.9));
    expect(await ask(off, "chào em", "direct", false, [])).toBeNull();
    expect(off.ai.calls).toEqual([]);
  });
});
