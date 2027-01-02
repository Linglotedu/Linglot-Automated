import { createHash } from "node:crypto";
import { biText, noteOf, UNPINNED, type Observer } from "@linglot/core";
import { answersIn, type Ctx } from "../../src/common.js";

/** Each child's own link in the group of its family: a note at the top, or a message where the group does not let him pin. The link itself is kept nowhere but in what was sent. */

export const FEATURE_ID = "homework-site";

const fingerprint = (link: string): string => createHash("sha256").update(link).digest("hex").slice(0, 16);

/**
 * What a child's link still needs in its family's group: nothing (undefined) while it stands at the top there, unless it is to go `again`, or while it is on its way.
 * `note`: the note he pinned there, to get this link. `has`: they have this very link already, as a message or in that note.
 */
export function stillNeeds(ctx: Ctx, o: { threadId: string; studentId: string; link: string; again: boolean }): { note?: string; has: boolean } | undefined {
  const link = fingerprint(o.link);
  if (ctx.db.prepare("SELECT 1 FROM f_homework_site_sending WHERE student_id = ? AND link = ? AND refused IS NULL").get(o.studentId, link) !== undefined) return undefined;
  const there = ctx.db.prepare("SELECT link, note_id, pinned FROM f_homework_site_links WHERE thread_id = ? AND student_id = ?").get(o.threadId, o.studentId) as { link: string; note_id: string | null; pinned: number } | undefined;
  const pinned = there?.pinned === 1 && there.link === link;
  if (pinned && !o.again) return undefined;
  return { ...(there?.note_id ? { note: there.note_id } : {}), has: pinned || ctx.pack.site.sentTo(o.threadId, o.link, true) };
}

/** A link was handed to the queue, for somebody who asked for it. */
export function onItsWay(ctx: Ctx, o: { outboxId: string; request: string; studentId: string; link: string; by: { zaloId: string; threadId: string } }): void {
  ctx.db.prepare("INSERT OR IGNORE INTO f_homework_site_sending (outbox_id, request, student_id, link, asker, tell_in) VALUES (?, ?, ?, ?, ?, ?)")
    .run(o.outboxId, o.request, o.studentId, fingerprint(o.link), o.by.zaloId, answersIn(ctx, o.by));
}

type Sending = { outbox_id: string; request: string; student_id: string; link: string; asker: string; tell_in: string; refused: number | null; thread: string | null; state: string | null; reason: string | null; msg: string | null; at: string };

/** What became of the links on their way is remembered, and once all of a request are through whoever asked hears in one line which groups did not let him pin. */
export function settle(ctx: Ctx): void {
  const rows = ctx.db
    .prepare(
      `SELECT s.*, o.thread_id AS thread, o.state, o.reason, o.sent_msg_id AS msg, COALESCE(o.sent_at, o.updated_at) AS at
       FROM f_homework_site_sending s LEFT JOIN outbox o ON o.id = s.outbox_id ORDER BY o.seq`,
    )
    .all() as Sending[];
  for (const r of rows.filter((x) => x.refused === null && x.state !== "queued" && x.state !== "sending")) {
    const note = noteOf(r.msg ?? "") ?? null;
    r.refused = r.reason === UNPINNED ? 1 : 0;
    ctx.db.transaction(() => {
      // What did not arrive changes nothing of what stands there.
      if (r.msg !== null || r.refused === 1) {
        ctx.db
          .prepare(
            `INSERT INTO f_homework_site_links (thread_id, student_id, link, note_id, pinned, at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (thread_id, student_id) DO UPDATE SET link = excluded.link, note_id = COALESCE(excluded.note_id, note_id), pinned = excluded.pinned, at = excluded.at`,
          )
          .run(r.thread, r.student_id, r.link, note, note === null ? 0 : 1, r.at);
      }
      ctx.db.prepare("UPDATE f_homework_site_sending SET refused = ? WHERE outbox_id = ?").run(r.refused, r.outbox_id);
    })();
  }
  for (const [request, links] of Map.groupBy(rows, (r) => r.request)) {
    if (links.some((l) => l.refused === null)) continue;
    const refused = links.filter((l) => l.refused === 1);
    const [first] = refused;
    if (first !== undefined) {
      const names = refused.map((l) => ctx.pack.students.get(l.student_id)?.name ?? "").filter((n) => n !== "").join(", ");
      ctx.send(
        { threadId: first.tell_in, threadKind: first.tell_in === first.asker ? "user" : "group", ...biText(ctx.templates.both("not-pinned", { names, sent: refused.some((l) => l.state === "sent") })) },
        { idempotencyKey: `${FEATURE_ID}:not-pinned:${request}`, asked: true, reader: { audience: "staff", zaloId: first.asker } },
      );
    }
    ctx.db.prepare("DELETE FROM f_homework_site_sending WHERE request = ?").run(request);
  }
}

/** What was sent, and what was not, tells so at once. A link that was given up does not: it is found with the next message of his, or when the site is asked. */
export const linkObservers: Observer[] = (["send.done", "send.skipped"] as const).map((on) => ({
  id: `link-${on}`,
  on,
  handle(c) {
    settle(c as Ctx);
    return Promise.resolve();
  },
}));
