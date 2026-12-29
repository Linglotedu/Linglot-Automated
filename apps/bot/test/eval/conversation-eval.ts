/**
 * The conversation eval: every line people say to Vinh in the scenarios (packs/linglot/test/conversation-evals.json) goes
 * through the real pipeline of a test bot (Linglot pack, fake Zalo), said by that kind of person in that kind of place,
 * and the tool the bot ends up with is compared with the label.
 *
 * A line counts as right only when the bot ends at the labelled answer AND the person actually gets it there: a tool the
 * access table redirects ("bring it to the shared group") or the bus refuses ("Dạ việc này…") is a miss, whatever tool
 * was picked (`reached` is false, and `how` ends in "+redirected" or "+refused").
 *
 * In CI (conversation-evals.test.ts) the AI is the fake, answering each line as labelled: what is measured is that the
 * person may reach the labelled tool there (the access table and the tool's permission let it run), that its arguments
 * pass, and that no rule takes the line elsewhere. By hand, against the real AI (it costs money):
 *
 *   npm run typecheck
 *   AI_GEMINI_KEY=... node apps/bot/test/dist/eval/conversation-eval.js --live [--only <text part>]
 *
 * The key is read from the environment under the provider's key name (settings scope `ai`); nothing is stored.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AI_PROMPTS_DIR, createAiGateway } from "@linglot/ai";
import { vnDate, type AiCallOpts, type AiInput, type IncomingEvent } from "@linglot/core";
import { ClassStore, createLinglotPack, StudentStore, WeekStore } from "@linglot/pack-linglot";
import { calls, createTestBot, isTurn, messageOf, says, silent, type TestBot } from "@linglot/testkit/test-bot";
import type { z } from "zod";

export type Who = "parent" | "student" | "gv" | "ta" | "cm" | "bql" | "stranger" | "unknown";
export type Where = "pg" | "pg-an" | "pg-unconfirmed" | "mg" | "sg" | "cg" | "dm";
export type ConversationCase = {
  section: string;
  who: Who;
  where: Where;
  tagged: boolean;
  text: string;
  /** A tool id, "none" (no tool) or "person" (a person answers). */
  expect: string;
  args?: Record<string, unknown>;
  acceptable?: string[];
  /** What was said there before it, the oldest first: by him (`feature`: what he asked it for) or by somebody else. */
  before?: { by: "vinh" | "other"; text: string; feature?: string }[];
  /** The line answers this one of `before`. */
  quote?: number;
  note?: string;
};
/** `reached`: the person got the tool's answer there (not redirected, not refused). `ok`: the labelled answer, reached. */
export type CaseResult = { c: ConversationCase; got: string; ok: boolean; reached: boolean; how: string };

export function loadConversationCases(): ConversationCase[] {
  const here = dirname(fileURLToPath(import.meta.url));
  // From apps/bot/test/eval (source) or apps/bot/test/dist/eval (built) to packs/linglot/test.
  const file = [join(here, "..", "..", "..", "..", "packs", "linglot", "test", "conversation-evals.json"), join(here, "..", "..", "..", "..", "..", "packs", "linglot", "test", "conversation-evals.json")].find((f) => existsSync(f));
  if (!file) throw new Error("conversation-evals.json not found");
  return (JSON.parse(readFileSync(file, "utf8")) as { cases: ConversationCase[] }).cases;
}

const CLASS = "B2.2";
const OTHER = "B1.7";
const GV = "gv-co-lan";
const MG = "g-mg-b2-2";
const SG = "g-gv-b2-2";
const CONTROL = "control";
const SELF = "fake-account";
const WEEK = "2026-W52";
/** The conduct rules (fees, policy, complaints) hand a line to a person with this alert. */
const PERSON_ALERTS = /^needs-person:/u;
/** The access table's answers when a tool is not handled in this place (the core template access-shared). */
const REDIRECTED = /nhắn việc này trong nhóm chung/u;
const REFUSED = /^Dạ việc này/u;
/** Steps a command runs after its read-back or approval: a rule's command is the first audited one that is not internal. */
const INTERNAL = new Set(createLinglotPack().features.flatMap((f) => (f.actions ?? []).filter((a) => a.internal === true).map((a) => a.id)));

type World = { tb: TestBot; minh: string; an: string; ha: string };

