import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { AI_PROMPTS_DIR, createAiGateway } from "@linglot/ai";
import { copyDatabase, DB_FILE, isMoved, loadMachineConfig, openDatabase, type AiInput, type AttachmentRef, type MachineConfig } from "@linglot/core";
import { z } from "zod";
import type { Command } from "./common.js";

export const TALK_USAGE_VI = "Cách dùng: talk --file <kịch bản.json> [--live] [--data <thư mục dữ liệu>]. Không gửi gì ra Zalo.";
/** With `--live`: at most this many calls to the AI provider, retries included. */
export const TALK_MAX_AI_CALLS = 20;

const WHERE = ["control", "test", "staff", "dm", "family"] as const;

/** A scripted conversation. `ai`: what the fake AI answers to this message, in order (without `--live`). */
export const talkScriptSchema = z.object({
  /** When the conversation starts; default now. */
  at: z.iso.datetime({ offset: true }).optional(),
  messages: z.array(z.object({
    /** Who writes: a label, the same one for the same person. */
    from: z.string().min(1),
    /** Their name as on Zalo ("Gv - Lan"); default the label. */
    name: z.string().optional(),
    /** Their role on the copy: bql, admin, gv, ta, chuyen_mon, staff; ph or hs in `family`. */
    role: z.string().optional(),
    class: z.string().optional(),
    where: z.enum(WHERE).default("test"),
    text: z.string().default(""),
    /** A tag (@Linglot). */
    tag: z.boolean().default(false),
    /** A photo file, relative to the script. */
    photo: z.string().optional(),
    /** Seconds since the message before. */
    after: z.number().min(0).max(86_400).default(20),
    ai: z.array(z.unknown()).optional(),
  })).min(1).max(50),
});
export type TalkScript = z.infer<typeof talkScriptSchema>;

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const STAFF_GROUP = "talk-staff";
const FAMILY_GROUP = "talk-family";

/**
 * `talk --file <script.json> [--live]`: a scripted conversation with Vinh through the real pipeline, on the fake channel
 * and a temporary copy of the data (deleted afterwards). Prints each answer with its time and cost; nothing reaches Zalo
 * and the machine's own data does not change. `--live` asks the real AI with this machine's stored key, at most 20 calls;
 * without it the fake AI gives the answers the script lists.
 */
