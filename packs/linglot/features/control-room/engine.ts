import { vnDate, vnParts, type ActionCtx, type ActionResult, type FeatureCtx, type GroupRecord, type Mode, type Requester } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import type { LinglotServices } from "../../src/services.js";
import type { ControlRoomSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "control-room";
const NO_CONTROL_ROOM_KEY = "control-room-no-control-room";
/** Alerts of these levels go into the morning message; critical ones already reached Tri directly. */
const DIGEST_LEVELS = new Set(["info", "warn"]);
const DIGEST_ALERT_LINES = 8;
const DIGEST_LOOKBACK_MS = 7 * 86_400_000;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const settingsOf = (ctx: Ctx): ControlRoomSettings => ctx.settings.get<ControlRoomSettings>();

// --- Vietnamese texts that are not templates --------------------------------------------------------------------------

/** Said to anyone without the BQL or admin role. It never repeats what they asked for. */
export const REFUSAL_VI = "Việc này chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.";
export const WRONG_PLACE_VI = "Lệnh này chỉ dùng trong nhóm điều hành, nhóm thử nghiệm hoặc nhắn riêng cho mình nhé.";
export const TRIAL_REFUSAL_VI = "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi.";
const BAD_TARGET_VI = 'Mình chưa hiểu bạn muốn gửi vào nhóm nào. Bạn ghi mã lớp (ví dụ B1.7, B2.2), "tất cả nhóm chính" hoặc "nhóm thử nghiệm" nhé.';

/** A template, without the line break its file ends with. */
export const render = (ctx: Ctx, name: string, data: Record<string, unknown>): string => ctx.templates.render(name, data).trim();

// --- small helpers --------------------------------------------------------------------------------------------------

/** "2026-12-21" on the Vietnam calendar. */
export function vnDay(d: Date): string {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

const dayStart = (d: Date): Date => {
  const p = vnParts(d);
  return vnDate(p.y, p.m, p.d);
};
const addDays = (d: Date, n: number): Date => {
  const p = vnParts(d);
  return vnDate(p.y, p.m, p.d + n);
};
const dateVi = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}`;
};

export function getState(ctx: Ctx, key: string): string | undefined {
  return (ctx.db.prepare("SELECT value FROM f_control_room_state WHERE key = ?").get(key) as { value: string } | undefined)?.value;
}
export function setState(ctx: Ctx, key: string, value: string): void {
  ctx.db.prepare("INSERT INTO f_control_room_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

const FEATURE_NAMES_VI: Record<string, string> = { "core-pipeline": "trả lời lệnh", "core-ask": "xin duyệt", "control-room": "phòng điều khiển", "group-registry": "sổ nhóm" };
const featureVi = (id: string): string => FEATURE_NAMES_VI[id] ?? id;

// --- where a command may be given, and how it is answered -------------------------------------------------------------

/** The control group, the test group, or a direct message (a thread that is no known group and is the person's own). */
export function placeAllowed(ctx: Ctx, r: Requester): boolean {
  if (r.kind !== "person") return true;
  const pin = ctx.pack.pinned();
  if (r.threadId === pin.controlGroupId || r.threadId === pin.testGroupId) return true;
  return r.threadId === r.zaloId && ctx.directory.group(r.threadId) === null;
}

const threadKindOf = (r: { threadId: string; zaloId: string }) => (r.threadId === r.zaloId ? ("user" as const) : ("group" as const));

/**
 * The reply to the person who asked. In shadow mode it is a draft in the outbox (nothing is said aloud); otherwise it is
 * the action's message, which the pipeline sends where the command was given.
 */
export function answer(actx: ActionCtx, text: string, data?: unknown): ActionResult {
  const r = actx.requester;
  if (actx.mode === "shadow" && r.kind === "person") {
    actx.send({ threadId: r.threadId, threadKind: threadKindOf(r), text });
    return { data: { draft: true, ...(data !== undefined ? { data } : {}) } };
  }
  return { messageVi: text, ...(data !== undefined ? { data } : {}) };
}

// --- status ------------------------------------------------------------------------------------------------------------

const PHASE_VI: Record<string, string> = {
  starting: "đang khởi động", running: "chạy bình thường", "needs-qr": "chờ quét mã đăng nhập Zalo", "needs-attention": "cần được kiểm tra",
  stopping: "đang dừng", stopped: "đã dừng", failed: "gặp lỗi",
};

function healthLine(ctx: Ctx): { stateVi: string; zaloVi: string; version: string; queued: number; drafts: number; holdVi: string; reasonVi: string } {
  const h = ctx.pack.health();
  return {
    stateVi: PHASE_VI[h.phase] ?? h.phase,
    zaloVi: h.channel.connected ? `đã kết nối${h.channel.account ? ` (${h.channel.account.name})` : ""}` : "chưa kết nối",
    version: h.version,
    queued: h.queue.queued,
    drafts: h.queue.drafts,
    holdVi: h.familyHold ?? "",
    reasonVi: h.reasonVi ?? "",
  };
}

export const statusText = (ctx: Ctx): string => {
  const now = ctx.clock.now();
  return render(ctx, "status", { ...healthLine(ctx), sentToday: sentBetween(ctx, dayStart(now), addDays(now, 1)).total });
};

// --- what was sent -----------------------------------------------------------------------------------------------------

type SentRow = { thread_id: string; feature: string; n: number };

/** Messages that went out between two instants (the outbox's own record; no text is read). */
export function sentBetween(ctx: Ctx, from: Date, to: Date): { total: number; rows: SentRow[] } {
  const rows = ctx.db
    .prepare(
      `SELECT thread_id, feature, COUNT(*) AS n FROM outbox
       WHERE purpose = 'message' AND state IN ('sent', 'sent_unrecorded') AND COALESCE(sent_at, updated_at) >= ? AND COALESCE(sent_at, updated_at) < ?
       GROUP BY thread_id, feature`,
    )
    .all(from.toISOString(), to.toISOString()) as SentRow[];
  return { total: rows.reduce((s, r) => s + r.n, 0), rows };
}

export function sentTodayText(ctx: Ctx, classId: string | undefined): string {
  const now = ctx.clock.now();
  const { total, rows } = sentBetween(ctx, dayStart(now), addDays(now, 1));
  if (classId !== undefined) {
    const perGroup = new Map<string, number>();
    for (const r of rows) if (ctx.directory.group(r.thread_id)?.classId === classId) perGroup.set(r.thread_id, (perGroup.get(r.thread_id) ?? 0) + r.n);
    const classTotal = [...perGroup.values()].reduce((s, n) => s + n, 0);
    const lines = [...perGroup].map(([id, n]) => `${ctx.directory.group(id)?.name ?? "nhóm không rõ"}: ${n} tin`);
    return render(ctx, "sent-today", {
      headVi: classTotal === 0 ? `Hôm nay (${dateVi(now)}) chưa có tin nào gửi tới các nhóm lớp ${classId}.` : `Hôm nay (${dateVi(now)}) các nhóm lớp ${classId} nhận ${classTotal} tin:`,
      lines,
    });
  }
  const perFeature = new Map<string, number>();
  for (const r of rows) perFeature.set(r.feature, (perFeature.get(r.feature) ?? 0) + r.n);
  const lines = [...perFeature].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${featureVi(f)}: ${n} tin`);
  return render(ctx, "sent-today", {
    headVi: total === 0 ? `Hôm nay (${dateVi(now)}) bot chưa gửi tin nào.` : `Hôm nay (${dateVi(now)}) bot đã gửi ${total} tin:`,
    lines,
  });
}