/** Tuesday 22/12/2026 10:00: B2.2 (GV cô Lan) and B1.7 with their students, groups and this week's homework. */
async function world(): Promise<World> {
  const tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 22, 10, 0),
    modes: { submissions: "auto", "scores-capture": "auto", nudges: "auto", handoff: "auto", "family-qa": "auto", "class-insight": "auto", "friday-progress": "confirm", "weekly-stats": "confirm" },
    // The families' lines are tried as in a class where he answers them.
    settings: { "qa.answers": true },
    heartbeatMs: 3_600_000,
  });
  const s = tb.bot.services;
  const d = s.directory;
  const classes = new ClassStore({ db: s.db, clock: tb.clock, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "eval");
  classes.upsert(OTHER, { gvId: "gv-co-hoa", startDate: "2026-09-07" }, "eval");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [minh, an, ha] = new StudentStore(s.db, tb.clock).addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê An", row: 2 }, { name: "Trần Thu Hà", row: 3 }]).map((x) => x.id) as [string, string, string];
  new StudentStore(s.db, tb.clock).addMany(OTHER, [{ name: "Vũ Thu Hà", row: 1 }]);
  const person = { source: "person" as const, detail: "eval", at: tb.clock.now() };
  d.upsertGroup({ zaloId: MG, name: "B2.2 NHÓM CHÍNH", memberCount: 20 });
  d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: SG, name: "GV B2.2", memberCount: 4 });
  d.classifyGroup(SG, { kind: "teachers", classId: CLASS, confidence: 1, evidence: person });
  const w = new WeekStore({ db: s.db, clock: tb.clock, emit: () => {} });
  w.upsert(CLASS, WEEK, { startDate: "2026-12-21", status: "posted", planText: "Unit 5, K12, Workbook.", planPostedAt: tb.clock.now().toISOString() }, "eval");
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook", dueAt: vnDate(2026, 12, 25, 23, 59) });
  return { tb, minh, an, ha };
}

/** The fake AI's turn for a line, as labelled: the tool and then what it returned, or a line of talk. */
export function scripted(c: ConversationCase): unknown {
  return c.expect === "none" || c.expect === "person" ? says("Dạ em là trợ lý tự động của trung tâm ạ.") : calls(c.expect, c.args ?? {});
}

/**
 * Says every line as its person in its place and reads what the bot did: the conversation turn's outcome (a tool it
 * runs or reads back counts as that tool), else a rule's command (the audit
 * log), else a hand-over alert (a person), else none. Each line comes from a new person, and each family line from a new
 * family group, so no open question, cap or hand-over carries from one line to the next.
 */
