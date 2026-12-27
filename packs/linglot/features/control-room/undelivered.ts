import { biText, vnParts } from "@linglot/core";
import { shownName } from "../../src/records.js";
import type { Ctx } from "./engine.js";

/** What was asked for together is told together, once nothing of it has changed for this long. */
const SETTLED_MS = 60_000;
const LOOK_BACK_MS = 30 * 60_000;
/** Nothing about his sends is said in these. */
const NOT_THERE = new Set(["main", "private", "one_to_one", "staff"]);

type Lost = { request: string; thread: string; unsure: 0 | 1; at: string; place: string; asker: string };

/**
 * A message somebody asked for in a chat that did not arrive: he had said there that it was sent, so he says this there too, once for all
 * that was asked for together. What nobody asked for stands in the alert alone.
 */
export function tellUndelivered(ctx: Ctx): void {
  const now = ctx.clock.now().getTime();
  const [since, settled, due] = [LOOK_BACK_MS, SETTLED_MS, 0].map((ms) => new Date(now - ms).toISOString());
  // The record of what was done (`audit`) knows which message asked for it, or said yes to it.
  const rows = ctx.db.prepare(
    `SELECT DISTINCT o.seq, o.correlation_id AS request, o.thread_id AS thread, o.reason = 'uncertain delivery' AS unsure, o.created_at AS at, m.thread_id AS place, m.sender_id AS asker
     FROM outbox o JOIN audit a ON a.correlation_id = o.correlation_id JOIN messages m ON instr(a.reason, 'message ') > 0 AND m.msg_id = substr(a.reason, instr(a.reason, 'message ') + 8)
     WHERE o.state = 'failed' AND o.purpose = 'message' AND o.updated_at > ?
       AND NOT EXISTS (SELECT 1 FROM outbox w WHERE w.correlation_id = o.correlation_id
                       AND (w.updated_at > ? OR w.state = 'sending' OR (w.state = 'queued' AND COALESCE(w.not_before, '') <= ?)))
     ORDER BY o.seq`,
  ).all(since, settled, due) as Lost[];
  for (const request of new Set(rows.map((r) => r.request))) {
    const lost = rows.filter((r) => r.request === request);
    const [first] = lost;
    if (first === undefined) continue;
    const place = ctx.directory.group(first.place);
    const alone = place === null || NOT_THERE.has(place.kind);
    // What a family writes is only passed on: they were told nothing, and hear nothing now.
    if (alone && !isColleague(ctx, first.asker, place?.classId)) continue;
    const names = [...new Set(lost.map((r) => r.thread))].map((id) => {
      const group = ctx.directory.group(id)?.name;
      return group === undefined ? { vi: shownName(ctx, id), en: shownName(ctx, id) } : { vi: `nhóm “${group}”`, en: `the group “${group}”` };
    });
    const [vi, en] = [names.map((n) => n.vi).join(", "), names.map((n) => n.en).join(", ")];
    const { hh, mm } = vnParts(new Date(first.at));
    const at = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    const text = lost.some((r) => r.unsure === 1)
      ? {
          vi: `Dạ tin {{me}} gửi lúc ${at} tới ${vi} bị lỗi Zalo, {{me}} không chắc đã tới ạ. {{You}} xem giúp {{me}}, chưa thấy thì bảo {{me}} gửi lại nhé.`,
          en: `What I sent at ${at} to ${en} hit an error in Zalo, so I am not sure it arrived. Please look, and tell me to send it again if it is not there.`,
        }
      : {
          vi: `Dạ tin {{me}} gửi lúc ${at} chưa tới được ${vi} vì lỗi Zalo ạ. {{You}} bảo {{me}} gửi lại là {{me}} gửi nhé.`,
          en: `What I sent at ${at} did not reach ${en}: Zalo kept failing. Tell me to send it again and I will.`,
        };
    ctx.send(
      { threadId: alone ? first.asker : first.place, threadKind: alone ? "user" : "group", ...biText(text) },
      { idempotencyKey: `undelivered:${request}`, reader: { audience: "staff", zaloId: first.asker } },
    );
  }
}

const isColleague = (ctx: Ctx, id: string, classId: string | undefined): boolean =>
  ctx.directory.rolesOf(id).some((r) => r.role !== "ph" && r.role !== "hs") || (classId !== undefined && ctx.pack.people.isStaffOf(id, classId));