export const talk: Command = async (env, { flags, dataDir }) => {
  if (typeof flags.file !== "string") {
    env.err(TALK_USAGE_VI);
    return 64;
  }
  const file = resolve(flags.file);
  let script: TalkScript;
  try {
    script = talkScriptSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (err) {
    env.err(`Không đọc được kịch bản ${file}: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const live = flags.live === true;
  const source = join(dataDir, DB_FILE);
  const real: MachineConfig | undefined = existsSync(join(dataDir, "config", "machine.yaml")) ? loadMachineConfig(dataDir) : undefined;
  if (live && (real === undefined || isMoved(dataDir))) {
    env.err(`--live cần khoá AI trong thư mục dữ liệu của máy này; không thấy ở ${dataDir}.`);
    return 1;
  }

  // Loaded only here: the test bot (fake channel, fake clock), which the bot itself never needs.
  const { createTestBot } = await import("@linglot/testkit/test-bot");
  const control = real?.controlGroupId ?? "talk-control";
  const test = real?.testGroupId ?? "talk-test";
  const tb = await createTestBot({
    pack: env.pack, assetsRoot: env.assetsRoot, start: script.at ? new Date(script.at) : env.clock.now(), heartbeatMs: 3_600_000,
    machine: { controlGroupId: control, testGroupId: test },
    prepare: async (dir) => {
      if (!existsSync(source)) return;
      mkdirSync(join(dir, "db"), { recursive: true });
      await copyDatabase(source, join(dir, DB_FILE));
      // What waits to be sent on the machine is not this conversation's: it never goes out here, not even to the fake channel.
      const db = openDatabase(join(dir, DB_FILE));
      try {
        db.prepare("UPDATE outbox SET state = 'cancelled', reason = 'talk: a copy' WHERE state IN ('queued', 'sending')").run();
      } finally {
        db.close();
      }
    },
  });
  let calls = 0;
  let answers: unknown[] = [];
  try {
    const s = tb.bot.services;
    const d = s.directory;
    if (live && real) {
      const host = env.createHost(real);
      const gateway = createAiGateway({
        db: s.db, clock: tb.clock, settings: s.settings, getSecret: (n) => host.secrets.get(n), log: { warn: () => undefined }, events: s.events,
        promptsRoot: existsSync(join(env.assetsRoot, "prompts")) ? join(env.assetsRoot, "prompts") : AI_PROMPTS_DIR, mediaRoot: join(tb.dir, "media"),
        fetchImpl: (...a) => {
          if (++calls > TALK_MAX_AI_CALLS) return Promise.reject(new Error("talk: the limit of AI calls is reached"));
          return env.fetchImpl(...a);
        },
      });
      tb.ai.extract = (schema, input, o) => gateway.extract(schema, input, o);
      tb.ai.write = (input, o) => gateway.write(input, o);
      tb.ai.classify = (options, input, o) => gateway.classify(options, input, o);
    } else {
      tb.ai.reply((i: AiInput) => i.text !== undefined, () => {
        calls++;
        return answers.shift() ?? { reply: "(AI giả: kịch bản không ghi câu trả lời này)" };
      });
    }
    const person = { source: "person" as const, detail: "talk", at: tb.clock.now() };
    if (script.messages.some((m) => m.where === "staff")) {
      d.upsertGroup({ zaloId: STAFF_GROUP, name: "Nhóm giáo viên (thử)", memberCount: 5 });
      d.classifyGroup(STAFF_GROUP, { kind: "staff", confidence: 1, evidence: person });
      s.settings.setOverride("pipeline", "replyKinds", ["control", "test", "dm", "staff"], "talk", "talk");
    }
    const inFamily = script.messages.filter((m) => m.where === "family");
    if (inFamily.length > 0) {
      d.upsertGroup({ zaloId: FAMILY_GROUP, name: "Nhóm riêng (thử)", memberCount: 4 });
      d.classifyGroup(FAMILY_GROUP, { kind: "private", classId: inFamily.find((m) => m.class !== undefined)?.class ?? "B1.1", confidence: 1, evidence: person });
      s.settings.setOverride("pipeline", "familyReplies", true, "talk", "talk");
    }

    const spent = (): number => (s.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS n FROM ai_calls").get() as { n: number }).n;
    const self = tb.channel.status().account?.id ?? "";
    const startCost = spent();
    for (const [n, m] of script.messages.entries()) {
      if (live && calls >= TALK_MAX_AI_CALLS) {
        env.out(`Dừng: đã đủ ${TALK_MAX_AI_CALLS} lượt gọi AI.`);
        break;
      }
      const who = `talk-${m.from}`;
      const thread = { control, test, staff: STAFF_GROUP, family: FAMILY_GROUP, dm: who }[m.where];
      if (m.role !== undefined) {
        if (m.role === "ph" || m.role === "hs") d.setMemberRole(thread, who, { role: m.role, confidence: 1, evidence: person });
        else if (!d.rolesOf(who).some((r) => r.role === m.role)) d.grantRole(who, m.role, m.class !== undefined && m.where !== "family" ? { classId: m.class } : {});
      }
      const attachments: AttachmentRef[] = [];
      if (m.photo !== undefined) {
        const path = resolve(dirname(file), m.photo);
        const mime = MIME[extname(path).toLowerCase()];
        if (mime === undefined || !existsSync(path)) {
          env.err(`Không dùng được ảnh ${path} (cần tệp jpg, png hoặc webp).`);
          return 1;
        }
        tb.channel.addMedia(`talk-photo-${n}`, new Uint8Array(readFileSync(path)), mime);
        attachments.push({ kind: "photo", refId: `talk-photo-${n}` });
      }
      if (n > 0) await tb.run(m.after * 1000);
      answers = [...(m.ai ?? [])];
      env.out(`\n[${m.where}] ${m.name ?? m.from}: ${m.text}${attachments.length > 0 ? " [ảnh]" : ""}`);
      const msgId = `talk-${n}`;
      const began = Date.now();
      const before = { cost: spent(), calls };
      await tb.say(thread, who, m.text, { msgId, senderName: m.name ?? m.from, attachments, ...(m.where === "dm" ? { threadKind: "user" as const } : {}), ...(m.tag ? { mentions: [self] } : {}) });
      const seconds = (Date.now() - began) / 1000;
      const rows = s.db.prepare("SELECT thread_id, state, not_before, message_json FROM outbox WHERE correlation_id = ? ORDER BY seq").all(`msg:${msgId}`) as { thread_id: string; state: string; not_before: string | null; message_json: string }[];
      for (const r of rows) {
        const notes = [...(r.thread_id !== thread ? [r.thread_id === who ? "nhắn riêng" : "nhóm khác"] : []), ...(r.state === "draft" ? ["nháp"] : []), ...(r.not_before !== null ? ["gửi sau ít phút nếu chưa ai trả lời"] : [])];
        env.out(`  Vinh${notes.length > 0 ? ` (${notes.join(", ")})` : ""}: ${(JSON.parse(r.message_json) as { text?: string }).text ?? ""}`);
      }
      if (rows.length === 0) env.out("  (Vinh im lặng)");
      env.out(`  · ${seconds.toFixed(1)} giây, ${calls - before.calls} lượt AI, ${(spent() - before.cost).toFixed(4)} USD`);
      await tb.flush();
    }
    env.out(`\nTổng: ${calls} lượt AI, ${(spent() - startCost).toFixed(4)} USD. Không gửi gì ra Zalo.`);
    return 0;
  } finally {
    await tb.close();
  }
};