export async function runConversationEval(o: { cases: ConversationCase[]; live?: (tb: TestBot) => void; log?: (r: CaseResult) => void }): Promise<CaseResult[]> {
  const { tb, minh, an, ha } = await world();
  const s = tb.bot.services;
  const d = s.directory;
  const alerts: string[] = [];
  s.events.on("alert.raised", (a) => void alerts.push(a.key));
  // The line being said: the fake answers only that line (two lines with the same words may be labelled differently).
  let current: ConversationCase | undefined;
  if (o.live) o.live(tb);
  else {
    for (const c of o.cases) tb.ai.reply((input: AiInput) => current === c && isTurn(input) && messageOf(input) === c.text.normalize("NFC").trim(), scripted(c));
    tb.ai.reply(() => true, silent);
  }
  const results: CaseResult[] = [];
  try {
    for (const [i, c] of o.cases.entries()) {
      const who = `${c.who}-${i}`;
      const person = { source: "person" as const, detail: "eval", at: tb.clock.now() };
      if (c.who === "gv") d.grantRole(who, "gv", { classId: CLASS });
      if (c.who === "ta") d.grantRole(who, "ta", { classId: OTHER });
      if (c.who === "cm") d.grantRole(who, "chuyen_mon", { classId: "B2" });
      if (c.who === "bql") d.grantRole(who, "bql");
      let thread: string;
      if (c.where.startsWith("pg")) {
        thread = `g-pg-eval-${i}`;
        const subject = c.where === "pg-an" ? an : c.where === "pg-unconfirmed" ? ha : minh;
        d.upsertGroup({ zaloId: thread, name: thread, memberCount: 4 });
        d.classifyGroup(thread, { kind: "private", classId: CLASS, subjectId: subject, confidence: 1, evidence: c.where === "pg-unconfirmed" ? { ...person, source: "sheet" } : person });
        if (c.where !== "pg-unconfirmed") d.setVoice(thread, true, "eval");
      } else thread = c.where === "mg" ? MG : c.where === "sg" ? SG : c.where === "cg" ? CONTROL : who;
      if (c.who === "parent") d.setMemberRole(thread, who, { role: "ph", confidence: 1, evidence: person });
      if (c.who === "student") d.setMemberRole(thread, who, { role: "hs", confidence: 1, evidence: person });

      const threadKind = c.where === "dm" ? ("user" as const) : ("group" as const);
      const said0: { msgId: string; senderId: string; text: string }[] = [];
      current = undefined;
      for (const [n, b] of (c.before ?? []).entries()) {
        const key = `eval:${i}:${n}`;
        if (b.by === "vinh") s.outbox.enqueue({ threadId: thread, threadKind, text: b.text }, { priority: 1, idempotencyKey: key, feature: b.feature ?? "core-pipeline", correlationId: key });
        else await tb.say(thread, `other-${i}`, b.text, { msgId: key, threadKind });
        await tb.flush();
        const his = s.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key = ?").get(key) as { id: string | null } | undefined;
        said0.push({ msgId: his?.id ?? key, senderId: b.by === "vinh" ? SELF : `other-${i}`, text: b.text });
      }

      const lastLog = (s.db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM intent_log").get() as { n: number }).n;
      const sentBefore = tb.channel.sent.length;
      const lastAudit = (s.db.prepare("SELECT COUNT(*) AS n FROM audit").get() as { n: number }).n;
      const alertsBefore = alerts.length;
      const opts: Partial<IncomingEvent> = { msgId: `m-eval-${i}`, ...(c.where === "dm" ? { threadKind: "user" as const } : {}), ...(c.tagged ? { mentions: [SELF] } : {}), ...(c.quote === undefined ? {} : { quote: said0[c.quote] as (typeof said0)[number] }) };
      current = c;
      await tb.say(thread, who, c.text, opts);
      await tb.flush();

      const row = s.db.prepare("SELECT action, outcome FROM intent_log WHERE id > ? ORDER BY id DESC LIMIT 1").get(lastLog) as { action: string | null; outcome: string } | undefined;
      const ruled = (s.db.prepare("SELECT action FROM audit ORDER BY rowid LIMIT -1 OFFSET ?").all(lastAudit) as { action: string }[]).map((r) => r.action).find((a) => a !== "control.refuse" && !INTERNAL.has(a));
      const handed = alerts.slice(alertsBefore).some((k) => PERSON_ALERTS.test(k));
      let got: string;
      let how: string;
      if (row !== undefined) {
        how = `ai:${row.outcome}`;
        got = ["run", "ran", "confirm", "redirect", "like"].includes(row.outcome) && row.action ? row.action : handed ? "person" : "none";
      } else if (handed) {
        how = "rule:person";
        got = "person";
      } else if (ruled !== undefined) {
        how = "rule";
        got = ruled;
      } else {
        how = "silent";
        got = "none";
      }
      // A tool the access table sent elsewhere, or the bus refused, is not reached: the line is a miss even when the tool
      // is the labelled one.
      const said = tb.channel.sent.slice(sentBefore).map((m) => m.text ?? "");
      if (said.some((t) => REDIRECTED.test(t))) how += "+redirected";
      else if (said.some((t) => REFUSED.test(t))) how += "+refused";
      const reached = !how.endsWith("+redirected") && !how.endsWith("+refused");
      const r = { c, got, reached, ok: reached && (got === c.expect || (c.acceptable ?? []).includes(got)), how };
      results.push(r);
      o.log?.(r);
    }
  } finally {
    await tb.close();
  }
  return results;
}

/** The share of lines that reached the labelled answer (redirected and refused lines count as misses). */
export const score = (results: CaseResult[]): number => results.filter((r) => r.ok).length / Math.max(1, results.length);

async function main(): Promise<number> {
  if (!process.argv.includes("--live")) {
    console.error("This eval calls a real AI provider and costs money. Run it with --live and the key in the environment.");
    return 2;
  }
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
  const cases = loadConversationCases().filter((c) => only === undefined || c.text.includes(only));
  const results = await runConversationEval({
    cases,
    live: (tb) => {
      const s = tb.bot.services;
      const gateway = createAiGateway({
        db: s.db, clock: tb.clock, settings: s.settings, getSecret: (name) => Promise.resolve(process.env[name]), log: { warn: () => undefined }, events: s.events,
        promptsRoot: AI_PROMPTS_DIR, mediaRoot: tb.dir,
      });
      // The bot's AI client is the fake of the test bot: its calls go to the real gateway instead.
      tb.ai.converse = (input, opts) => gateway.converse(input, opts);
      tb.ai.extract = <T>(schema: z.ZodType<T>, input: AiInput, opts: AiCallOpts): Promise<T> => gateway.extract(schema, input, opts);
    },
    log: (r) => console.log(`${r.ok ? "ok  " : "FAIL"} ${r.got.padEnd(24)} ${r.how.padEnd(12)} [${r.c.who}/${r.c.where}] ${r.c.text}${r.ok ? "" : `  (expected ${r.c.expect})`}`),
  });
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} right tool, reached (${(100 * score(results)).toFixed(1)}%); ${results.filter((r) => !r.reached).length} redirected or refused`);
  return score(results) >= 0.95 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => process.exit(code), (err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
