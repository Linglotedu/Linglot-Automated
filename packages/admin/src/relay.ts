import type { IncomingMessage, ServerResponse } from "node:http";
import { ZOOM_ATTENDANCE, type Clock } from "@linglot/core";
import { z } from "zod";
import { bearerOf, safeEqual } from "./auth.js";
import type { AdminDeps, AdminLog } from "./deps.js";

/** Where the Zoom tool hands over a finished message. The only path open without a sign-in; the key guards it. */
export const RELAY_PATH = "/relay/staff-message";
export const RELAY_KEY = "STAFF_RELAY_KEY";

const MAX_LIFE_MS = 2 * 3600_000;

/** Contract `linglot.staff-message/1` (docs/design/2026-12-18-zoom-attendance-integration.md). */
const messageSchema = z.object({
  schema: z.literal("linglot.staff-message/1"),
  id: z.string().regex(/^[A-Za-z0-9.:_-]{1,120}$/),
  kind: z.enum(["attendance", "joined"]),
  classId: z.string().max(40).optional(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  text: z.string().max(1500).refine((s) => s.trim() !== ""),
});

type Answer = { status: number; body: Record<string, unknown> };
const problem = (status: number, error: string): Answer => ({ status, body: { ok: false, error } });
const done = (status: string): Answer => ({ status: 200, body: { ok: true, status } });

/** Queues one message for the centre-wide staff group under the feature `zoom-attendance`, whose mode decides. The request never names the group. */
function relay(raw: string, deps: AdminDeps, now: Date, log: AdminLog): Answer {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return problem(400, "not JSON");
  }
  const parsed = messageSchema.safeParse(json);
  if (!parsed.success) return problem(400, parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  const m = parsed.data;
  const expires = new Date(m.expiresAt);
  const life = expires.getTime() - Date.parse(m.createdAt);
  if (life <= 0 || life > MAX_LIFE_MS) return problem(400, "expiresAt: must be after createdAt, at most 2 hours");

  const { outbox, modes, directory, db } = deps.bot.services;
  const idempotencyKey = `${ZOOM_ATTENDANCE}:${m.id}`;
  // Before every other check: a retry of a message that was taken must hear so, whatever has changed since.
  if (db.prepare("SELECT 1 FROM outbox WHERE idempotency_key = ? AND state <> 'draft'").get(idempotencyKey) !== undefined) return done("duplicate");
  if (expires.getTime() <= now.getTime()) return done("expired");
  if (deps.bot.status().phase !== "running") return problem(503, "the bot is not running");
  const mode = modes.get(ZOOM_ATTENDANCE);
  if (mode === "off") return problem(503, "the relay is switched off");
  const groups = directory.activeGroups().filter((g) => g.kind === "staff" && g.confirmed);
  if (groups.length !== 1) return problem(503, "the staff group is not known");
  if (mode === "auto" && !deps.channel.status().connected) return problem(503, "Zalo is not connected");
  const r = outbox.enqueue(
    { threadId: groups[0]!.zaloId, threadKind: "group", text: m.text },
    { idempotencyKey, feature: ZOOM_ATTENDANCE, correlationId: idempotencyKey, priority: 1, deadline: expires, cleared: ZOOM_ATTENDANCE, ...(mode !== "auto" ? { forceDraft: true } : {}) },
  );
  if (r.dropped) return problem(503, `not taken: ${r.refused ?? "switched off"}`);
  log.info({ id: m.id, kind: m.kind, classId: m.classId, mode }, "attendance message taken from the Zoom tool");
  return done(mode === "auto" ? (r.duplicate ? "duplicate" : "queued") : "shadow");
}

/** Answers a request to `RELAY_PATH`, always in JSON. The body is read only after the key was right. */
export async function handleRelay(
  req: IncomingMessage, res: ServerResponse, o: { deps: AdminDeps; clock: Pick<Clock, "now">; log: AdminLog; moved: boolean; readText: (req: IncomingMessage) => Promise<string | undefined> },
): Promise<void> {
  const answer = async (): Promise<Answer> => {
    if (req.method !== "POST") return problem(405, "POST only");
    const key = o.moved ? undefined : await o.deps.secrets.get(RELAY_KEY).catch(() => undefined);
    if (key === undefined || key === "") return problem(503, "no key is set on the dashboard");
    if (!safeEqual(bearerOf(req.headers.authorization), key)) return problem(401, "wrong key");
    const raw = await o.readText(req);
    return raw === undefined ? problem(413, "too large") : relay(raw, o.deps, o.clock.now(), o.log);
  };
  const a = await answer();
  const body = `${JSON.stringify(a.body)}\n`;
  // An unread body would keep the connection busy.
  if (!req.complete) res.setHeader("connection", "close");
  res.writeHead(a.status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