// --- broadcast targets ---------------------------------------------------------------------------------------------------

export type Resolved = { ok: true; threadIds: string[]; labels: string[] } | { ok: false; reasonVi: string };

/** Turns "b1.7, b2.2", "tat ca nhom chinh" or "thu nghiem" (folded text) into group ids and names. */
export function resolveTargets(ctx: Ctx, folded: string): Resolved {
  const tokens = folded.split(/\s*(?:,|;|\bva\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  if (tokens.length === 0) return { ok: false, reasonVi: BAD_TARGET_VI };
  const found = new Map<string, string>();
  const missing: string[] = [];
  const add = (g: GroupRecord): void => void found.set(g.zaloId, g.name);
  for (const token of tokens) {
    if (/^tat ca (cac )?nhom chinh$/u.test(token)) {
      const mains = ctx.directory.activeGroups().filter((g) => g.kind === "main");
      if (mains.length === 0) missing.push("nhóm chính nào");
      mains.forEach(add);
    } else if (/^(nhom )?thu nghiem$/u.test(token)) {
      const id = ctx.pack.pinned().testGroupId;
      const g = id === undefined ? null : ctx.directory.group(id);
      if (!g || !g.active) return { ok: false, reasonVi: "Chưa chọn nhóm thử nghiệm trên trang quản trị nên mình chưa gửi được." };
      add(g);
    } else if (CLASS_ID_PATTERN.test(token.toUpperCase())) {
      const classId = token.toUpperCase();
      const mains = ctx.directory.groupsOfClass(classId).filter((g) => g.kind === "main");
      if (mains.length === 0) missing.push(`nhóm chính của lớp ${classId}`);
      mains.forEach(add);
    } else {
      return { ok: false, reasonVi: BAD_TARGET_VI };
    }
  }
  if (missing.length > 0) return { ok: false, reasonVi: `Mình chưa thấy ${missing.join(", ")} nên chưa gửi gì. Bạn kiểm tra lại giúp mình nhé.` };
  return { ok: true, threadIds: [...found.keys()], labels: [...found.values()] };
}

export function previewText(ctx: Ctx, r: { threadIds: string[]; labels: string[] }, text: string): string {
  const s = settingsOf(ctx);
  const test = ctx.pack.pinned().testGroupId;
  return render(ctx, "broadcast-preview", {
    count: r.threadIds.length,
    targets: r.labels,
    text,
    late: !ctx.pack.broadcasts.canFinishBeforeQuiet(r.threadIds.length),
    trial: s.broadcastTargets === "test-only" && r.threadIds.some((id) => id !== test),
  });
}

/** Whether the setting lets a broadcast go to all of these threads. The preview shows anything; approval is where this refuses. */
export function targetsAllowed(ctx: Ctx, threadIds: string[]): boolean {
  const test = ctx.pack.pinned().testGroupId;
  if (settingsOf(ctx).broadcastTargets === "test-only") return threadIds.every((id) => id === test);
  return threadIds.every((id) => id === test || ctx.directory.group(id)?.kind === "main");
}

// --- progress of a broadcast ---------------------------------------------------------------------------------------------------

type BroadcastRow = { broadcast_id: string; reply_threads: string; half_sent: number; done_sent: number };

/** Replies at half way and at the end, each once (the key makes a repeat harmless). */
export function reportProgress(ctx: Ctx): void {
  const rows = ctx.db.prepare("SELECT broadcast_id, reply_threads, half_sent, done_sent FROM f_control_room_broadcasts WHERE done_sent = 0 ORDER BY created_at").all() as BroadcastRow[];
  for (const row of rows) {
    let progress;
    let state;
    try {
      progress = ctx.pack.broadcasts.progress(row.broadcast_id);
      state = ctx.pack.broadcasts.state(row.broadcast_id);
    } catch (err) {
      ctx.log.warn({ broadcastId: row.broadcast_id, err: msgOf(err) }, "broadcast progress unreadable");
      continue;
    }
    const threads = JSON.parse(row.reply_threads) as string[];
    const finished = state === "done" || state === "cancelled";
    const handled = progress.sent + progress.skipped + progress.failed + progress.cancelled;
    const say = (kind: "half" | "done", text: string): void => {
      for (const t of threads) ctx.send({ threadId: t, threadKind: "group", text }, { idempotencyKey: `control-progress:${row.broadcast_id}:${kind}:${t}` });
    };
    if (finished) {
      say("done", render(ctx, "broadcast-progress", { done: true, half: false, total: progress.total, sent: progress.sent, notSent: progress.total - progress.sent, handled, cancelled: state === "cancelled" }));
      ctx.db.prepare("UPDATE f_control_room_broadcasts SET half_sent = 1, done_sent = 1 WHERE broadcast_id = ?").run(row.broadcast_id);
    } else if (!row.half_sent && progress.total >= 2 && handled * 2 >= progress.total) {
      say("half", render(ctx, "broadcast-progress", { done: false, half: true, total: progress.total, sent: progress.sent, notSent: 0, handled, cancelled: false }));
      ctx.db.prepare("UPDATE f_control_room_broadcasts SET half_sent = 1 WHERE broadcast_id = ?").run(row.broadcast_id);
    }
  }
}

// --- first roles and later joiners -------------------------------------------------------------------------------------------

type Joiner = { id: string; name: string };

/** Everyone in the control group who is a person (not the bot's own account). */
async function humansOfControlRoom(ctx: Ctx, groupId: string): Promise<Joiner[]> {
  const members = await ctx.pack.channel.groupMembers(groupId);
  const me = ctx.pack.channel.status().account?.id;
  return members.filter((m) => !m.isSelf && m.id !== "" && m.id !== me).map((m) => ({ id: m.id, name: m.displayName }));
}

/**
 * The first time the control group (by its pinned id, never by its name) is known as the control group, every person in it
 * becomes BQL. It happens once: the record is kept, and people who join later are only reported.
 */
export async function grantFirstRoles(ctx: Ctx): Promise<"done" | "already" | "waiting"> {
  if (getState(ctx, "first_roles_done") !== undefined) return "already";
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined || ctx.directory.group(control)?.kind !== "control") return "waiting";
  let people: Joiner[];
  try {
    people = await humansOfControlRoom(ctx, control);
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "control room members could not be read; first roles wait");
    return "waiting";
  }
  if (people.length === 0) return "waiting";
  for (const p of people) ctx.directory.grantRole(p.id, "bql");
  setState(ctx, "first_roles_done", ctx.clock.now().toISOString());
  ctx.log.info({ granted: people.length }, "first roles granted to the control room members");
  return "done";
}

