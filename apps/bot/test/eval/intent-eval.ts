/**
 * The natural-language eval: every phrasing of intent-cases.json goes through the real pipeline of a test bot (Linglot
 * pack, fake Zalo) whose AI client is the real gateway. It costs money, so it runs only by hand:
 *
 *   npm run typecheck
 *   AI_GEMINI_KEY=... node apps/bot/test/dist/eval/intent-eval.js --live [--only <text part>]
 *
 * The key is read from the environment under the provider's key name (settings scope `ai`); nothing is stored. CI never
 * runs this file (it is not a test); intent-cases.test.ts checks the cases themselves offline.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AI_PROMPTS_DIR, createAiGateway } from "@linglot/ai";
import { createLinglotPack } from "@linglot/pack-linglot";
import { createTestBot } from "@linglot/testkit/test-bot";
import type { z } from "zod";
import type { AiCallOpts, AiInput } from "@linglot/core";

export type EvalCase = { text: string; thread: "control" | "dm"; tagged: boolean; expect: string; acceptable?: string[]; args?: Record<string, string>; note?: string };

export function loadCases(): EvalCase[] {
  const here = dirname(fileURLToPath(import.meta.url));
  // Built to apps/bot/test/dist/eval; the cases stay in the source folder.
  const file = [join(here, "intent-cases.json"), join(here, "..", "..", "eval", "intent-cases.json")].find((f) => {
    try {
      readFileSync(f);
      return true;
    } catch {
      return false;
    }
  });
  if (!file) throw new Error("intent-cases.json not found");
  return (JSON.parse(readFileSync(file, "utf8")) as { cases: EvalCase[] }).cases;
}

const CONTROL = "control";
const SELF = "fake-account";

async function main(): Promise<number> {
  if (!process.argv.includes("--live")) {
    console.error("This eval calls a real AI provider and costs money. Run it with --live and the key in the environment.");
    return 2;
  }
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
  const cases = loadCases().filter((c) => only === undefined || c.text.includes(only));
  const tb = await createTestBot({ pack: createLinglotPack(), modes: { "control-room": "auto" } });
  let passed = 0;
  try {
    const s = tb.bot.services;
    const gateway = createAiGateway({
      db: s.db, clock: tb.clock, settings: s.settings, getSecret: (name) => Promise.resolve(process.env[name]), log: { warn: () => undefined }, events: s.events,
      promptsRoot: AI_PROMPTS_DIR, mediaRoot: tb.dir,
    });
    // The bot's AI client is the fake of the test bot: its intent calls go to the real gateway instead.
    tb.ai.extract = <T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T> => gateway.extract(schema, input, o);
    tb.channel.groups = [{ id: CONTROL, name: "Điều hành thử", memberCount: 3 }, { id: "g1", name: "B1.7 NHÓM CHÍNH", memberCount: 20 }];
    await tb.run(10 * 60_000);
    for (const [i, c] of cases.entries()) {
      const who = `bql-${i}`;
      s.directory.grantRole(who, "bql");
      const thread = c.thread === "dm" ? who : CONTROL;
      const before = (s.db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM intent_log").get() as { n: number }).n;
      const auditBefore = (s.db.prepare("SELECT COUNT(*) AS n FROM audit").get() as { n: number }).n;
      await tb.say(thread, who, c.text, { ...(c.thread === "dm" ? { threadKind: "user" as const } : {}), ...(c.tagged ? { mentions: [SELF] } : {}) });
      const row = s.db.prepare("SELECT kind, action, confidence, outcome FROM intent_log WHERE id > ? ORDER BY id DESC LIMIT 1").get(before) as
        | { kind: string; action: string | null; confidence: number | null; outcome: string } | undefined;
      const ruled = s.db.prepare("SELECT action FROM audit ORDER BY rowid DESC LIMIT 1 OFFSET 0").get() as { action: string } | undefined;
      const ruleHit = row === undefined && (s.db.prepare("SELECT COUNT(*) AS n FROM audit").get() as { n: number }).n > auditBefore ? ruled?.action : undefined;
      const got = ruleHit ?? (row?.outcome === "human" ? "ask-human" : row?.outcome === "none" || row?.outcome === "clarify" || !row?.action ? "none" : row.action);
      const ok = got === c.expect || (c.acceptable ?? []).includes(got);
      if (ok) passed++;
      console.log(`${ok ? "ok  " : "FAIL"} ${got.padEnd(24)} ${row ? `${row.outcome}@${(row.confidence ?? 0).toFixed(2)}` : "rule"}  ${c.text}${ok ? "" : `  (expected ${c.expect})`}`);
    }
  } finally {
    await tb.close();
  }
  console.log(`\n${passed}/${cases.length} correct (${((100 * passed) / Math.max(1, cases.length)).toFixed(1)}%)`);
  return passed === cases.length ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => process.exit(code), (err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
