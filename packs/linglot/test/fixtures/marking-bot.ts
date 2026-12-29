import { createCanvas } from "@napi-rs/canvas";
import { vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import type { Ctx } from "../../features/grading/engine.js";
import { ClassBooks, type KeyItem } from "../../src/domain/keys.js";
import { ClassStore, createLinglotPack, StudentStore, WeekStore } from "../../src/index.js";

/*
 * A class whose Workbooks Vinh marks, invented: B2.2, main teacher cô Lan, with its teacher group and the private groups of two
 * students. This week's homework is Workbook page 24; its key is in place.
 */

export const CLASS = "B2.2";
export const WEEK = "2026-W52";
export const GV = "gv-co-lan";
export const TEACHERS = "g-gv-b2-2";
export const BOOK = "Prepare 5";
export const MINH = { zaloId: "hs-minh", group: "g-pg-minh", name: "Đỗ Đức Minh" };
export const AN = { zaloId: "hs-an", group: "g-pg-an", name: "Lê An" };

/** Page 24's key: exercise 1 and exercise 2, five items each ("a1" … "b5"). */
export const KEY_24: KeyItem[] = ["a", "b"].flatMap((x, e) => [1, 2, 3, 4, 5].map((n) => ({ exercise: String(e + 1), item: String(n), answers: [`${x}${n}`] })));

export type Marking = { t: TestBot; minh: string; an: string; ctx: Ctx };

/** `answers`: he talks with families, so he asks a student about an answer he cannot read; the centre leaves families' questions to the teachers. */
export async function markingBot(o: { mode?: Mode; modes?: Record<string, Mode>; at?: Date; noKey?: boolean; title?: string; answers?: boolean } = {}): Promise<Marking> {
  const t = await createTestBot({
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 22, 10, 0),
    enabled: ["group-registry", "submissions", "grading", ...Object.keys(o.modes ?? {})],
    modes: { submissions: "auto", grading: o.mode ?? "auto", ...o.modes },
    ...(o.answers === true ? { settings: { "qa.answers": true } } : {}),
    heartbeatMs: 3_600_000,
  });
  const { db, directory: d } = t.bot.services;
  const quiet = { db, clock: t.clock, emit: () => undefined };
  new ClassStore({ ...quiet, directory: d }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [minh, an] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: MINH.name, row: 1 }, { name: AN.name, row: 2 }]).map((s) => s.id) as [string, string];
  const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: TEACHERS, name: `GV ${CLASS}`, memberCount: 2 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence });
  for (const [who, id] of [[MINH, minh], [AN, an]] as const) {
    d.upsertGroup({ zaloId: who.group, name: `${CLASS}. ${who.name}`, memberCount: 3 });
    d.classifyGroup(who.group, { kind: "private", classId: CLASS, subjectId: id, confidence: 1, evidence });
    d.setMemberRole(who.group, who.zaloId, { role: "hs", confidence: 1, evidence });
  }
  new WeekStore(quiet).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: o.title ?? "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
  new ClassBooks({ db, clock: t.clock, configured: () => ({}) }).set(CLASS, BOOK, GV);
  const ctx = t.bot.services.plugins.ctxOf("grading") as unknown as Ctx;
  if (o.noKey !== true) addKey({ t, minh, an, ctx }, 24, KEY_24);
  return { t, minh, an, ctx };
}

export function addKey(w: Marking, page: number, items: KeyItem[]): string {
  return w.ctx.pack.keys.approve(w.ctx.pack.keys.draft({ bookId: BOOK, page, items, by: GV }).id, GV).id;
}
/** The eval set was run for the level: 99 % of the items on 30 pages. */
export const recordEval = (w: Marking): void => w.ctx.pack.accuracy.evals.record([{ level: "B2", pages: 30, items: 300, itemsAgreed: 297, runAt: w.t.clock.now() }]);

