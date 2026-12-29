import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { AN, BOOK, isRead, markingBot, MINH, read24, reads, sendPhoto, sentTo, TEACHERS, until, type Marking } from "../../test/fixtures/marking-bot.js";

/** Two pieces are marked at the same time: the waiting for the model overlaps, one student's own pieces never do. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isSolve = (i: AiInput): boolean => (i.system ?? "").includes("solve the exercises on");
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Lets every reading and solving take a while, and writes down whose were going on together each time one began. */
function slowly(m: Marking): string[][] {
  const { ai, bot } = m.t;
  const extract = ai.extract.bind(ai);
  const whose = bot.services.db.prepare("SELECT q.student_id AS id FROM f_grading_pages p JOIN f_grading_queue q ON q.submission_id = p.submission_id WHERE p.path = ?");
  const now: string[] = [];
  const together: string[][] = [];
  ai.extract = async (schema, input, o) => {
    if (!isRead(input) && !isSolve(input)) return extract(schema, input, o);
    const { id } = whose.get(input.images?.[0]) as { id: string };
    now.push(id);
    together.push([...now]);
    await pause(150);
    try {
      return await extract(schema, input, o);
    } finally {
      now.splice(now.indexOf(id), 1);
    }
  };
  return together;
}

/** Photos sent one after the other, all of them there before the marking begins. */
async function handedIn(m: Marking, ...who: (typeof MINH)[]): Promise<void> {
  const { busy } = m.ctx.pack;
  busy.add("grading:tick");
  for (const [i, x] of who.entries()) {
    await sendPhoto(m.t, x.group, x.zaloId, i + 1, "workbook ạ");
    await m.t.run(4 * 60_000);
  }
  busy.delete("grading:tick");
}

describe("two pieces at a time", () => {
  it("reads the work of two students together and two pieces of one student in turn, and sends the teachers each piece once", async () => {
    const m = (w = await markingBot());
    m.t.ai.reply(isRead, read24());
    await handedIn(m, MINH, MINH, AN);
    const together = slowly(m);
    await until(m, 22, 10, 50);
    expect(together.some((x) => x.length === 2)).toBe(true);
    for (const x of together) expect(new Set(x).size).toBe(x.length);
    expect(Math.max(...together.map((x) => x.length))).toBe(2);
    const states = m.t.bot.services.db.prepare("SELECT state, COUNT(*) AS n FROM f_grading_queue GROUP BY state").all();
    expect(states).not.toContainEqual(expect.objectContaining({ state: "pending" }));
    const pages = sentTo(m.t, TEACHERS).flatMap((x) => x.images ?? []);
    expect(new Set(pages).size).toBe(pages.length);
    expect(m.ctx.pack.gradings.ofStudent("B2.2", m.an)).toHaveLength(1);
  }, 60_000);

  it("solves a page without a key once for both", async () => {
    const m = (w = await markingBot({ noKey: true }));
    m.t.ai
      .reply(isSolve, { pages: [{ image: 1, page: 24, exercises: ["a", "b"].map((x, e) => ({ exercise: String(e + 1), items: [1, 2, 3, 4, 5].map((i) => ({ item: String(i), answers: [`${x}${i}`], sure: true })) })) }] })
      .reply(isRead, read24());
    m.ctx.pack.solved.sayNone(BOOK, 24, "gv-co-lan");
    await handedIn(m, MINH, AN);
    const together = slowly(m);
    await until(m, 22, 10, 50);
    expect(m.t.ai.calls.filter((c) => isSolve(c.input))).toHaveLength(1);
    expect(together.some((x) => x.length === 2)).toBe(true);
    expect(reads(m.t)).toBeGreaterThanOrEqual(2);
    for (const id of [m.minh, m.an]) expect(m.ctx.pack.gradings.ofStudent("B2.2", id)[0]?.score).toBe(10);
  }, 60_000);
});
