import { cpSync, copyFileSync, appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { AI_PROMPTS_DIR, createAiGateway } from "@linglot/ai";
import { copyDatabase, DB_FILE, foldVi, isMoved, loadMachineConfig, openDatabase, type AiInput, type AttachmentRef, type MachineConfig, type OutgoingMessage, vnParts } from "@linglot/core";
import { z } from "zod";
import type { Command } from "./common.js";

const TALK_USAGE_VI = "Cách dùng: talk --file <kịch bản.json> [--live | --print-prompt] [--data <thư mục dữ liệu>]. Không gửi gì ra Zalo.";
/** With `--live`: at most this many calls to the AI provider, retries included. */
const TALK_MAX_AI_CALLS = 20;

const WHERE = ["control", "test", "staff", "dm", "family", "main"] as const;

/** A scripted conversation. `ai`: what the fake AI answers to this message, in order (without `--live`). */
const talkScriptSchema = z.object({
  /** When the conversation starts; default now. */
  at: z.iso.datetime({ offset: true }).optional(),
  /** Answer with the facts at hand and no tools: what the model alone makes of it, to compare with. */
  plain: z.boolean().optional(),
  messages: z.array(z.object({
    /** Who writes: a label, the same one for the same person. "vinh": he posted this himself (a reminder, a question he passes on); with no text only the time passes. */
    from: z.string().min(1),
    /** Their name as on Zalo ("Gv - Lan"); default the label. */
    name: z.string().optional(),
    /** Their role on the copy: bql, admin, gv, ta, chuyen_mon, staff; ph or hs in `family`. */
    role: z.string().optional(),
    class: z.string().optional(),
    where: z.enum(WHERE).default("test"),
    text: z.string().default(""),
    /** Quotes an earlier message of the script, by its place in the list (0 is the first). */
    quote: z.number().int().min(0).optional(),
    /** Tags another person of the script, by label. */
    to: z.string().optional(),
    /** A tag (@Linglot). */
    tag: z.boolean().default(false),
    /** A photo or PDF file, relative to the script. */
    photo: z.string().optional(),
    /** The child whose private group "family" is, as people say the name; without it nobody knows which child it is. */
    student: z.string().min(1).optional(),
    /** Seconds since the message before; what he writes by himself in that time is printed. */
    after: z.number().min(0).max(86_400).default(20),
    ai: z.array(z.unknown()).optional(),
  })).min(1).max(50),
});
type TalkScript = z.infer<typeof talkScriptSchema>;

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".pdf": "application/pdf" };
const STAFF_GROUP = "talk-staff";
const FAMILY_GROUP = "talk-family";
const MAIN_GROUP = "talk-main";

/** A release carries every prompt in its assets; a checkout keeps the pack's own beside the pack, so they are put together here. */
function promptsFor(assetsRoot: string, tmp: string): string {
  const bundled = join(assetsRoot, "prompts");
  if (existsSync(bundled)) return bundled;
  const all = join(tmp, "prompts");
  for (const from of [AI_PROMPTS_DIR, join(AI_PROMPTS_DIR, "..", "..", "..", "packs", "linglot", "prompts")]) if (existsSync(from)) cpSync(from, all, { recursive: true });
  return all;
}

/** The provider's request as readable text; a photo is only named. */
function readable(body: string): string {
  const b = JSON.parse(body) as { model?: string; system?: string; messages?: { role: string; content: unknown }[]; tools?: { name?: string; description?: string; function?: { name: string; description?: string } }[] };
  const text = (c: unknown): string => (typeof c === "string" ? c : (c as { type?: string; text?: string }[]).map((x) => (x.type === "text" ? (x.text ?? "") : x.type === "image" ? "[ảnh]" : JSON.stringify(x))).join("\n"));
  return [`MODEL: ${b.model ?? ""}`, ...(b.system ? [`--- system ---\n${b.system}`] : []), ...(b.tools?.length ? [`--- CÔNG CỤ ---\n${b.tools.map((t) => t.function ?? t).map((t) => `${t.name ?? ""}: ${t.description ?? ""}`).join("\n")}`] : []), ...(b.messages ?? []).map((m) => `--- ${m.role} ---\n${text(m.content)}`)].join("\n");
}


