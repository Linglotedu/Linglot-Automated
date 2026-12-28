import { isoWeekVn, type AttachmentRef, type IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, atTime, vnDay } from "../../src/domain/calendar.js";
import { recordingUrlIn, reportHeadingOf, surelyReport, textWithLinks } from "../../src/domain/report-parse.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { parsePlanTab, readCell, stageIn, typedRows } from "../../src/sheets/plan-tab.js";
import type { PlannedDay, PostKind } from "./check.js";
import { DAY, IS_WATCHED, isWatched, MIN, modeOf, TRIES, watched, type Ctx } from "./engine.js";

/** So many letters, and a message without a picture, a file or a link is more than “dạ vâng ạ”. */
const WORDS = 40;
/** A plan typed out has at least so many days. */
const PLAN_DAYS = 3;
/**
 * Raised when the rules or the question get better: what was read before is then taken in once more, so that the next tables do not stand
 * on the older reading.
 */
const READING = 2;
/** The link by which a lesson is joined, on Zoom or Google Meet. */
const JOIN = /zoom\.us\/(?:j|s|my|wc)\/|meet\.google\.com\//iu;
/** A day further away than this is no date of the post: “phần 1/2”. */
const NEAR_DAYS = 21;

/** What a waiting post keeps for whoever looks at it. */
export type Kept = { text?: string; attachments: AttachmentRef[] };
/** What was recognised in a post, as `f_post_check_posts` keeps it. `none`: it says that there is none of it that week. */
export type Found = { kind: PostKind | "stranger"; date?: string | undefined; lesson?: number | undefined; days?: PlannedDay[]; none?: true };
type Posted = Pick<IncomingEvent, "msgId" | "threadId" | "senderId" | "at">;
type Message = Posted & Pick<IncomingEvent, "kind" | "text" | "attachments" | "fromSelf">;

const letters = (s: string): number => s.match(/\p{L}/gu)?.length ?? 0;
const pad = (n: number): string => String(n).padStart(2, "0");

/** The first “28/12” of a text, in the year that puts it nearest to the post. */
export function dateIn(text: string, at: Date): string | undefined {
  const m = /(?<![\d/.])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(?:\d{4}|\d{2}))?(?![\d/])/u.exec(text);
  return m ? dayNear(Number(m[1]), Number(m[2]), at) : undefined;
}

function dayNear(day: number, month: number, at: Date): string | undefined {
  const today = vnDay(at);
  const far = (date: string): number => Math.abs(Date.parse(date) - Date.parse(today));
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1]
    .map((y) => `${y}-${pad(month)}-${pad(day)}`)
    .filter((date) => far(date) <= NEAR_DAYS * DAY && new Date(date).toISOString().startsWith(date))
    .sort((a, b) => far(a) - far(b))[0];
}

/** What a day of a plan says of the lesson: its hour and number as written, or that there is none; nothing for a day of work at home. */
export function plannedDay(date: string, text: string, header = ""): PlannedDay[] {
  const { lessons, off } = readCell(text);
  if (off) return [{ date, off: true }];
  const stage = /(?:đợt|giai\s*đoạn)\s*\d/iu.test(`${header}\n${text}`.normalize("NFC")) || stageIn(header) !== undefined;
  return lessons.map((l) => ({ date, ...l, ...(stage ? { stage: true as const } : {}) }));
}

const wordsIn = (e: Kept): string => textWithLinks(e).normalize("NFC");
const hasRecording = (e: Kept): boolean => recordingUrlIn(wordsIn(e)) !== undefined || e.attachments.some((a) => a.kind === "video");
/** The link to join a lesson, and no recording of one: its address says so. */
export const joinsLesson = (e: Kept): boolean => JOIN.test(wordsIn(e)) && !hasRecording(e);

/** What the rules are sure of. `whole`: they account for the whole message, so nobody has to look at it. */
function byRules(e: Message): { found: Found[]; whole: boolean } {
  const text = wordsIn(e);
  const recorded = hasRecording(e);
  if (surelyReport(text)) {
    const { day, month, n } = reportHeadingOf(text);
    const date = day === undefined || month === undefined ? undefined : dayNear(day, month, e.at);
    return { found: [{ kind: "report", date, lesson: n }, ...(recorded ? [{ kind: "recording" as const, date }] : [])], whole: true };
  }
  const words = text.replace(/https?:\/\/\S+/gu, " ");
  const plan = parsePlanTab(typedRows(words), vnDay(e.at)).weeks.find((w) => w.days.length >= PLAN_DAYS);
  const found: Found[] = [
    ...(plan ? [{ kind: "plan" as const, date: plan.monday, days: plan.days.flatMap((d) => plannedDay(d.date, d.text, plan.header)) }] : []),
    ...(recorded ? [{ kind: "recording" as const, date: dateIn(words, e.at) }] : []),
  ];
  const rest = plan ? typedRows(words).flatMap((r) => (r.length > 1 || r[0]?.trim() === plan.header ? [] : r)).join(" ") : words;
  const shows = e.attachments.some((a) => a.kind === "photo" || a.kind === "file");
  return { found, whole: (found.length > 0 || joinsLesson(e)) && !shows && letters(rest) < WORDS };
}

