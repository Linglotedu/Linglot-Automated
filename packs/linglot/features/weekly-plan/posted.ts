import { z } from "zod";
import { aiIsAway, foldVi, vnParts, type AttachmentRef, type Bi, type IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { dayName, parsePlanTab, readCell, weekSpan, type CellReading, type PlanWork } from "../../src/sheets/plan-tab.js";
import { FEATURE_ID, isoWeekOf, modeOf, oneLine, postTaskKey, settingsOf, thisMonday, type Ctx } from "./engine.js";
import { followed, hashOf, type FollowedDay } from "./follow.js";

export const PICTURE_PROMPT = "plan-picture";
const MAX_IMAGES = 4;

/** A day as a posted plan has it. */
type PostedDay = { date: string; text: string };

/** A typed plan as rows of a tab: "Thứ 2: Nộp Shadowing" becomes a day and its work. */
const rowsOf = (text: string): string[][] =>
  text.split("\n").map((line) => {
    const day = /^\s*(thứ\s*[2-7]|t[2-7]|cn|chủ\s*nhật)\s*[:|.-]\s*(.*)$/iu.exec(line);
    return day ? [day[1] as string, day[2] as string] : [line];
  });

/**
 * A staff member of the class posted in its main group. The week's plan typed out is the plan itself; a picture on the weekend
 * (or any day with the words "kế hoạch tuần") may be, and is looked at by the next tick.
 */
export function onMainGroup(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true) return;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main") || !ctx.pack.people.isStaffOf(e.senderId, cls.id)) return;
  const text = (e.text ?? "").normalize("NFC");
  const named = foldVi(text).includes("ke hoach tuan");
  const photos = e.attachments.filter((a) => a.kind === "photo");
  const weekend = vnParts(e.at).weekday >= 6;
  if (!named && (photos.length === 0 || !weekend)) return;

  // Saturday and Sunday speak of the coming week, the other days of the week they are in, unless the post names its dates.
  const typed = named ? parsePlanTab(rowsOf(text), vnDay(e.at)).weeks[0] : undefined;
  const monday = typed?.monday ?? addDays(thisMonday(e.at), weekend ? 7 : 0);
  if (monday < thisMonday(e.at)) return;
  if (photos.length > 0) {
    ctx.db
      .prepare("INSERT INTO f_weekly_plan_pictures (msg_id, class_id, monday, sender_id, attachments_json, state, at) VALUES (?, ?, ?, ?, ?, 'new', ?) ON CONFLICT DO NOTHING")
      .run(e.msgId, cls.id, monday, e.senderId, JSON.stringify(photos), e.at.toISOString());
    return;
  }
  // "Kế hoạch tuần này cô gửi sau nhé" is talk about the plan, not the plan.
  if (!typed || typed.days.length < 3) return;
  ctx.db.prepare("UPDATE f_weekly_plan_pictures SET days_json = NULL WHERE class_id = ? AND monday = ?").run(cls.id, monday);
  ctx.db
    .prepare("INSERT INTO f_weekly_plan_pictures (msg_id, class_id, monday, sender_id, attachments_json, state, at, days_json) VALUES (?, ?, ?, ?, '[]', 'plan', ?, ?) ON CONFLICT DO NOTHING")
    .run(e.msgId, cls.id, monday, e.senderId, e.at.toISOString(), JSON.stringify(typed.days.map((d) => ({ date: d.date, text: d.text }))));
  markPosted(ctx, cls, monday, e.senderId, e.at);
}

/** The plan is in the main group: who and when, and the teachers' task is done. Only the first post of a week counts. */
function markPosted(ctx: Ctx, cls: ClassRecord, monday: string, by: string, at: Date): void {
  const week = isoWeekOf(monday);
  ctx.pack.teacherTasks.done(postTaskKey(cls.id, week));
  if (ctx.pack.weeks.get(cls.id, week)?.postedByPerson !== undefined) return;
  ctx.pack.weeks.upsert(cls.id, week, { postedByPerson: { by, at: at.toISOString() }, planPostedAt: at.toISOString(), status: "posted" }, FEATURE_ID);
  ctx.pack.emit("week.posted", { classId: cls.id, isoWeek: week, by, at });
}