/** A drawn page with "handwriting" placed from a seed, so two seeds are two different pages; `width` in pixels. With `pages` 2 an open book; seed 0 is an empty sheet. */
export async function pagePhoto(seed: number, width = 900, pages = 1): Promise<Buffer> {
  const c = createCanvas(width * pages, (width * 4) / 3);
  const g = c.getContext("2d");
  g.scale(width / 900, width / 900);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900 * pages, 1200);
  g.fillStyle = "#000000";
  let r = seed;
  const rand = (): number => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  // An empty sheet: every place on it is taken as it was read.
  for (let y = seed === 0 ? 1100 : 120; y < 1100; y += 60) {
    for (let x = 60; x < 780; ) {
      const w = 30 + Math.floor(rand() * 140);
      if (rand() > 0.35) for (let p = 0; p < pages; p++) g.fillRect(x + 900 * p, y, w, 18);
      x += w + 25;
    }
  }
  return c.encode("jpeg", 90);
}

export const photo = (ref: string): AttachmentRef => ({ kind: "photo", refId: ref, url: `https://photo.example.test/${ref}.jpg` });
let n = 0;
/** A photo someone sends in a group, as the family or a teacher does. */
export async function sendPhoto(t: TestBot, thread: string, who: string, seed: number, text = "", width?: number, pages?: number): Promise<string> {
  const ref = `ph-${++n}`;
  t.channel.addMedia(ref, await pagePhoto(seed, width, pages), "image/jpeg");
  await t.say(thread, who, text, { msgId: `m-${ref}`, attachments: [photo(ref)] });
  return `m-${ref}`;
}

type Over = Record<string, { answer?: string; confidence?: number; other?: string }>;
/** Page 24 as the vision tier reads it: all right but for what `over` changes ("2/5": …). */
export const read24 = (over: Over = {}): unknown => ({
  page: 24,
  exercises: ["a", "b"].map((x, e) => ({
    exercise: String(e + 1),
    items: [1, 2, 3, 4, 5].map((i) => ({ item: String(i), answer: `${x}${i}`, confidence: 0.95, box: { x: 0.1 + 0.4 * e, y: 0.12 * i, w: 0.2, h: 0.04 }, ...over[`${e + 1}/${i}`] })),
  })),
});
export const isRead = (i: AiInput): boolean => (i.images?.length ?? 0) > 0 && /student's workbook page|no page of the class's book/.test(i.system ?? "");
export const reads = (t: TestBot): number => t.ai.calls.filter((c) => c.method === "extract" && isRead(c.input)).length;

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Waits in real time until the jobs that read files and draw pages are over: the test clock stands still for them. */
export async function idle(w: Marking): Promise<void> {
  const busy = w.ctx.pack.busy;
  const running = (): boolean => busy.has("grading:tick") || busy.has("answer-keys:files");
  for (let quiet = 0, i = 0; quiet < 2 && i < 1500; i++) {
    await pause(20);
    quiet = running() ? 0 : quiet + 1;
  }
  if (running()) throw new Error("the marking did not finish");
  await w.t.flush();
}
/** Runs to a Vietnam time of December 2026, giving the jobs of the last two minutes time to finish. */
export async function until(w: Marking, d: number, h: number, m: number): Promise<void> {
  const left = vnDate(2026, 12, d, h, m).getTime() - w.t.clock.now().getTime();
  await w.t.run(Math.max(0, left - 120_000));
  for (const ms of [left > 120_000 ? 60_000 : Math.max(0, left - 60_000), Math.min(left, 60_000)]) {
    await idle(w);
    await w.t.run(ms);
  }
  await idle(w);
}

export const sentTo = (t: TestBot, thread: string) => t.channel.sent.filter((m) => m.threadId === thread);
export const textsTo = (t: TestBot, thread: string): string[] => sentTo(t, thread).map((m) => m.text ?? "");
/** The Zalo id of the last message to a thread that carried a picture, to reply to it. */
export const lastPicture = (t: TestBot, thread: string): string =>
  (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND sent_msg_id IS NOT NULL AND message_json LIKE '%\"images\"%' ORDER BY rowid DESC LIMIT 1").get(thread) as { id: string }).id;