/** Keeps what a post is: once per message and kind. */
export function keep(ctx: Ctx, e: Posted, f: Found): void {
  ctx.db
    .prepare('INSERT INTO f_post_check_posts (msg_id, kind, group_id, sender_id, at, date, lesson, days_json, "none") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(e.msgId, f.kind, e.threadId, e.senderId, e.at.toISOString(), f.date ?? null, f.lesson ?? null, f.days === undefined ? null : JSON.stringify(f.days), f.none ? 1 : 0);
}

/**
 * A message of a main group or a 1-1 group, live or from its history. Of the staff's, those with something in them are kept until
 * somebody has looked at them, unless the rules know what they are. A few words are kept beside them: “Thầy cô giao bài tập tuần này
 * nhé” says what the pictures after it are. Of somebody he does not know only that a file came is noted.
 */
export function take(ctx: Ctx, e: Message): void {
  const g = ctx.directory.group(e.threadId);
  if (e.kind !== "message" || !isWatched(g)) return;
  // Known already: what comes by itself is met again in the history. Of a post of his own account the words may still be missing.
  if (ctx.db.prepare("SELECT 1 FROM f_post_check_waiting WHERE msg_id = ? AND (event_json IS NOT NULL OR state <> 'waiting')").get(e.msgId) !== undefined) return;
  if (e.fromSelf !== true && !ctx.pack.people.isStaff(e.senderId)) {
    // Families post in a 1-1 group, and are known as such in the classes he works for.
    if (g.kind === "main" && e.attachments.some((a) => a.kind === "photo" || a.kind === "file") && !ctx.pack.people.isFamily(e.senderId)) keep(ctx, e, { kind: "stranger" });
    return;
  }
  takeIn(ctx, e);
}

/** Notes what the rules know of a post, and keeps it until somebody has looked at the rest. */
function takeIn(ctx: Ctx, e: Message): void {
  const text = e.text ?? "";
  const something = e.attachments.some((a) => a.kind !== "voice") || /https?:\/\//iu.test(text) || letters(text) >= WORDS;
  if (!something && text === "") return;
  const { found, whole } = something ? byRules(e) : { found: [], whole: true };
  const kept: Kept = { ...(text === "" ? {} : { text }), attachments: e.attachments };
  ctx.db.transaction(() => {
    for (const f of found) keep(ctx, e, f);
    ctx.db
      .prepare(
        "INSERT INTO f_post_check_waiting (msg_id, group_id, sender_id, at, event_json, state, looked_at, reading) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (msg_id) DO UPDATE SET event_json = excluded.event_json, state = excluded.state, looked_at = excluded.looked_at, reading = excluded.reading",
      )
      .run(e.msgId, e.threadId, e.senderId, e.at.toISOString(), JSON.stringify(kept), whole ? "done" : "waiting", whole ? ctx.clock.now().toISOString() : null, READING);
  })();
}

/**
 * What was read with an older question is forgotten and taken in again. A post is kept for a week after it was looked at, so these are
 * the ones the next tables are made of.
 */
export function takeAgain(ctx: Ctx): void {
  const rows = ctx.db
    .prepare("SELECT msg_id, group_id, sender_id, at, event_json FROM f_post_check_waiting WHERE reading < ? AND event_json IS NOT NULL ORDER BY at")
    .all(READING) as { msg_id: string; group_id: string; sender_id: string; at: string; event_json: string }[];
  if (rows.length === 0) return;
  ctx.db.transaction(() => {
    for (const r of rows) {
      ctx.db.prepare("DELETE FROM f_post_check_posts WHERE msg_id = ?").run(r.msg_id);
      ctx.db.prepare("UPDATE f_post_check_waiting SET tries = 0 WHERE msg_id = ?").run(r.msg_id);
      takeIn(ctx, { ...(JSON.parse(r.event_json) as Kept), kind: "message", msgId: r.msg_id, threadId: r.group_id, senderId: r.sender_id, at: new Date(r.at) });
    }
  })();
  ctx.log.info({ posts: rows.length }, "the posts of the last days are read again");
}

// --- posts of his own account ---------------------------------------------------------------------------------------------------------

/** What a person typed that went out through his outbox: from the admin page, and to many groups at once. */
const TYPED_BY_PEOPLE = ["core-admin", "control-room"];

/**
 * What a person posts from Vinh's own account never comes as a message: the archive has that something was sent, and what it was is only
 * in the group's history, which is read for it, one group a minute. What his other features send is not looked at.
 */
export async function takeOwn(ctx: Ctx): Promise<void> {
  const now = ctx.clock.now();
  const ago = (ms: number): string => new Date(now.getTime() - ms).toISOString();
  // A minute old at least: only then it is sure who sent it.
  ctx.db
    .prepare(
      `INSERT INTO f_post_check_waiting (msg_id, group_id, sender_id, at)
       SELECT m.msg_id, m.thread_id, m.sender_id, m.at FROM messages m JOIN dir_groups g ON g.zalo_id = m.thread_id LEFT JOIN outbox o ON o.id = m.outbox_id
       WHERE m.at >= ? AND m.at <= ? AND m.kind = 'message' AND ${IS_WATCHED}
         AND (m.direction = 'self' OR (m.direction = 'out' AND o.feature IN (${TYPED_BY_PEOPLE.map(() => "?").join(", ")})))
       ON CONFLICT DO NOTHING`,
    )
    .run(ago(DAY), ago(MIN), ...TYPED_BY_PEOPLE);
  const own = "state = 'waiting' AND event_json IS NULL";
  const first = ctx.db.prepare(`SELECT group_id FROM f_post_check_waiting WHERE ${own} ORDER BY tries, at LIMIT 1`).get() as { group_id: string } | undefined;
  if (!first || !ctx.pack.channel.oldMessages || !ctx.pack.channel.status().connected) return;
  const ids = new Set((ctx.db.prepare(`SELECT msg_id FROM f_post_check_waiting WHERE group_id = ? AND ${own}`).all(first.group_id) as { msg_id: string }[]).map((r) => r.msg_id));
  try {
    for (const e of (await ctx.pack.channel.oldMessages(first.group_id)).messages.filter((m) => ids.has(m.msgId))) {
      take(ctx, { ...e, fromSelf: true });
      // A sticker or a voice message: nothing to look at.
      ctx.db.prepare(`UPDATE f_post_check_waiting SET state = 'done', looked_at = ? WHERE msg_id = ? AND ${own}`).run(now.toISOString(), e.msgId);
    }
  } catch (err) {
    ctx.log.warn({ groupId: first.group_id, err: msgOf(err) }, "Zalo did not give what was posted from this account");
  }
  tried(ctx, [...ids].filter((id) => ctx.db.prepare(`SELECT 1 FROM f_post_check_waiting WHERE msg_id = ? AND ${own}`).get(id) !== undefined));
}

/** Nobody could look at these now: again with the next ticks, and after the last try they count as posts nobody could read. */
export function tried(ctx: Ctx, msgIds: readonly string[]): void {
  const set = ctx.db.prepare(`UPDATE f_post_check_waiting SET tries = tries + 1, state = CASE WHEN tries + 1 >= ${TRIES} THEN 'failed' ELSE state END, looked_at = ? WHERE msg_id = ?`);
  for (const id of msgIds) set.run(ctx.clock.now().toISOString(), id);
}

// --- the history ------------------------------------------------------------------------------------------------------------------------

const PAGES = 4;
/** Between two requests: as slow as a person scrolling up. */
const PAUSE_MS = 3_000;
const AGAIN_MS = 30 * MIN;

/**
 * Once per group, one group a minute: what was posted before he watched it, as far as last week's table needs it. From then on
 * `read_from` says since when nothing is missing. A group that is refused is tried again half an hour later.
 */
export async function readBack(ctx: Ctx): Promise<void> {
  // While he is switched off nothing is noted: the groups are read again once he is on.
  if (modeOf(ctx) === "off") {
    ctx.db.prepare("DELETE FROM f_post_check_groups").run();
    return;
  }
  const now = ctx.clock.now();
  ctx.db
    .prepare(`INSERT INTO f_post_check_groups (group_id, seen_at, read_from) SELECT g.zalo_id, ?, ? FROM dir_groups g WHERE ${IS_WATCHED} ORDER BY g.rowid ON CONFLICT DO NOTHING`)
    .run(now.toISOString(), now.toISOString());
  if (!ctx.pack.channel.oldMessages || !ctx.pack.channel.status().connected) return;
  const next = ctx.db
    .prepare(
      `SELECT r.group_id, r.tries FROM f_post_check_groups r JOIN dir_groups g ON g.zalo_id = r.group_id
       WHERE r.read_at IS NULL AND ${IS_WATCHED} AND (r.tried_at IS NULL OR r.tried_at <= ?) ORDER BY r.tries, r.rowid LIMIT 1`,
    )
    .get(new Date(now.getTime() - AGAIN_MS).toISOString()) as { group_id: string; tries: number } | undefined;
  if (!next) return;
  // The Friday before last week: its plan and extra homework could be posted from then on.
  const since = atTime(addDays(mondayOfIsoWeek(isoWeekVn(now)), -10), "00:00");
  const done = (from: Date | undefined): void =>
    void ctx.db.prepare("UPDATE f_post_check_groups SET read_at = ?, read_from = coalesce(?, read_from) WHERE group_id = ?").run(ctx.clock.now().toISOString(), from?.toISOString() ?? null, next.group_id);
  try {
    const got = await historyOf(ctx, next.group_id, since);
    for (const e of got) if (e.at >= since) take(ctx, e);
    // Older messages than the oldest one he got may be there: he says only what he read.
    const oldest = got[0]?.at;
    done(oldest === undefined || oldest >= since ? oldest : since);
  } catch (err) {
    ctx.log.warn({ groupId: next.group_id, tries: next.tries + 1, err: msgOf(err) }, "Zalo did not give a group's history");
    ctx.db.prepare("UPDATE f_post_check_groups SET tries = tries + 1, tried_at = ? WHERE group_id = ?").run(now.toISOString(), next.group_id);
    if (next.tries + 1 >= TRIES) done(undefined);
  }
}

/** A group's messages back to `since`, oldest first; fewer when so many pages do not reach so far. */
async function historyOf(ctx: Ctx, groupId: string, since: Date): Promise<IncomingEvent[]> {
  const got: IncomingEvent[] = [];
  let from: { before: string; old: boolean } | undefined;
  for (let i = 0; i < PAGES; i++) {
    if (i > 0) await ctx.pack.pause(PAUSE_MS);
    const page = await ctx.pack.channel.oldMessages?.(groupId, from);
    got.push(...(page?.messages ?? []));
    from = page?.next;
    if (from === undefined || got.some((e) => e.at < since)) break;
  }
  return got.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Once a day: what was looked at a week ago goes. A post nobody could read loses its words, but stays known: nothing found around it is still no proof. */
export function clean(ctx: Ctx): void {
  const old = new Date(ctx.clock.now().getTime() - 7 * DAY).toISOString();
  ctx.db.prepare("DELETE FROM f_post_check_waiting WHERE state = 'done' AND looked_at < ?").run(old);
  ctx.db.prepare("UPDATE f_post_check_waiting SET event_json = NULL WHERE state = 'failed' AND looked_at < ?").run(old);
}

/** The feature watches the groups since then; what was due before is not its to send. */
export const watchingSince = (ctx: Ctx): Date | undefined => {
  const { at } = ctx.db.prepare("SELECT MIN(seen_at) AS at FROM f_post_check_groups").get() as { at: string | null };
  return at === null ? undefined : new Date(at);
};

/** What was posted while he was cut off from Zalo is read within so long after he is back. */
const CAUGHT_UP_MS = 10 * MIN;

/** Cut off from Zalo, or only just back: he does not know yet what was posted meanwhile. */
export function cutOff(ctx: Ctx): boolean {
  const { connected, since } = ctx.pack.channel.status();
  return !connected || (since !== undefined && ctx.clock.now().getTime() - since.getTime() < CAUGHT_UP_MS);
}

/** Posts made before `limit` still wait to be looked at, or a group is still to be read. */
export function stillLooking(ctx: Ctx, limit: Date): boolean {
  if (ctx.db.prepare("SELECT 1 FROM f_post_check_waiting WHERE state = 'waiting' AND at <= ? LIMIT 1").get(limit.toISOString()) !== undefined) return true;
  const unread = new Set((ctx.db.prepare("SELECT group_id FROM f_post_check_groups WHERE read_at IS NULL AND tries = 0").all() as { group_id: string }[]).map((r) => r.group_id));
  return unread.size > 0 && watched(ctx).some((w) => w.groupIds.some((id) => unread.has(id)));
}