/** Notes people who joined the control room after the first roles were given. They get no role; the digest names them. */
export async function noteJoiners(ctx: Ctx, ids: string[]): Promise<void> {
  if (getState(ctx, "first_roles_done") === undefined) return;
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) return;
  const me = ctx.pack.channel.status().account?.id;
  const fresh = ids.filter((id) => id !== me && !ctx.directory.hasRole(id, "bql") && !ctx.directory.hasRole(id, "admin"));
  if (fresh.length === 0) return;
  let names = new Map<string, string>();
  try {
    names = new Map((await ctx.pack.channel.groupMembers(control)).map((m) => [m.id, m.displayName]));
  } catch {
    // the digest then shows the id
  }
  const known = JSON.parse(getState(ctx, "new_members") ?? "[]") as Joiner[];
  for (const id of fresh) if (!known.some((k) => k.id === id)) known.push({ id, name: names.get(id) ?? id });
  setState(ctx, "new_members", JSON.stringify(known));
  ctx.log.info({ count: fresh.length }, "new member(s) in the control room; no role granted");
}

// --- the morning message --------------------------------------------------------------------------------------------------------

/** One message to the control room. Returns what happened, for the log. */
export function sendDigest(ctx: Ctx): "sent" | "held" | "draft" {
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    ctx.log.warn({}, "control room is not pinned; the morning message is held");
    ctx.pack.alert({
      level: "warn", key: NO_CONTROL_ROOM_KEY, titleVi: "Chưa chọn nhóm điều hành",
      detailVi: "Chưa chọn nhóm điều hành trên trang quản trị nên Linglot giữ lại tin buổi sáng. Hãy chọn nhóm điều hành ở mục Zalo.",
    });
    return "held";
  }
  const now = ctx.clock.now();
  const today = dayStart(now);
  const yesterday = addDays(today, -1);
  const drafts = ctx.pack.drafts.summaryForDay(yesterday).byFeature;
  const draftLines = Object.entries(drafts).sort((a, b) => b[1] - a[1]).map(([f, n]) => `${featureVi(f)}: ${n} tin`);
  const draftTotal = Object.values(drafts).reduce((s, n) => s + n, 0);
  const alertRows = ctx.pack.alerts.digestItems(new Date(now.getTime() - DIGEST_LOOKBACK_MS)).filter((a) => DIGEST_LEVELS.has(a.level));
  const titles = [...new Set(alertRows.map((a) => a.titleVi))];
  const alertLines = titles.slice(0, DIGEST_ALERT_LINES);
  if (titles.length > alertLines.length) alertLines.push(`… và ${titles.length - alertLines.length} cảnh báo khác`);
  const joiners = JSON.parse(getState(ctx, "new_members") ?? "[]") as Joiner[];
  const h = healthLine(ctx);
  const text = render(ctx, "digest", {
    dateVi: dateVi(now),
    stateVi: h.stateVi,
    zaloVi: h.zaloVi,
    sentYesterday: sentBetween(ctx, yesterday, today).total,
    draftTotal,
    noDrafts: draftTotal === 0,
    draftLines,
    unconfirmed: ctx.directory.unconfirmed().length,
    alertLines,
    joiners: joiners.map((j) => j.name),
  });
  ctx.send({ threadId: control, threadKind: "group", text }, { idempotencyKey: `control-digest:${vnDay(now)}` });
  if (modeOf(ctx) === "shadow") return "draft";
  // What the message reported is done with; in shadow it was only a draft, so it stays for the real one.
  ctx.pack.alerts.markDigested(alertRows.map((a) => a.id));
  if (joiners.length > 0) setState(ctx, "new_members", "[]");
  return "sent";
}