/**
 * `talk --file <script.json> [--live]`: a scripted conversation with Vinh through the real pipeline, on the fake channel
 * and a temporary copy of the data (deleted afterwards). Prints each answer with its time and cost; nothing reaches Zalo
 * and the machine's own data does not change. `--live` asks the real AI with this machine's stored key, at most 20 calls;
 * without it the fake AI gives the answers the script lists. `--print-prompt` calls nobody either, but writes what each
 * call would have sent (instructions, context, message, word for word) to `<script>.prompt.txt`; its costs are estimates.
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
  const printing = flags["print-prompt"] === true;
  if (live && printing) {
    env.err(TALK_USAGE_VI);
    return 64;
  }
  const promptFile = `${file.replace(/\.json$/iu, "")}.prompt.txt`;
  if (printing) writeFileSync(promptFile, "");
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
  // The class files are read as he reads them for real; a change is answered as if it were made, and goes nowhere.
  const kept = live && real ? env.createHost(real).secrets : undefined;
  // The time the network gives is the script's own: any other would hold back every message to families.
  const readOnly = ((url: string | URL | Request, init?: RequestInit) => {
    const at = new URL(url instanceof Request ? url.url : url);
    const reads = (at.hostname === "sheets.googleapis.com" && (init?.method ?? "GET") === "GET") || at.hostname === "oauth2.googleapis.com";
    if (at.pathname.endsWith(":batchUpdate")) {
      // A change to a class file goes nowhere; what it would have been is shown.
      if (typeof init?.body === "string") env.out(`  (file, chưa ghi) ${init.body}`);
      return Promise.resolve(new Response("{}"));
    }
    // The homework site is asked as he asks it for real: these doors only read.
    if (at.pathname.startsWith("/api/internal/") && (init?.method ?? "GET") === "GET") return env.fetchImpl(url, init);
    // A refusal is shown: read as often as here, Google turns him down now and then.
    if (reads) return env.fetchImpl(url, init).then((r) => (r.ok || env.out(`  (Google từ chối: ${r.status})`), r));
    return at.hostname.endsWith("googleapis.com") ? Promise.reject(new Error("talk: a class file is only read")) : Promise.resolve(new Response(null, { headers: { date: tb.clock.now().toUTCString() } }));
  }) as typeof fetch;
  const tb = await createTestBot({
    ...(kept !== undefined ? { readSecret: (name: string) => (name === "GOOGLE_SA_JSON" || name === "HOMEWORK_SITE_KEY" ? kept.get(name) : Promise.resolve(undefined)), fetchImpl: readOnly } : {}),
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
  /** The tools called for the message being answered. */
  let asked: string[] = [];
  try {
    const s = tb.bot.services;
    const d = s.directory;
    const answer = (): unknown => answers.shift() ?? { reply: "(AI giả: kịch bản không ghi câu trả lời này)" };
    /** Keeps the request instead of sending it, and answers as the script says. */
    const keep = (init: RequestInit | undefined): Promise<Response> => {
      calls++;
      const body = typeof init?.body === "string" ? init.body : "{}";
      appendFileSync(promptFile, `=== ${calls} ===\n${readable(body)}\n\n`);
      const said = answer() as { reply?: string; tools?: { action: string; args?: unknown }[]; silent?: boolean; agreed?: boolean };
      const offered = ((JSON.parse(body) as { tools?: unknown[] }).tools ?? []).length > 0;
      const wanted = [...(said.tools ?? []), ...(said.silent === true ? [{ action: "stay_silent" }] : []), ...(said.agreed === true ? [{ action: "they_agree" }] : [])];
      // With tools on offer an answer is words and calls, as the provider gives them; anywhere else it is the scripted object itself.
      const content = offered ? (said.reply ?? "") : JSON.stringify(said);
      const uses = (offered ? wanted : []).map((t, i) => ({ id: `p${calls}-${i}`, name: t.action.replaceAll(".", "__"), args: ("args" in t ? t.args : undefined) ?? {} }));
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content, tool_calls: uses.map((u) => ({ id: u.id, type: "function", function: { name: u.name, arguments: JSON.stringify(u.args) } })) } }],
        content: [{ type: "text", text: content }, ...uses.map((u) => ({ type: "tool_use", id: u.id, name: u.name, input: u.args }))],
      })));
    };
    if ((live && real) || printing) {
      const host = live && real ? env.createHost(real) : undefined;
      const gateway = createAiGateway({
        db: s.db, clock: tb.clock, settings: s.settings, getSecret: (n) => (host ? host.secrets.get(n) : Promise.resolve("print-prompt")), log: { warn: (o) => env.err(`AI: ${JSON.stringify(o)}`) }, events: s.events,
        promptsRoot: promptsFor(env.assetsRoot, tb.dir), mediaRoot: join(tb.dir, "media"),
        fetchImpl: (...a) => {
          if (printing) return keep(a[1]);
          if (++calls > TALK_MAX_AI_CALLS) return Promise.reject(new Error("talk: the limit of AI calls is reached"));
          // What the provider really answered, beside the script: a reply that could not be used is only understood by looking at it.
          const n = calls;
          return env.fetchImpl(...a).then(async (res) => {
            writeFileSync(`${file.replace(/\.json$/iu, "")}-ai-${n}-${res.status}.txt`, await res.clone().text());
            return res;
          });
        },
      });
      // The reason of a failed call (provider and status, never the key or the text), or a run that failed looks like a bad answer.
      const told = <T>(call: Promise<T>): Promise<T> => call.catch((err: unknown) => {
        env.err(`Lỗi AI: ${err instanceof Error ? err.message : String(err)}`);
        throw err;
      });
      tb.ai.extract = (schema, input, o) => told(gateway.extract(schema, input, o));
      tb.ai.write = (input, o) => told(gateway.write(input, o));
      tb.ai.classify = (options, input, o) => told(gateway.classify(options, input, o));
      // `plain`: the same facts and the same message, but no tool to go on with: what the model alone would answer.
      tb.ai.converse = async (input, o) => {
        const step = await told(gateway.converse(script.plain === true ? { ...input, tools: [] } : input, o));
        asked.push(...step.calls.map((c) => `${c.name} ${JSON.stringify(c.args)}`));
        return step;
      };
    } else {
      tb.ai.reply((i: AiInput) => i.text !== undefined, () => {
        calls++;
        return answer();
      });
    }
    // Zalo's list of groups, as the machine last saw it: without it a fresh look would find him in none.
    tb.channel.groups = d.activeGroups().map((g) => ({ id: g.zaloId, name: g.name, memberCount: g.memberCount ?? 0 }));
    const person = { source: "person" as const, detail: "talk", at: tb.clock.now() };
    // The class's own teachers' group, where what he asks by himself goes too; a made-up one for a class that has none.
    const staffClass = script.messages.find((m) => m.where === "staff" && m.class !== undefined)?.class ?? "B1.1";
    const staffGroup = d.activeGroups().find((g) => g.kind === "teachers" && g.classId === staffClass)?.zaloId ?? STAFF_GROUP;
    if (staffGroup === STAFF_GROUP && script.messages.some((m) => m.where === "staff")) {
      d.upsertGroup({ zaloId: STAFF_GROUP, name: "Nhóm giáo viên (thử)", memberCount: 5 });
      d.classifyGroup(STAFF_GROUP, { kind: "teachers", classId: staffClass, confidence: 1, evidence: person });
    }
    // A class's main group, as after a lesson nobody reported yet: what is posted there is read as the first report.
    const inMain = script.messages.find((m) => m.where === "main")?.class;
    const mainGroup = d.activeGroups().find((g) => g.kind === "main" && g.classId === inMain)?.zaloId ?? MAIN_GROUP;
    if (inMain !== undefined) {
      if (mainGroup === MAIN_GROUP) {
        d.upsertGroup({ zaloId: MAIN_GROUP, name: `${inMain} NHÓM CHÍNH (thử)`, memberCount: 20 });
        d.classifyGroup(MAIN_GROUP, { kind: "main", classId: inMain, confidence: 1, evidence: person });
      }
      const recent = "(SELECT id FROM p_linglot_sessions WHERE class_id = ? AND start_at > ?)";
      const since = new Date(tb.clock.now().getTime() - 86_400_000).toISOString();
      s.db.prepare(`DELETE FROM p_linglot_session_reports WHERE session_id IN ${recent}`).run(inMain, since);
      s.db.prepare(`UPDATE p_linglot_sessions SET status = 'planned', report_at = NULL, recording_url = NULL WHERE id IN ${recent} AND status = 'held'`).run(inMain, since);
    }
    const inFamily = script.messages.filter((m) => m.where === "family");
    let familyGroup = FAMILY_GROUP;
    if (inFamily.length > 0) {
      const classId = inFamily.find((m) => m.class !== undefined)?.class ?? "B1.1";
      const name = inFamily.find((m) => m.student !== undefined)?.student;
      const child = name === undefined ? undefined : (s.db.prepare("SELECT id, name FROM p_linglot_students WHERE class_id = ?").all(classId) as { id: string; name: string }[]).find((x) => foldVi(x.name).endsWith(foldVi(name)));
      if (name !== undefined && child === undefined) env.err(`Không thấy ${name} trong lớp ${classId}.`);
      // The child's own group with what was really said there, when the copy has one.
      familyGroup = d.activeGroups().find((g) => child !== undefined && g.kind === "private" && g.subjectId === child.id)?.zaloId ?? FAMILY_GROUP;
      if (familyGroup === FAMILY_GROUP) {
        d.upsertGroup({ zaloId: FAMILY_GROUP, name: "Nhóm riêng (thử)", memberCount: 4 });
        d.classifyGroup(FAMILY_GROUP, { kind: "private", classId, ...(child ? { subjectId: child.id } : {}), confidence: 1, evidence: person });
      }
      d.setVoice(familyGroup, true, "talk");
    }

    const spent = (): number => (s.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS n FROM ai_calls").get() as { n: number }).n;
    const self = tb.channel.status().account?.id ?? "";
    const startCost = spent();
    let seen = (s.db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM outbox").get() as { n: number }).n;
    /** What he wrote by himself since the last look (a reminder, a question to a teacher), sent or only drafted. His answers are printed with their messages. */
    const byHimself = (): void => {
      const rows = s.db.prepare("SELECT seq, thread_id, state, created_at, correlation_id, message_json FROM outbox WHERE seq > ? ORDER BY seq").all(seen) as { seq: number; thread_id: string; state: string; created_at: string; correlation_id: string; message_json: string }[];
      for (const r of rows) {
        seen = r.seq;
        if (/^(?:msg:)?talk-/u.test(r.correlation_id)) continue;
        const m = JSON.parse(r.message_json) as OutgoingMessage;
        const at = vnParts(new Date(r.created_at));
        const two = (x: number): string => String(x).padStart(2, "0");
        env.out(`  (tự nhắn ${two(at.d)}/${two(at.m)} ${two(at.hh)}:${two(at.mm)}, ${d.group(r.thread_id)?.name ?? "nhắn riêng"}, ${r.state}${m.pin ? ", ghim" : ""}) ${m.pin?.text ?? m.text ?? ""}${m.images?.length ? ` [${m.images.length} ảnh]` : ""}`);
      }
    };
    for (const [n, m] of script.messages.entries()) {
      if (live && calls >= TALK_MAX_AI_CALLS) {
        env.out(`Dừng: đã đủ ${TALK_MAX_AI_CALLS} lượt gọi AI.`);
        break;
      }
      const who = `talk-${m.from}`;
      const thread = { control, test, staff: staffGroup, family: familyGroup, main: mainGroup, dm: who }[m.where];
      if (m.role !== undefined) {
        if (m.role === "ph" || m.role === "hs") d.setMemberRole(thread, who, { role: m.role, confidence: 1, evidence: person });
        else if (!d.rolesOf(who).some((r) => r.role === m.role)) d.grantRole(who, m.role, m.class !== undefined && m.where !== "family" ? { classId: m.class } : {});
      }
      if (m.from === "vinh") {
        if (n > 0) await tb.run(m.after * 1000);
        byHimself();
        if (m.text === "") continue;
        env.out(`\n[${m.where}] Vinh: ${m.text}`);
        s.outbox.enqueue({ threadId: thread, threadKind: m.where === "dm" ? "user" : "group", text: m.text }, { priority: 1, idempotencyKey: `talk:${n}`, feature: "core-pipeline", correlationId: `talk-${n}` });
        await tb.flush();
        continue;
      }
      const attachments: AttachmentRef[] = [];
      if (m.photo !== undefined) {
        const path = resolve(dirname(file), m.photo);
        const mime = MIME[extname(path).toLowerCase()];
        if (mime === undefined || !existsSync(path)) {
          env.err(`Không dùng được ảnh ${path} (cần tệp jpg, png, webp hoặc pdf).`);
          return 1;
        }
        tb.channel.addMedia(`talk-photo-${n}`, new Uint8Array(readFileSync(path)), mime);
        attachments.push(mime === "application/pdf" ? { kind: "file", name: basename(path), refId: `talk-photo-${n}` } : { kind: "photo", refId: `talk-photo-${n}` });
      }
      if (n > 0) await tb.run(m.after * 1000);
      byHimself();
      answers = [...(m.ai ?? [])];
      asked = [];
      env.out(`\n[${m.where}] ${m.name ?? m.from}: ${m.text}${attachments.length > 0 ? " [ảnh]" : ""}`);
      const msgId = `talk-${n}`;
      const quoteOf = (at: number | undefined): { quote?: { msgId: string; senderId: string; senderName: string; text: string } } => {
        const q = at === undefined ? undefined : script.messages[at];
        if (q === undefined) return {};
        const his = q.from === "vinh" ? (s.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key = ?").get(`talk:${at}`) as { id: string | null } | undefined)?.id : undefined;
        return { quote: { msgId: his ?? `talk-${at}`, senderId: q.from === "vinh" ? self : `talk-${q.from}`, senderName: q.name ?? q.from, text: q.text } };
      };
      const began = Date.now();
      const before = { cost: spent(), calls };
      await tb.say(thread, who, m.text, { msgId, senderName: m.name ?? m.from, attachments, ...(m.where === "dm" ? { threadKind: "user" as const } : {}), ...(m.tag || m.to !== undefined ? { mentions: [...(m.tag ? [self] : []), ...(m.to !== undefined ? [`talk-${m.to}`] : [])] } : {}), ...quoteOf(m.quote) });
      const seconds = (Date.now() - began) / 1000;
      const rows = s.db.prepare("SELECT thread_id, state, not_before, message_json, reaction_json FROM outbox WHERE correlation_id = ? ORDER BY seq").all(`msg:${msgId}`) as { thread_id: string; state: string; not_before: string | null; message_json: string; reaction_json: string | null }[];
      for (const r of rows) {
        const { pin, text } = JSON.parse(r.message_json) as OutgoingMessage;
        const notes = [...(r.thread_id !== thread ? [r.thread_id === who ? "nhắn riêng" : "nhóm khác"] : []), ...(r.state === "draft" ? ["nháp"] : []), ...(pin ? ["ghim"] : []), ...(r.not_before !== null ? ["gửi sau ít phút nếu chưa ai trả lời"] : [])];
        env.out(`  Vinh${notes.length > 0 ? ` (${notes.join(", ")})` : ""}: ${r.reaction_json !== null ? (JSON.parse(r.reaction_json) as { emoji: string }).emoji : (pin?.text ?? text ?? "")}`);
      }
      // The pictures he would send, kept beside the script: the copy of the data is deleted afterwards.
      const drawn = rows.flatMap((r) => (JSON.parse(r.message_json) as { images?: string[] }).images ?? []).filter((p) => existsSync(p));
      drawn.forEach((p, k) => {
        const kept = file.replace(/\.json$/iu, "") + `-${n}-${k}${extname(p)}`;
        copyFileSync(p, kept);
        env.out(`  Vinh: [ảnh ${kept}]`);
      });
      if (rows.length === 0) env.out("  (Vinh im lặng)");
      if (m.where === "main") {
        const kept = s.db.prepare("SELECT session_id, fields_json, ratings_json, absentees_json, unparsed_json FROM p_linglot_session_reports WHERE msg_id = ?").get(msgId) as Record<string, string> | undefined;
        env.out(kept === undefined ? "  (không ghi thành báo cáo buổi học)" : `  Đã ghi báo cáo: ${Object.values(kept).join("\n    ")}`);
      }
      if (asked.length > 0) env.out(`  → ${asked.join("; ")}`);
      env.out(`  · ${seconds.toFixed(1)} giây, ${calls - before.calls} lượt AI, ${(spent() - before.cost).toFixed(4)} USD`);
      await tb.flush();
    }
    env.out(`\nTổng: ${calls} lượt AI, ${(spent() - startCost).toFixed(4)} USD. Không gửi gì ra Zalo.`);
    if (printing) env.out(`Nguyên văn lời nhắc của từng lượt: ${promptFile}`);
    return 0;
  } finally {
    await tb.close();
  }
};
