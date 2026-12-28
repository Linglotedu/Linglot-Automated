import { randomUUID } from "node:crypto";
import type { ActionResult, AttachmentRef } from "@linglot/core";
import type { Ctx } from "./engine.js";

/**
 * A piece he marked in a chat as a favour, or homework he showed there as it was marked (`gradingId`). `student`, `classId`: whose it is, as far
 * as that was said. `refs`: the photos and files it came in, and `words` what was said of it: marked again it is marked from those, never from
 * `images`, his own pictures with the red marks. `given`: the family's group that has it.
 */
export type Kept = {
  id: string;
  by: string;
  threadId: string;
  at: Date;
  student?: string | undefined;
  classId?: string | undefined;
  gradingId?: string | undefined;
  refs: AttachmentRef[];
  words: string;
  images: string[];
  forFamily: Pick<NonNullable<ActionResult["forFamily"]>, "text" | "note">;
  given?: { groupId: string; at: Date };
};

type Row = {
  id: string; by_id: string; thread_id: string; at: string; student: string | null; class_id: string | null; grading_id: string | null;
  refs_json: string; words: string; images_json: string; family_json: string; given_to: string | null; given_at: string | null;
};
const toKept = (r: Row): Kept => ({
  id: r.id, by: r.by_id, threadId: r.thread_id, at: new Date(r.at), student: r.student ?? undefined, classId: r.class_id ?? undefined, gradingId: r.grading_id ?? undefined,
  refs: JSON.parse(r.refs_json) as AttachmentRef[], words: r.words, images: JSON.parse(r.images_json) as string[], forFamily: JSON.parse(r.family_json) as Kept["forFamily"],
  ...(r.given_to === null || r.given_at === null ? {} : { given: { groupId: r.given_to, at: new Date(r.given_at) } }),
});

export function keep(ctx: Ctx, k: Omit<Kept, "id" | "at" | "given">): string {
  const id = randomUUID();
  ctx.db
    .prepare("INSERT INTO f_grading_here (id, by_id, thread_id, at, student, class_id, grading_id, refs_json, words, images_json, family_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, k.by, k.threadId, ctx.clock.now().toISOString(), k.student ?? null, k.classId ?? null, k.gradingId ?? null, JSON.stringify(k.refs), k.words, JSON.stringify(k.images), JSON.stringify({ text: k.forFamily.text, note: k.forFamily.note }));
  return id;
}

/** What he marked or showed in chats since `ms` ago, the oldest first; everything kept when that is not said. */
export function keptSince(ctx: Ctx, ms?: number): Kept[] {
  const since = ms === undefined ? "" : new Date(ctx.clock.now().getTime() - ms).toISOString();
  return (ctx.db.prepare("SELECT * FROM f_grading_here WHERE at >= ? ORDER BY at, rowid").all(since) as Row[]).map(toKept);
}

export const keptOf = (ctx: Ctx, id: string): Kept | undefined => {
  const r = ctx.db.prepare("SELECT * FROM f_grading_here WHERE id = ?").get(id) as Row | undefined;
  return r === undefined ? undefined : toKept(r);
};

/** The piece whose pictures went out in this sending of his (its id in the outbox). */
export function keptIn(ctx: Ctx, sending: string): Kept | undefined {
  const sent = ctx.db.prepare("SELECT message_json AS m FROM outbox WHERE id = ?").get(sending) as { m: string } | undefined;
  const images = sent === undefined ? [] : ((JSON.parse(sent.m) as { images?: string[] }).images ?? []);
  return images.length === 0 ? undefined : keptSince(ctx).findLast((k) => k.images.some((i) => images.includes(i)));
}

/** The family's group has it. */
export const noteGiven = (ctx: Ctx, id: string, groupId: string): void =>
  void ctx.db.prepare("UPDATE f_grading_here SET given_to = ?, given_at = ? WHERE id = ?").run(groupId, ctx.clock.now().toISOString(), id);

/** Its photos are deleted: there is nothing left to mark again. */
export const forgetKept = (ctx: Ctx, before: string): void => void ctx.db.prepare("DELETE FROM f_grading_here WHERE at < ?").run(before);
