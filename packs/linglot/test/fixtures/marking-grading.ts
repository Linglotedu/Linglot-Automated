import { createCanvas } from "@napi-rs/canvas";
import { vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { GradingStore } from "../../src/domain/gradings.js";
import { AnswerKeyStore, ClassBooks } from "../../src/domain/keys.js";
import { type KeyItem } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { type Ctx } from "../../features/grading/engine.js";

/* A class whose Workbooks are marked, set up straight in the stores, for the tests of reading and scoring. */

export const FEATURE = "grading";
export const CLASS = "B2.2";
export const WEEK = "2026-W52";
export const GV = "gv-co-lan";
export const STUDENT = "hs-minh";
/** Made-up ids: Minh's private group (confirmed) and the book of B2. */
export const PG = "g-pg-b2-2-minh";
export const BOOK = "book-b2-sb";

export type Bus = {
  emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void>;
  on<K extends keyof LinglotEvents>(name: K, fn: (e: LinglotEvents[K]) => void): void;
};
export const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;

export type World = { t: TestBot; minh: string; an: string; workbook: string; keyId: string };

/** Page 24's key: exercise 1 and exercise 2, ten items each ("a1" … "b10"). */
export const KEY_24: KeyItem[] = [
  ...Array.from({ length: 10 }, (_, i) => ({ exercise: "1", item: String(i + 1), answers: [`a${i + 1}`] })),
  ...Array.from({ length: 10 }, (_, i) => ({ exercise: "2", item: String(i + 1), answers: [`b${i + 1}`] })),
];

/**
 * Tuesday 22/12/2026 10:00. B2.2 (cô Lan; the bot is its TA) works from BOOK; Minh's private group is confirmed. This
 * week's only homework is "Workbook trang 24", due Friday; page 24 has an approved key unless `noKey`.
 */
export async function gradingBot(o: { mode?: Mode; noKey?: boolean; title?: string; answers?: boolean } = {}): Promise<World> {
  const t = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 22, 10, 0),
    enabled: ["submissions", FEATURE],
    modes: { submissions: "auto", [FEATURE]: o.mode ?? "auto" },
    ...(o.answers === true ? { settings: { "qa.answers": true } } : {}),
    heartbeatMs: 3_600_000,
  });

  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [minh, an] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê An", row: 2 }]).map((s) => s.id) as [string, string];
  const at = t.clock.now();
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 3 });
  d.classifyGroup(PG, { kind: "private", classId: CLASS, subjectId: minh, confidence: 1, evidence: { source: "person", detail: "test", at } });
  d.setMemberRole(PG, STUDENT, { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at } });
  const workbook = new WeekStore({ db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: o.title ?? "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
  new ClassBooks({ db, clock: t.clock, configured: () => ({}) }).set(CLASS, BOOK, GV);
  let keyId = "";
  if (o.noKey !== true) keyId = approveKey(t, 24, KEY_24);
  return { t, minh, an, workbook, keyId };
}

export const keys = (t: TestBot, emit = false) =>
  new AnswerKeyStore({ db: t.bot.services.db, clock: t.clock, emit: emit ? (n, p) => void bus(t).emit(n, p) : () => {} });
export function approveKey(t: TestBot, page: number, items: KeyItem[], emit = false): string {
  const k = keys(t, emit);
  return k.approve(k.draft({ bookId: BOOK, page, items, by: GV }).id, GV).id;
}
export const gradings = (t: TestBot) => new GradingStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
export const subs = (t: TestBot) => new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: (n, p) => void bus(t).emit(n, p) });
export const allGradings = (t: TestBot) => t.bot.services.db.prepare("SELECT id, submission_id, state FROM p_linglot_gradings ORDER BY created_at, rowid").all() as { id: string; submission_id: string; state: string }[];
export const queue = (t: TestBot) => t.bot.services.db.prepare("SELECT submission_id, state, reason FROM f_grading_queue ORDER BY created_at, rowid").all() as { submission_id: string; state: string; reason: string | null }[];
export const budgetAlerts = (t: TestBot) => (t.bot.services.db.prepare("SELECT key FROM alerts WHERE key LIKE 'grading-budget:%'").all() as { key: string }[]).map((r) => r.key);
export const isAnswersRead = (input: AiInput): boolean => (input.images?.length ?? 0) > 0 && /student's workbook page|no page of the class's book/.test(input.system ?? "");
export const reads = (t: TestBot) => t.ai.calls.filter((c) => c.method === "extract" && isAnswersRead(c.input)).length;
export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/**
 * Waits (in real time) until the grading tick is not running: it reads files and draws pages, which takes real time
 * while the test clock stands still, and the scheduler does not start a tick while the last one runs.
 */