// --- the post against the file --------------------------------------------------------------------------------------------------------

const kindsOf = (work: PlanWork[]): string => [...new Set(work.map((w) => w.kind))].sort().join(",");

/** True when the two say different things about the day: the lesson, its hour or number, or the work to hand in. Wording does not count. */
function differs(a: CellReading, b: FollowedDay): boolean {
  const file = readCell(b.text);
  if (a.unread.length > 0 || file.unread.length > 0) return false;
  const la = a.lessons[0];
  const lb = b.lessons[0];
  if ((la === undefined) !== (lb === undefined)) return true;
  if (la && lb && ((la.start !== undefined && la.start !== lb.start) || (la.n !== undefined && file.lessons[0]?.n !== undefined && la.n !== file.lessons[0].n))) return true;
  return kindsOf(a.work) !== kindsOf(file.work);
}

/** A plan was posted in the class's main group after `since` and is still to be compared with the file. */
export const postedSince = (ctx: Ctx, classId: string, since: Date): boolean =>
  ctx.db.prepare("SELECT 1 FROM f_weekly_plan_pictures WHERE class_id = ? AND days_json IS NOT NULL AND at > ? LIMIT 1").get(classId, since.toISOString()) !== undefined;

type Post = { msg_id: string; monday: string; attachments_json: string; at: string; days_json: string };

/** The plans of these weeks that were posted before the file was read (`readAt`) and are still to be compared with it, by their Monday. */
export function postsToCompare(ctx: Ctx, classId: string, from: string, readAt: Date): Map<string, Post> {
  const rows = ctx.db
    .prepare("SELECT msg_id, monday, attachments_json, at, days_json FROM f_weekly_plan_pictures WHERE class_id = ? AND days_json IS NOT NULL AND monday >= ? AND at <= ? ORDER BY at")
    .all(classId, from, readAt.toISOString()) as Post[];
  return new Map(rows.map((r) => [r.monday, r]));
}

/**
 * What a teacher posted against the file as it has just been read. A post that agrees with it is done, and so is one they were
 * asked about; the others are compared again at every reading, until the question is asked. Returns the questions that stand now.
 */
export function comparePosts(ctx: Ctx, cls: ClassRecord, posts: ReadonlyMap<string, Post>): string[] {
  return [...posts].flatMap(([monday, p]) => {
    const file = followed(ctx, cls.id, monday);
    if (!file) return [];
    const asked = ctx.pack.sheetProblems.wasSaid(cls.id, `plan-post:${monday}:`, new Date(p.at));
    const what = p.attachments_json === "[]" ? { vi: "bản", en: "text" } : { vi: "ảnh", en: "picture" };
    const q = asked ? undefined : difference(monday, file, JSON.parse(p.days_json) as PostedDay[], what);
    if (q === undefined) {
      ctx.db.prepare("UPDATE f_weekly_plan_pictures SET days_json = NULL WHERE msg_id = ?").run(p.msg_id);
      return [];
    }
    ctx.pack.sheetProblems.note({ classId: cls.id, ...q });
    return [q.key];
  });
}

/** What the plan posted in the main group and the file say differently, as a question. Days the post does not show are left out. */
function difference(monday: string, file: readonly FollowedDay[], posted: readonly PostedDay[], what: Bi): { key: string; text: Bi } | undefined {
  const vi: string[] = [];
  const en: string[] = [];
  for (const p of posted) {
    const f = file.find((d) => d.date === p.date);
    if (!f || p.text.trim() === "" || !differs(readCell(p.text), f)) continue;
    const day = dayName(p.date);
    const [there, here] = [oneLine(p.text), oneLine(f.text)];
    vi.push(`${day.vi} trên nhóm ghi “${there}”, trong file ${here === "" ? "để trống" : `ghi “${here}”`}`);
    en.push(`${day.en}: the group says “${there}”, the file ${here === "" ? "is empty" : `says “${here}”`}`);
  }
  if (vi.length === 0) return undefined;
  return {
    key: `plan-post:${monday}:${hashOf(vi)}`,
    text: {
      vi: `${what.vi} kế hoạch tuần ${weekSpan(monday)} trên nhóm chính khác file: ${vi.join("; ")}. Em theo bên nào ạ?`,
      en: `the plan ${what.en} of ${weekSpan(monday)} in the main group differs from the file: ${en.join("; ")}. Which one is right?`,
    },
  };
}

// --- pictures ---------------------------------------------------------------------------------------------------------------------------

const pictureSchema = z.object({
  isPlan: z.boolean(),
  /** The first date of the week, "28/12", when the picture shows it. */
  from: z.string().nullish(),
  days: z.array(z.object({ day: z.number().int().min(1).max(7), text: z.string() })).max(7).nullish(),
});

type PictureRow = { msg_id: string; monday: string; sender_id: string; attachments_json: string; at: string };

/** Looks at the pictures staff posted, one per minute and class, until one is the week's plan (`pictureReads` at most); what that one says is kept for `comparePosts`. */
export async function readPictures(ctx: Ctx, cls: ClassRecord): Promise<void> {
  const row = ctx.db.prepare("SELECT msg_id, monday, sender_id, attachments_json, at FROM f_weekly_plan_pictures WHERE class_id = ? AND state = 'new' ORDER BY at LIMIT 1").get(cls.id) as PictureRow | undefined;
  if (!row) return;
  const end = (state: "new" | "plan" | "other" | "failed" | "left"): void => void ctx.db.prepare("UPDATE f_weekly_plan_pictures SET state = ? WHERE msg_id = ?").run(state, row.msg_id);
  const read = (ctx.db.prepare("SELECT state FROM f_weekly_plan_pictures WHERE class_id = ? AND monday = ? AND state NOT IN ('new', 'left')").all(cls.id, row.monday) as { state: string }[]).map((r) => r.state);
  if (read.includes("plan") || read.length >= settingsOf(ctx, cls.id).pictureReads) {
    end("left");
    return;
  }
  // Read once: whatever happens next, the picture is not sent to the AI again.
  end("failed");
  let got: z.infer<typeof pictureSchema>;
  try {
    const images: string[] = [];
    for (const a of (JSON.parse(row.attachments_json) as AttachmentRef[]).slice(0, MAX_IMAGES)) {
      const f = await ctx.media.get(a);
      if (f.mime.startsWith("image/")) images.push(f.path);
    }
    if (images.length === 0) return;
    got = await ctx.ai.extract(pictureSchema, { images, system: `Tuần / week: ${weekSpan(row.monday)}` }, { tier: "vision", feature: FEATURE_ID, prompt: PICTURE_PROMPT, background: true, effort: "none", maxTokens: 1024 });
  } catch (err) {
    // Nobody looked at it: it waits for the AI.
    if (aiIsAway(err)) end("new");
    else ctx.log.warn({ classId: cls.id, err: msgOf(err) }, "a picture in the main group could not be read; it is not compared with the plan");
    return;
  }
  // Last week's plan posted again says nothing about the coming one.
  const last = addDays(row.monday, -7);
  const from = /^(\d{1,2})\/(\d{1,2})/u.exec(got.from ?? "");
  if (!got.isPlan || (from && Number(from[1]) === Number(last.slice(8)) && Number(from[2]) === Number(last.slice(5, 7)))) {
    end("other");
    return;
  }
  end("plan");
  const days = (got.days ?? []).map((d): PostedDay => ({ date: addDays(row.monday, d.day - 1), text: d.text }));
  ctx.db.prepare("UPDATE f_weekly_plan_pictures SET days_json = ? WHERE msg_id = ?").run(JSON.stringify(days), row.msg_id);
  markPosted(ctx, cls, row.monday, row.sender_id, new Date(row.at));
}