export async function idle(t: TestBot): Promise<void> {
  const busy = ctxOf(t).pack.busy;
  // Counted in waits, not read from a clock: about half a minute at the most.
  for (let i = 0; i < 750; i++) {
    await pause(20);
    if (!busy.has("grading:tick")) {
      await pause(20);
      if (!busy.has("grading:tick")) return;
    }
  }
  throw new Error("the grading tick did not finish");
}
/** `m` minutes on the test clock, then one more minute once the tick that started is over, so it saw everything. */
export const minutes = async (t: TestBot, m: number): Promise<void> => {
  for (const step of [m, 1]) {
    await t.run(step * 60_000);
    await t.flush();
    await idle(t);
  }
};
/** The feature's context, as its jobs see it (for the reads the GV's batch message uses). */
export const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;

/** A drawn workbook page: blocks of "handwriting" placed from a seed, so two seeds are two different pages. */
export async function pagePhoto(seed: number): Promise<Buffer> {
  const c = createCanvas(900, 1200);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900, 1200);
  g.fillStyle = "#000000";
  let r = seed;
  const rand = (): number => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 120; y < 1100; y += 60) {
    for (let x = 60; x < 780; ) {
      const w = 30 + Math.floor(rand() * 140);
      if (rand() > 0.35) g.fillRect(x, y, w, 18);
      x += w + 25;
    }
  }
  return c.encode("jpeg", 90);
}

/** What the vision tier reads on page 24: 18 right, b9 wrong ("went"), b10 read with confidence 0.5. */
export const READ_24 = {
  page: 24,
  exercises: [
    { exercise: "1", items: Array.from({ length: 10 }, (_, i) => ({ item: String(i + 1), answer: `a${i + 1}`, confidence: 0.95, box: { x: 0.1, y: 0.05 * (i + 1), w: 0.2, h: 0.04 } })) },
    {
      exercise: "2",
      items: Array.from({ length: 10 }, (_, i) => ({ item: String(i + 1), answer: i === 8 ? "went" : `b${i + 1}`, confidence: i === 9 ? 0.5 : 0.95 })),
    },
  ],
};

export const photo = (ref: string): AttachmentRef => ({ kind: "photo", refId: ref, url: `https://photo.example.test/${ref}.jpg` });

/** Minh's photo in his private group, as the family sends it (the submissions feature records it). */
export async function sendPhoto(t: TestBot, ref: string, seed: number, msgId: string): Promise<void> {
  t.channel.addMedia(ref, await pagePhoto(seed), "image/jpeg");
  await t.say(PG, STUDENT, "", { msgId, attachments: [photo(ref)] });
}

/** Homework recorded straight in the store (received at `at`), with its photo, as the submissions feature leaves it. */
export async function handIn(t: TestBot, w: World, o: { ref: string; seed: number; at: Date; studentId?: string }): Promise<string> {
  t.channel.addMedia(o.ref, await pagePhoto(o.seed), "image/jpeg");
  const s = subs(t).record({ studentId: o.studentId ?? w.minh, classId: CLASS, isoWeek: WEEK, assignmentId: w.workbook, mediaIds: [o.ref], receivedAt: o.at, sourceMsgId: `msg-${o.ref}`, classifiedBy: "person", confidence: 1 });
  t.bot.services.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run(`msg-${o.ref}`, s.id, JSON.stringify([photo(o.ref)]), o.at.toISOString());
  return s.id;
}
