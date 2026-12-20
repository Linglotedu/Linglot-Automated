import { biMessage, biText, canFinishBeforeQuiet, same, vnDate, vnParts, type ActionCtx, type Bi, type ActionResult, type ActionView, type FeatureCtx, type GroupRecord, type Mode, type OutboxSettings, type Requester } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import { accuracyLine, type EvalGate } from "../../src/domain/accuracy.js";
import type { LinglotServices } from "../../src/services.js";
import type { ControlRoomSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "control-room";
const NO_CONTROL_ROOM_KEY = "control-room-no-control-room";
/**
 * Alerts of these levels go into the morning message. Critical ones of the past day go too, first and marked serious:
 * Telegram reaches Tri, but cô Hà reads Zalo.
 */
const DIGEST_LEVELS = new Set(["info", "warn"]);
const DIGEST_CRITICAL_MS = 86_400_000;
const DIGEST_ALERT_LINES = 8;
const DIGEST_JOINER_LINES = 8;
const DIGEST_TITLE_CHARS = 120;
const MAX_STORED_JOINERS = 100;
/** A progress row that cannot be read this many times in a row is closed with a warning. */
const MAX_PROGRESS_FAILURES = 10;
const DIGEST_LOOKBACK_MS = 7 * 86_400_000;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const settingsOf = (ctx: Ctx): ControlRoomSettings => ctx.settings.get<ControlRoomSettings>();

// --- texts that are not templates (both languages) ----------------------------------------------------------------------

/** Said to anyone without the BQL or admin role. It never repeats what they asked for. */
export const REFUSAL: Bi = {
  vi: "Dạ việc này {{me}} cần anh chị quản lý giao mới làm được ạ. {{You}} nhắn anh chị quản lý giúp {{me}} nhé.",
  en: "I can only do this when the management asks. Please check with someone in the management.",
};
export const WRONG_PLACE: Bi = {
  vi: "Lệnh này chỉ dùng trong nhóm điều hành, nhóm thử nghiệm hoặc nhắn riêng cho {{me}} nhé.",
  en: "This command works only in the control group, the test group or a direct message to me.",
};
export const TRIAL_NOTE: Bi = { vi: "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm", en: "Trial phase: messages go to the test group only" };
export const TRIAL_REFUSAL: Bi = {
  vi: "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi.",
  en: "Trial phase: messages go to the test group only. This message was not sent.",
};
/** Said while sending is stopped ("dừng gửi"), to anything that would send outside the control room. */
export const STOPPED_REFUSAL: Bi = {
  vi: "{{Me}} đang dừng gửi nên chưa gửi tin này. Muốn gửi lại, gõ “tiếp tục gửi” (cần ban quản lý duyệt), rồi gõ lại lệnh.",
  en: "Sending is stopped, so this message was not sent. To send again, type “resume sending” (the management must approve), then type the command again.",
};
const BAD_TARGET: Bi = {
  vi: '{{Me}} chưa hiểu bạn muốn gửi vào nhóm nào. Bạn ghi mã lớp (ví dụ B1.7, B2.2), "tất cả nhóm chính" hoặc "nhóm thử nghiệm" nhé.',
  en: 'I could not tell which groups to send to. Write class codes (for example B1.7, B2.2), "all main groups" or "test group".',
};

/** A template in both languages, without the line break its files end with. */
export const render = (ctx: Ctx, name: string, data: Record<string, unknown>): Bi => {
  const b = ctx.templates.both(name, data);
  return { vi: b.vi.trim(), en: b.en.trim() };
};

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
const dayMonth = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}`;
};

export function getState(ctx: Ctx, key: string): string | undefined {
  return (ctx.db.prepare("SELECT value FROM f_control_room_state WHERE key = ?").get(key) as { value: string } | undefined)?.value;
}
export function setState(ctx: Ctx, key: string, value: string): void {
  ctx.db.prepare("INSERT INTO f_control_room_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

const FEATURE_NAMES: Record<string, Bi> = {
  "core-pipeline": { vi: "trả lời lệnh", en: "command replies" },
  "core-ask": { vi: "xin duyệt", en: "approval requests" },
  "control-room": { vi: "phòng điều khiển", en: "control room" },
  "group-registry": { vi: "sổ nhóm Zalo", en: "group registry" },
  grading: { vi: "chấm bài", en: "grading" },
};
const featureName = (id: string): Bi => FEATURE_NAMES[id] ?? same(id);
/** "sổ nhóm Zalo: 30 tin" / "group registry: 30 messages". */
const countLine = (name: Bi, n: number): Bi => ({ vi: `${name.vi}: ${n} tin`, en: `${name.en}: ${n} message${n === 1 ? "" : "s"}` });

// --- where a command may be given, and how it is answered -------------------------------------------------------------

/** The control group, the test group, or a direct message (a thread that is no known group and is the person's own). */
export function placeAllowed(ctx: Ctx, r: Requester): boolean {
  if (r.kind !== "person") return true;
  const pin = ctx.pack.pinned();
  if (r.threadId === pin.controlGroupId || r.threadId === pin.testGroupId) return true;
  return r.threadId === r.zaloId && ctx.directory.group(r.threadId) === null;
}

export const threadKindOf = (r: { threadId: string; zaloId: string }) => (r.threadId === r.zaloId ? ("user" as const) : ("group" as const));

/** A thread to tell about a broadcast, with its kind (a direct message is not a group). */
export type ReplyTo = { threadId: string; threadKind: "group" | "user" };

/**
 * The reply to the person who asked. In shadow mode it is a draft in the outbox (nothing is said aloud); otherwise it is
 * the action's message, which the pipeline sends where the command was given.
 */
export function answer(actx: ActionCtx, text: Bi, data?: unknown): ActionResult {
  const r = actx.requester;
  if (actx.mode === "shadow" && r.kind === "person") {
    actx.send({ threadId: r.threadId, threadKind: threadKindOf(r), ...biText(text) });
    return { data: { draft: true, ...(data !== undefined ? { data } : {}) } };
  }
  return { ...biMessage(text), ...(data !== undefined ? { data } : {}) };
}

// --- status ------------------------------------------------------------------------------------------------------------

const PHASES: Record<string, Bi> = {
  starting: { vi: "đang khởi động", en: "is starting" },
  running: { vi: "chạy bình thường", en: "is running normally" },
  "needs-qr": { vi: "chờ quét mã đăng nhập Zalo", en: "is waiting for the Zalo QR code to be scanned" },
  "needs-attention": { vi: "cần được kiểm tra", en: "needs checking" },
  stopping: { vi: "đang dừng", en: "is stopping" },
  stopped: { vi: "đã dừng", en: "has stopped" },
  failed: { vi: "gặp lỗi", en: "has failed" },
};

function healthLine(ctx: Ctx): { state: Bi; zalo: Bi; version: string; queued: number; drafts: number; hold: Bi; reason: Bi } {
  const h = ctx.pack.health();
  const account = h.channel.account ? ` (${h.channel.account.name})` : "";
  return {
    state: PHASES[h.phase] ?? same(h.phase),
    zalo: h.channel.connected ? { vi: `đã kết nối${account}`, en: `connected${account}` } : { vi: "chưa kết nối", en: "not connected" },
    version: h.version,
    queued: h.queue.queued,
    drafts: h.queue.drafts,
    hold: { vi: h.familyHold ?? "", en: h.familyHoldEn ?? h.familyHold ?? "" },
    reason: { vi: h.reasonVi ?? "", en: h.reasonEn ?? h.reasonVi ?? "" },
  };
}

/** "14:05 21/12" in Vietnam time. */
const timeDay = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")} ${dayMonth(d)}`;
};

/** The status line while sending is stopped, or empty. */
function stoppedLine(ctx: Ctx): Bi {
  const s = ctx.pack.sendingStopped();
  if (!s) return same("");
  const at = timeDay(s.at);
  return {
    vi: `Đang dừng gửi (từ ${at}): {{me}} chỉ gửi vào nhóm điều hành. Gõ “tiếp tục gửi” để gửi lại.`,
    en: `Sending is stopped (since ${at}): I write only to the control group. Type “resume sending” to send again.`,
  };
}

/** What the bot is waiting for or about to do: open approvals, broadcasts held for the morning, broadcasts in progress. */
function waitingLines(ctx: Ctx): Bi[] {
  const lines: Bi[] = [];
  const codes = ctx.pack.openApprovals();
  if (codes.length > 0) lines.push({ vi: `Đang chờ duyệt: ${codes.join(", ")}.`, en: `Waiting for approval: ${codes.join(", ")}.` });
  const held = ctx.db.prepare("SELECT payload, release_at FROM f_control_room_held ORDER BY release_at").all() as { payload: string; release_at: string }[];
  for (const h of held) {
    const n = (JSON.parse(h.payload) as BroadcastJob).threadIds.length;
    const at = timeDay(new Date(h.release_at));
    lines.push({ vi: `Đang giữ 1 tin gửi hàng loạt tới sáng: ${n} nhóm, gửi lúc ${at}.`, en: `1 broadcast held for the morning: ${n} group(s), sending at ${at}.` });
  }
  const running = ctx.db.prepare("SELECT broadcast_id FROM f_control_room_broadcasts WHERE done_sent = 0 ORDER BY created_at").all() as { broadcast_id: string }[];
  for (const r of running) {
    try {
      if (ctx.pack.broadcasts.state(r.broadcast_id) !== "running") continue;
      const p = ctx.pack.broadcasts.progress(r.broadcast_id);
      lines.push({ vi: `Đang gửi hàng loạt: ${p.sent}/${p.total} nhóm đã nhận.`, en: `Broadcast in progress: ${p.sent}/${p.total} group(s) have received it.` });
    } catch {
      // unreadable: the progress job reports it
    }
  }
  return lines;
}

export const statusText = (ctx: Ctx): Bi => {
  const now = ctx.clock.now();
  const trial = settingsOf(ctx).broadcastTargets === "test-only" ? TRIAL_NOTE : same("");
  return render(ctx, "status", {
    ...healthLine(ctx), trial, stopped: stoppedLine(ctx), waiting: waitingLines(ctx), sentToday: sentBetween(ctx, dayStart(now), addDays(now, 1)).total,
  });
};

/** A broadcast held for the morning that "dừng gửi" dropped. */
export type DroppedHeld = { groups: number; releaseAt: Date };

/** "Dừng gửi" drops every broadcast held for the morning: a later "tiếp tục gửi" must never start one of them. */
export function dropAllHeld(ctx: Ctx): DroppedHeld[] {
  return ctx.db.transaction((): DroppedHeld[] => {
    const rows = ctx.db.prepare("SELECT payload, release_at FROM f_control_room_held ORDER BY release_at").all() as { payload: string; release_at: string }[];
    ctx.db.prepare("DELETE FROM f_control_room_held").run();
    return rows.map((r) => {
      let groups = 0;
      try {
        groups = (JSON.parse(r.payload) as Partial<BroadcastJob>).threadIds?.length ?? 0;
      } catch {
        // unreadable: still dropped
      }
      return { groups, releaseAt: new Date(r.release_at) };
    });
  })();
}

/** "Tiếp tục gửi" while the control room is in trial mode: a trial feature asks no approval, so it cannot resume here. */
export const RESUME_IN_SHADOW: Bi = {
  vi: "Phòng điều khiển đang ở chế độ thử nên việc gửi lại không xin duyệt được ở đây. Để gửi lại: mở Bảng điều khiển, mục Tính năng, chuyển “Phòng điều khiển” sang “Tự động”, rồi gõ lại “tiếp tục gửi”.",
  en: "The control room is in trial mode, so sending again cannot be approved from here. To send again: open the dashboard, Features, switch “Control room” to “Auto”, then type “resume sending” again.",
};

/** "Dừng gửi": what was stopped, in both languages. */
export function stopSendingText(results: { sent: number; total: number }[], held: DroppedHeld[] = [], trial = false): Bi {
  const lines = results.map((r) => ({ vi: `- Đợt gửi hàng loạt đã dừng: ${r.sent}/${r.total} nhóm đã nhận tin.`, en: `- Broadcast stopped: ${r.sent}/${r.total} group(s) had received it.` }));
  for (const h of held) {
    const at = timeDay(h.releaseAt);
    lines.push({ vi: `- Đã bỏ tin gửi hàng loạt đang giữ tới ${at} (${h.groups} nhóm): tin này sẽ không được gửi nữa.`, en: `- Dropped the broadcast held until ${at} (${h.groups} group(s)): it will not be sent.` });
  }
  const resume: Bi = trial
    ? { vi: "Muốn gửi lại: chuyển “Phòng điều khiển” sang “Tự động” (Bảng điều khiển, mục Tính năng) rồi gõ “tiếp tục gửi” (cần ban quản lý duyệt).", en: "To send again: switch “Control room” to “Auto” (dashboard, Features), then type “resume sending” (the management must approve)." }
    : { vi: "Muốn gửi lại, gõ “tiếp tục gửi” (cần ban quản lý duyệt).", en: "To send again, type “resume sending” (the management must approve)." };
  return {
    vi: ["Đã dừng gửi: {{me}} không gửi tin nào nữa, trừ vào nhóm điều hành.", ...lines.map((l) => l.vi), resume.vi].join("\n"),
    en: ["Sending stopped: I send nothing more, except to the control group.", ...lines.map((l) => l.en), resume.en].join("\n"),
  };
}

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

export function sentTodayText(ctx: Ctx, classId: string | undefined): Bi {
  const now = ctx.clock.now();
  const { total, rows } = sentBetween(ctx, dayStart(now), addDays(now, 1));
  if (classId !== undefined) {
    const perGroup = new Map<string, number>();
    for (const r of rows) if (ctx.directory.group(r.thread_id)?.classId === classId) perGroup.set(r.thread_id, (perGroup.get(r.thread_id) ?? 0) + r.n);
    const classTotal = [...perGroup.values()].reduce((s, n) => s + n, 0);
    const lines = [...perGroup].map(([id, n]) => countLine(groupName(ctx, id), n));
    const day = dayMonth(now);
    return render(ctx, "sent-today", {
      head: classTotal === 0
        ? { vi: `Hôm nay (${day}) chưa có tin nào gửi tới các nhóm lớp ${classId}.`, en: `Today (${day}) no message has gone to the groups of class ${classId}.` }
        : { vi: `Hôm nay (${day}) các nhóm lớp ${classId} nhận ${classTotal} tin:`, en: `Today (${day}) the groups of class ${classId} received ${classTotal} message${classTotal === 1 ? "" : "s"}:` },
      lines,
    });
  }
  const perFeature = new Map<string, number>();
  for (const r of rows) perFeature.set(r.feature, (perFeature.get(r.feature) ?? 0) + r.n);
  const lines = [...perFeature].sort((a, b) => b[1] - a[1]).map(([f, n]) => countLine(featureName(f), n));
  const day = dayMonth(now);
  return render(ctx, "sent-today", {
    head: total === 0
      ? { vi: `Hôm nay (${day}) {{me}} chưa gửi tin nào.`, en: `Today (${day}) I have not sent anything yet.` }
      : { vi: `Hôm nay (${day}) {{me}} đã gửi ${total} tin:`, en: `Today (${day}) I sent ${total} message${total === 1 ? "" : "s"}:` },
    lines,
  });
}

// --- AI spending ---------------------------------------------------------------------------------------------------------

const usd = (n: number): string => n.toFixed(2);

/** "Chi phí AI tháng này?": this month's AI spending against the cap, today's, and each feature's (largest first). */
export function aiSpendText(ctx: Ctx): Bi {
  const s = ctx.ai.spend();
  const p = vnParts(ctx.clock.now());
  const month = `${String(p.m).padStart(2, "0")}/${p.y}`;
  const percent = s.capUsd > 0 ? Math.round((100 * s.monthUsd) / s.capUsd) : 0;
  const lines = Object.entries(s.byFeature)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([f, v]) => { const name = featureName(f); return { vi: `${name.vi}: ${usd(v)} USD`, en: `${name.en}: ${usd(v)} USD` }; });
  return render(ctx, "ai-spend", { month, spent: usd(s.monthUsd), cap: usd(s.capUsd), percent, day: usd(s.dayUsd), lines });
}

// --- broadcast targets ---------------------------------------------------------------------------------------------------

export type Resolved = { ok: true; threadIds: string[]; labels: string[] } | { ok: false; reason: Bi };

/** A group's name for a message, or "unknown group". */
const groupName = (ctx: { directory: { group(id: string): { name: string } | null } }, id: string): Bi => {
  const name = ctx.directory.group(id)?.name;
  return name === undefined ? { vi: "nhóm không rõ", en: "unknown group" } : same(name);
};

/**
 * Turns "b1.7, b2.2", "tat ca nhom chinh" / "all main groups" or "thu nghiem" / "test group" (folded text) into group
 * ids and names.
 */
export function resolveTargets(ctx: Ctx, folded: string): Resolved {
  const tokens = folded.split(/\s*(?:,|;|\bva\b|\band\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  if (tokens.length === 0) return { ok: false, reason: BAD_TARGET };
  const found = new Map<string, string>();
  const missing: Bi[] = [];
  const add = (g: GroupRecord): void => void found.set(g.zaloId, g.name);
  for (const token of tokens) {
    if (/^(tat ca (cac )?nhom chinh|all (the )?main groups)$/u.test(token)) {
      const mains = ctx.directory.activeGroups().filter((g) => g.kind === "main");
      if (mains.length === 0) missing.push({ vi: "nhóm chính nào", en: "any main group" });
      mains.forEach(add);
    } else if (/^((nhom )?thu nghiem|(the )?test( group)?)$/u.test(token)) {
      const id = ctx.pack.pinned().testGroupId;
      const g = id === undefined ? null : ctx.directory.group(id);
      if (!g || !g.active) {
        return {
          ok: false,
          reason: {
            vi: "Chưa chọn nhóm thử nghiệm (Bảng điều khiển, mục Cài đặt, ô “Nhóm thử nghiệm”) nên {{me}} chưa gửi được.",
            en: "No test group is chosen yet (dashboard, Settings, “Test group”), so I could not send.",
          },
        };
      }
      add(g);
    } else if (CLASS_ID_PATTERN.test(token.toUpperCase())) {
      const classId = token.toUpperCase();
      const mains = ctx.directory.groupsOfClass(classId).filter((g) => g.kind === "main");
      if (mains.length === 0) missing.push({ vi: `nhóm chính của lớp ${classId}`, en: `the main group of class ${classId}` });
      mains.forEach(add);
    } else {
      return { ok: false, reason: BAD_TARGET };
    }
  }
  if (missing.length > 0) {
    return {
      ok: false,
      reason: {
        vi: `{{Me}} chưa thấy ${missing.map((m) => m.vi).join(", ")} nên chưa gửi gì. Bạn kiểm tra lại giúp {{me}} nhé.`,
        en: `I cannot find ${missing.map((m) => m.en).join(", ")}, so nothing was sent. Please check.`,
      },
    };
  }
  return { ok: true, threadIds: [...found.keys()], labels: [...found.values()] };
}

/** The text the approver sees, built from the groups that will really be written to (never from what the caller says). */
export function preview(view: ActionView, threadIds: string[], text: string): Bi {
  const test = view.pinned().testGroupId;
  const s = view.settings.effective<ControlRoomSettings>(FEATURE_ID);
  const b = view.templates.both("broadcast-preview", {
    count: threadIds.length,
    targets: threadIds.map((id) => groupName(view, id)),
    text,
    late: !canFinishBeforeQuiet(threadIds.length, view.now(), view.settings.effective<OutboxSettings>("outbox")),
    quietStart: view.settings.effective<OutboxSettings>("outbox").quietStart,
    trial: s.broadcastTargets === "test-only" && threadIds.some((id) => id !== test),
  });
  return { vi: b.vi.trim(), en: b.en.trim() };
}

/** The same view the approval text gets, for the preview shown by the command itself. */
export const viewOf = (ctx: Ctx): ActionView => ({
  directory: ctx.directory, pinned: ctx.pack.pinned, settings: ctx.pack.settings, now: () => ctx.clock.now(), templates: ctx.templates,
});

/** Whether the setting lets a broadcast go to all of these threads. The preview shows anything; approval is where this refuses. */
export function targetsAllowed(ctx: Ctx, threadIds: string[]): boolean {
  const test = ctx.pack.pinned().testGroupId;
  const live = (id: string): boolean => ctx.directory.group(id)?.active === true;
  if (settingsOf(ctx).broadcastTargets === "test-only") return threadIds.every((id) => id === test && live(id));
  return threadIds.every((id) => live(id) && (id === test || ctx.directory.group(id)?.kind === "main"));
}

// --- starting a broadcast ---------------------------------------------------------------------------------------------

export type BroadcastJob = { threadIds: string[]; text: string; nonce: string; by: string; approver: string; where: ReplyTo[] };

/**
 * Makes the broadcast, confirms it and writes down its nonce in ONE transaction: it either all happens or none of it does,
 * so a crash can never leave a broadcast that a second run would repeat.
 */
export function startBroadcast(ctx: Ctx, j: BroadcastJob): string {
  return ctx.db.transaction((): string => {
    const b = ctx.broadcast.create({ threadIds: j.threadIds, message: { text: j.text }, requestedBy: j.by });
    // The preview was approved by the control room: that is the confirmation a broadcast to many groups needs.
    if (b.needsConfirmation) ctx.pack.confirmBroadcast(b.id, j.approver);
    ctx.db
      .prepare("INSERT INTO f_control_room_broadcasts (broadcast_id, nonce, reply_threads, created_at) VALUES (?, ?, ?, ?)")
      .run(b.id, j.nonce, JSON.stringify(j.where), ctx.clock.now().toISOString());
    return b.id;
  })();
}

export const alreadyStarted = (ctx: Ctx, nonce: string): boolean =>
  ctx.db.prepare("SELECT 1 FROM f_control_room_broadcasts WHERE nonce = ? UNION SELECT 1 FROM f_control_room_held WHERE nonce = ?").get(nonce, nonce) !== undefined;

/** The next time quiet hours end (`outbox.quietEnd`): today's if it is still to come, otherwise tomorrow's. */
function nextQuietEnd(ctx: Ctx): Date {
  const [h, m] = ctx.pack.settings.effective<OutboxSettings>("outbox").quietEnd.split(":").map(Number) as [number, number];
  const now = ctx.clock.now();
  const p = vnParts(now);
  const today = vnDate(p.y, p.m, p.d, h, m);
  return today.getTime() > now.getTime() ? today : vnDate(p.y, p.m, p.d + 1, h, m);
}

/** True when the broadcast was held for the morning because it cannot finish before quiet hours but could from then. */
export function holdIfLate(ctx: Ctx, j: BroadcastJob): Date | undefined {
  const outbox = ctx.pack.settings.effective<OutboxSettings>("outbox");
  if (canFinishBeforeQuiet(j.threadIds.length, ctx.clock.now(), outbox)) return undefined;
  const at = nextQuietEnd(ctx);
  if (!canFinishBeforeQuiet(j.threadIds.length, at, outbox)) return undefined; // too big for any day: start now, the outbox spreads it
  ctx.db.prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)").run(j.nonce, JSON.stringify(j), at.toISOString(), ctx.clock.now().toISOString());
  return at;
}

const HELD_EXPIRY_MS = 3 * 3_600_000;
const MAX_RELEASE_TRIES = 10;

type HeldRow = { nonce: string; payload: string; release_at: string; tries: number };

/** Anyone whose role still lets them ask for or approve a broadcast (the admin page and the scheduler need none). */
const mayStillAct = (ctx: Ctx, who: string): boolean => who === "admin-page" || who === "scheduler" || ctx.directory.hasRole(who, "bql") || ctx.directory.hasRole(who, "admin");

/** Why a held broadcast may not start now, or undefined when every gate still holds. */
function heldRefusal(ctx: Ctx, j: BroadcastJob): Bi | undefined {
  if (!targetsAllowed(ctx, j.threadIds)) return { vi: "đang trong giai đoạn thử, chỉ được gửi vào nhóm thử nghiệm", en: "this is the trial phase, when messages may go to the test group only" };
  if (!mayStillAct(ctx, j.by) || !mayStillAct(ctx, j.approver)) return { vi: "người yêu cầu hoặc người duyệt không còn quyền", en: "the person who asked or who approved no longer has the right" };
  return undefined;
}

/**
 * After a restore: a held broadcast that was due before the restore may already have been started (the backup is older
 * than its release), so it is dropped, never started again, and the group is told. Returns how many were dropped.
 */
export function dropDueHeldAfterRestore(ctx: Ctx, now: Date): number {
  const rows = ctx.db.prepare("SELECT nonce, payload FROM f_control_room_held WHERE release_at <= ?").all(now.toISOString()) as { nonce: string; payload: string }[];
  const reason: Bi = {
    vi: "máy vừa được khôi phục từ bản sao lưu và tin này đã tới giờ gửi, nên có thể đã được gửi rồi; xem trong nhóm, nếu chưa có thì gửi lại bằng lệnh",
    en: "the machine was just restored from a backup and this message was already due, so it may have gone out; check the groups, and send it again with the command if it has not",
  };
  for (const r of rows) {
    ctx.db.prepare("DELETE FROM f_control_room_held WHERE nonce = ?").run(r.nonce);
    const j = JSON.parse(r.payload) as BroadcastJob;
    for (const w of j.where ?? []) ctx.send({ ...w, ...biText(render(ctx, "broadcast-held-refused", { reason })) }, { idempotencyKey: `control-held-restored:${r.nonce}:${w.threadId}` });
  }
  return rows.length;
}

/**
 * Starts the held broadcasts whose time has come, each one on its own. Everything that was true at approval is checked
 * again: the mode, the trial-phase setting and the roles. A row that fails a check is dropped with an explanation (no
 * retry); one that waited more than three hours past its time expires; a start that keeps failing is dropped after 10 tries.
 */
export function releaseHeld(ctx: Ctx): void {
  const now = ctx.clock.now();
  const mode = modeOf(ctx);
  const rows = ctx.db.prepare("SELECT nonce, payload, release_at, tries FROM f_control_room_held ORDER BY release_at").all() as HeldRow[];
  for (const r of rows) {
    const j = JSON.parse(r.payload) as BroadcastJob;
    const due = new Date(r.release_at).getTime() <= now.getTime();
    const expired = now.getTime() - new Date(r.release_at).getTime() > HELD_EXPIRY_MS;
    const drop = (reason: Bi): void => {
      ctx.db.prepare("DELETE FROM f_control_room_held WHERE nonce = ?").run(r.nonce);
      for (const w of j.where) ctx.send({ ...w, ...biText(render(ctx, "broadcast-held-refused", { reason })) }, { idempotencyKey: `control-held-drop:${r.nonce}:${w.threadId}` });
    };
    if (expired) {
      drop({ vi: "đã quá hạn, tin không còn được gửi nữa", en: "it is past its time, so it will not be sent any more" });
      continue;
    }
    // While sending is stopped a held broadcast waits (it still expires as above).
    if (!due || mode === "off" || ctx.pack.sendingStopped()) continue;
    if (mode === "shadow") {
      drop({ vi: "tính năng đang ở chế độ thử", en: "the feature is in trial (shadow) mode" });
      continue;
    }
    const why = heldRefusal(ctx, j);
    if (why !== undefined) {
      drop(why);
      continue;
    }
    try {
      ctx.db.transaction(() => {
        ctx.db.prepare("DELETE FROM f_control_room_held WHERE nonce = ?").run(r.nonce);
        startBroadcast(ctx, j);
      })();
      for (const w of j.where) {
        ctx.send({ ...w, text: "Đã tới giờ gửi: {{me}} bắt đầu gửi tin đã duyệt trước đó.", textEn: "It is time: I am starting to send the message approved earlier." }, { idempotencyKey: `control-release:${r.nonce}:${w.threadId}` });
      }
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), tries: r.tries + 1 }, "held broadcast could not be started");
      if (r.tries + 1 >= MAX_RELEASE_TRIES) {
        ctx.pack.alert({
          level: "warn", key: `control-room-held:${r.nonce}`, titleVi: "Không gửi được tin đang giữ",
          detailVi: "Linglot đã thử nhiều lần mà không bắt đầu gửi được một tin đã duyệt và đang giữ, nên bỏ tin đó. Hãy gõ lại lệnh nếu vẫn cần gửi.",
          titleEn: "A held message could not be sent",
          detailEn: "Linglot tried several times to start sending an approved, held message and could not, so it dropped it. Type the command again if it still needs to go out.",
        });
        drop({ vi: "đã thử nhiều lần mà không bắt đầu gửi được", en: "tried several times and could not start sending it" });
      } else {
        ctx.db.prepare("UPDATE f_control_room_held SET tries = tries + 1 WHERE nonce = ?").run(r.nonce);
      }
    }
  }
}

/** Deletes every held broadcast and says how many there were. */
export function cancelHeld(ctx: Ctx, really: boolean): number {
  const n = (ctx.db.prepare("SELECT COUNT(*) AS n FROM f_control_room_held").get() as { n: number }).n;
  if (really && n > 0) ctx.db.prepare("DELETE FROM f_control_room_held").run();
  return n;
}

// --- progress of a broadcast ---------------------------------------------------------------------------------------------------

type BroadcastRow = { broadcast_id: string; reply_threads: string; half_sent: number; done_sent: number; failures: number };

/** Replies at half way and at the end, each once (the key makes a repeat harmless). */
export function reportProgress(ctx: Ctx): void {
  const rows = ctx.db.prepare("SELECT broadcast_id, reply_threads, half_sent, done_sent, failures FROM f_control_room_broadcasts WHERE done_sent = 0 ORDER BY created_at").all() as BroadcastRow[];
  for (const row of rows) {
    let progress;
    let state;
    try {
      progress = ctx.pack.broadcasts.progress(row.broadcast_id);
      state = ctx.pack.broadcasts.state(row.broadcast_id);
    } catch (err) {
      ctx.log.warn({ broadcastId: row.broadcast_id, err: msgOf(err) }, "broadcast progress unreadable");
      if (row.failures + 1 >= MAX_PROGRESS_FAILURES) {
        ctx.db.prepare("UPDATE f_control_room_broadcasts SET failures = failures + 1, done_sent = 1 WHERE broadcast_id = ?").run(row.broadcast_id);
        ctx.log.warn({ broadcastId: row.broadcast_id }, "broadcast progress closed after repeated failures");
        ctx.pack.alert({
          level: "warn", key: `control-room-progress:${row.broadcast_id}`, titleVi: "Không theo dõi được một đợt gửi tin",
          detailVi: "Linglot không đọc được tiến độ của một đợt gửi tin sau nhiều lần thử nên thôi báo tiến độ cho đợt đó. Tin vẫn gửi như bình thường; xem Bảng điều khiển, mục Bảo trì, nếu cần.",
          titleEn: "A broadcast could not be followed",
          detailEn: "Linglot could not read the progress of a broadcast after several tries, so it stopped reporting on it. The messages still go out as usual; see the dashboard, Maintenance, if needed.",
        });
      } else {
        ctx.db.prepare("UPDATE f_control_room_broadcasts SET failures = failures + 1 WHERE broadcast_id = ?").run(row.broadcast_id);
      }
      continue;
    }
    const threads = JSON.parse(row.reply_threads) as ReplyTo[];
    const finished = state === "done" || state === "cancelled";
    const handled = progress.sent + progress.skipped + progress.failed + progress.cancelled;
    const say = (kind: "half" | "done", text: Bi): void => {
      for (const t of threads) ctx.send({ ...t, ...biText(text) }, { idempotencyKey: `control-progress:${row.broadcast_id}:${kind}:${t.threadId}` });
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

/**
 * The first time the control group (by its pinned id, never by its name) is known as the control group, that is written
 * down, so people who join later are named in the morning message. Nobody gets a role for being in the group: the owner
 * ticks the management on the admin page (Cài đặt, “Người và vai trò”). A wrong pin can then give no one any right.
 */
export function noteControlRoom(ctx: Ctx): "done" | "already" | "waiting" {
  if (getState(ctx, "first_roles_done") !== undefined) return "already";
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined || ctx.directory.group(control)?.kind !== "control") return "waiting";
  setState(ctx, "first_roles_done", ctx.clock.now().toISOString());
  ctx.log.info({}, "control room known; the management is chosen on the admin page");
  return "done";
}

/** Notes people who joined the control room after it was first known. They get no role; the digest names them. */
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
  setState(ctx, "new_members", JSON.stringify(known.slice(-MAX_STORED_JOINERS)));
  ctx.log.info({ count: fresh.length }, "new member(s) in the control room; no role granted");
}

// --- the Phase 1 lines of the morning message ------------------------------------------------------------------------------------

const DIGEST_SECTION_LINES = 8;
const DIGEST_LINE_CHARS = 220;
const SHEET_QUEUE_MS = 3_600_000;
/** A skipped step is looked for this many days back, and told once: the bot may have been off for more than a day. */
const SKIPPED_LOOKBACK_DAYS = 3;
const MAX_REPORTED_STEPS = 200;
const SKIPPED_STATE = "skipped_reported";
const pad2 = (n: number): string => String(n).padStart(2, "0");
const hhmm = (d: Date): string => {
  const p = vnParts(d);
  return `${pad2(p.hh)}:${pad2(p.mm)}`;
};
const ddmm = (d: Date): string => dayMonth(d);
/** "2026-12-21" as "21/12". */
const ddmmOfDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const cutText = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** At most `DIGEST_SECTION_LINES` lines, then one line saying how many more there are. */
function capLines(lines: Bi[]): Bi[] {
  if (lines.length <= DIGEST_SECTION_LINES) return lines;
  const more = lines.length - DIGEST_SECTION_LINES;
  return [...lines.slice(0, DIGEST_SECTION_LINES), { vi: `… và ${more} dòng khác`, en: `… and ${more} more` }];
}

/** Keeps the lines of one class together (sorted by class id; the order inside a class stays as given). */
function byClass<T extends { classId?: string | undefined }>(rows: T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.classId ?? "~").localeCompare(b.r.classId ?? "~") || a.i - b.i)
    .map((x) => x.r);
}

const withClass = (classId: string | undefined, text: Bi): Bi => (classId === undefined ? text : { vi: `${classId}: ${text.vi}`, en: `${classId}: ${text.en}` });

/** What each step of a feature's ledger is called to people (the key of an unknown step is shown as it is). */
const STEP_LABELS: Record<string, Bi> = {
  "link-nudge": { vi: "nhắc GV gửi link phòng học", en: "nudge to the GV for the lesson link" },
  "link-alert": { vi: "báo ban quản lý chưa có link phòng học", en: "alert to the management about the missing lesson link" },
  "report-nudge": { vi: "nhắc GV gửi báo cáo buổi học", en: "nudge to the GV for the lesson report" },
  "report-late": { vi: "báo ban quản lý chưa có báo cáo buổi học", en: "alert to the management about the missing lesson report" },
  ask: { vi: "hỏi GV bài bổ sung của tuần", en: "asking the GV for the week's supplementary work" },
  "ask-reminder": { vi: "nhắc GV về bài bổ sung", en: "reminder to the GV about the supplementary work" },
  "plan-copy": { vi: "lên kế hoạch tuần mới", en: "making the new week's plan" },
  draft: { vi: "soạn kế hoạch tuần để GV duyệt", en: "drafting the weekly plan for the GV's approval" },
  "post-draft": { vi: "đăng kế hoạch tuần (bản nháp)", en: "posting the weekly plan (draft)" },
  post: { vi: "đăng kế hoạch tuần", en: "posting the weekly plan" },
  "gv-reminder": { vi: "nhắc GV duyệt kế hoạch tuần", en: "reminder to the GV to approve the weekly plan" },
  "bql-decision": { vi: "báo ban quản lý quyết định về kế hoạch tuần", en: "asking the management to decide on the weekly plan" },
  deadline: { vi: "nhắc hạn nộp bài thứ Bảy", en: "Saturday homework deadline reminder" },
  tomorrow: { vi: "nhắc buổi học ngày mai", en: "reminder of tomorrow's session" },
  soon: { vi: "nhắc buổi học sắp bắt đầu", en: "reminder that the session starts soon" },
  recording: { vi: "nhắc giáo viên bổ sung link record", en: "reminder to the teachers for the recording link" },
  marking: { vi: "nhắc giáo viên chấm bài tối thứ 7", en: "Saturday marking reminder to the teachers" },
  nudges: { vi: "nhắc riêng học viên còn thiếu bài", en: "nudges to students with homework missing" },
  "friday-table": { vi: "bảng tiến độ nộp bài thứ 6", en: "Friday homework progress table" },
  "week-close": { vi: "khoá tuần tối Chủ nhật", en: "the Sunday week close" },
  "stats-draft": { vi: "bản thống kê bài tập gửi giáo viên duyệt", en: "the homework stats draft for the GV" },
  "stats-late-ask": { vi: "hỏi giáo viên duyệt thống kê", en: "asking the GV to approve the stats" },
  "stats-reminder": { vi: "nhắc giáo viên duyệt thống kê", en: "the reminder to approve the stats" },
  "stats-bql": { vi: "hỏi ban quản lý về thống kê chưa duyệt", en: "asking the management about stats not approved" },
  "stats-deadline": { vi: "kiểm tra hạn đăng thống kê 12:00", en: "the 12:00 stats deadline check" },
  brief: { vi: "ghi chú trước buổi học gửi giáo viên", en: "the pre-class brief to the GV" },
};

/** How each kind of homework is named in the morning message. */
const KIND_LABELS: Record<string, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
  test: { vi: "bài kiểm tra", en: "test" },
};
/** What a family said before late work counts as its reason: an excuse, an absence, a request for more time, a dispute. */
const REASON_KINDS = new Set(["excuse", "absence", "extension", "dispute"]);
/** A reason is looked for this far before the work arrived (and never after it). */
const REASON_LOOKBACK_MS = 3 * 86_400_000;
const REASON_CHARS = 120;

/**
 * Late work received yesterday, with the reason the family gave (their words, cut short), for the GV's decision whether to
 * count it on time (scenarios §8.B). Facts only; a student without a reason is said to have none.
 */
function lateWorkLines(ctx: Ctx, from: Date, to: Date): Bi[] {
  const lines: { classId: string; text: Bi }[] = [];
  for (const s of ctx.pack.submissions.lateBetween(from, to)) {
    const name = ctx.pack.students.get(s.studentId)?.name ?? s.studentId;
    const a = s.assignmentId === undefined ? undefined : ctx.pack.weeks.assignments(s.classId, s.forWeek).find((x) => x.id === s.assignmentId);
    const what = a === undefined ? { vi: "bài", en: "homework" } : (KIND_LABELS[a.kind] ?? same(a.kind));
    const reason = ctx.pack.notices
      .since(new Date(s.receivedAt.getTime() - REASON_LOOKBACK_MS), { studentId: s.studentId })
      // Only what was said before the work arrived can be its reason; a notice has no assignment to match it against.
      .filter((n) => REASON_KINDS.has(n.kind) && n.at.getTime() <= s.receivedAt.getTime() && n.at.getTime() < to.getTime())
      .at(-1);
    const why: Bi = reason ? { vi: `lý do gia đình báo: “${cutText(reason.text, REASON_CHARS)}”`, en: `reason the family gave: “${cutText(reason.text, REASON_CHARS)}”` } : { vi: "chưa có lý do", en: "no reason given" };
    const at = `${hhmm(s.receivedAt)} ${ddmm(s.receivedAt)}`;
    lines.push({ classId: s.classId, text: { vi: `${name} nộp muộn ${what.vi} (${at}); ${why.vi}`, en: `${name} handed in ${what.en} late (${at}); ${why.en}` } });
  }
  return byClass(lines).map((l) => withClass(l.classId, l.text));
}

/** Display names of the people the lines name: the class groups, the staff groups and the control room. A group that cannot be read is left out. */
async function digestNames(ctx: Ctx, classIds: string[]): Promise<Map<string, string>> {
  const control = ctx.pack.pinned().controlGroupId;
  const groups = [
    ...ctx.directory.activeGroups().filter((g) => g.kind === "staff" || g.zaloId === control),
    ...classIds.flatMap((c) => ctx.directory.groupsOfClass(c).filter((g) => g.active && (g.kind === "main" || g.kind === "one_to_one"))),
  ];
  const names = new Map<string, string>();
  for (const g of groups) {
    try {
      for (const m of await ctx.pack.channel.groupMembers(g.zaloId)) if (!m.isSelf && m.displayName.trim() !== "" && !names.has(m.id)) names.set(m.id, m.displayName.trim());
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), groupId: g.zaloId }, "members not readable for the morning message");
    }
  }
  return names;
}

/**
 * Monday: grading's accuracy per level (Phase 3, Task 9): the GV's agreement over four weeks, the eval set (a level drafts
 * until it passes) and the §5.1 gate. Only levels with approved work in the last four weeks or an eval result; nothing
 * while grading is off.
 */
function gradingLines(ctx: Ctx): Bi[] {
  if (ctx.pack.modeOf("grading") === "off") return [];
  let gate: EvalGate;
  try {
    gate = ctx.pack.settings.effective<{ gate: EvalGate }>("grading").gate;
  } catch {
    return [];
  }
  const acc = ctx.pack.accuracy.levels();
  // Only levels with something to report: work approved in the last four weeks, or an eval-set result.
  const levels = new Set<string>([...acc.map((a) => a.level), ...ctx.pack.accuracy.evals.all().map((r) => r.level)].filter((l) => l !== "?"));
  return [...levels].sort().map((l) => accuracyLine(l, acc.find((a) => a.level === l), ctx.pack.accuracy.evals.of(l), gate));
}

type Phase1Lines = { todayLines: Bi[]; planLines: Bi[]; lateLines: Bi[]; skippedLines: Bi[]; sheetLines: Bi[]; unreachableLines: Bi[]; teacherGroupLines: Bi[]; unansweredLines: Bi[]; lateWorkLines: Bi[]; gradingLines: Bi[] };

/** The sections, and the keys of the skipped steps they name (they are marked as told once the message is really sent). */
type Phase1 = { lines: Phase1Lines; skippedKeys: string[] };

/** The sections added in Phase 1, each empty (and then left out of the message) when there is nothing to say. */
async function phase1Lines(ctx: Ctx, now: Date): Promise<Phase1> {
  const today = dayStart(now);
  const yesterday = addDays(today, -1);
  const sessions = ctx.pack.calendar.today(now);
  const waiting = ctx.pack.plansWaiting();
  const unreachable = ctx.pack.people.unreachable();
  const unanswered = ctx.pack.unansweredBetween(yesterday, today);
  const names = await digestNames(ctx, [...new Set([...sessions.map((s) => s.classId), ...waiting.map((w) => w.classId), ...unanswered.map((u) => u.classId)])]);
  const nameOf = (id: string | undefined): string | undefined => (id === undefined ? undefined : (names.get(id) ?? id));

  const todayLines = byClass(sessions).map((s): Bi => {
    const gv = nameOf(ctx.pack.people.gvOf(s.classId));
    const t = `${hhmm(s.startAt)}${gv === undefined ? "" : ` (GV ${gv})`}`;
    return withClass(s.classId, { vi: t, en: t });
  });
  const planLines = byClass(waiting).map((w): Bi => {
    const gv = nameOf(ctx.pack.people.gvOf(w.classId));
    return withClass(w.classId, {
      vi: `tuần ${ddmmOfDay(w.startDate)}, chờ ${gv === undefined ? "GV" : `GV ${gv}`} duyệt`,
      en: `week of ${ddmmOfDay(w.startDate)}, waiting for ${gv === undefined ? "the GV" : `GV ${gv}`}`,
    });
  });
  // Facts of yesterday only: a fact seen since midnight belongs to tomorrow's message, so no fact is told twice.
  const lateLines = byClass(ctx.pack.lapses.since(yesterday, { includeShadow: true }).filter((f) => f.observedAt.getTime() < today.getTime())).map((f): Bi => {
    // The evidence is "Vietnamese / English" (or Vietnamese only).
    const cut = f.evidence.indexOf(" / ");
    const vi = cut < 0 ? f.evidence : f.evidence.slice(0, cut);
    const en = cut < 0 ? f.evidence : f.evidence.slice(cut + 3);
    const line = (text: string, draft: string): string => `${cutText(text, DIGEST_LINE_CHARS)} (${f.rule})${f.shadow ? ` (${draft})` : ""}`;
    return withClass(f.classId, { vi: line(vi, "nháp"), en: line(en, "draft") });
  });
  const told = new Set(JSON.parse(getState(ctx, SKIPPED_STATE) ?? "[]") as string[]);
  const skipped = byClass(ctx.pack.steps.skippedSince(addDays(today, -SKIPPED_LOOKBACK_DAYS)).filter((s) => s.dueAt.getTime() < today.getTime() && !told.has(`${s.feature}:${s.key}`))).slice(0, DIGEST_SECTION_LINES);
  const skippedLines = skipped.map((s): Bi => {
    const label = STEP_LABELS[s.step] ?? same(s.step);
    const at = { vi: `${hhmm(s.dueAt)} ${ddmm(s.dueAt)}`, en: `${hhmm(s.dueAt)} on ${ddmm(s.dueAt)}` };
    return withClass(s.classId, { vi: `${label.vi}, đáng lẽ lúc ${at.vi}`, en: `${label.en}, due at ${at.en}` });
  });
  const sheetLines = [
    ...ctx.pack.sheets.draftsForDay(yesterday).map((d): Bi => withClass(d.classId, { vi: `bản nháp ghi vào tab “${d.tab}” (${d.header})`, en: `draft for tab “${d.tab}” (${d.header})` })),
    ...ctx.pack.sheets
      .pending()
      .filter((w) => now.getTime() - w.createdAt.getTime() > SHEET_QUEUE_MS)
      .map((w): Bi => withClass(w.classId, { vi: `tab “${w.tab}” (${w.header}) chưa ghi được từ ${hhmm(w.createdAt)} ${ddmm(w.createdAt)}`, en: `tab “${w.tab}” (${w.header}) could not be written since ${hhmm(w.createdAt)} on ${ddmm(w.createdAt)}` })),
  ];
  const unreachableLines = unreachable.map((u): Bi => {
    const who = nameOf(u.personId) ?? u.personId;
    return { vi: `${who} (từ ${ddmm(u.since)})`, en: `${who} (since ${ddmm(u.since)})` };
  });
  // Facts per GV: how many parent messages waited for a person too long yesterday (feature architecture §4.7).
  const unansweredLines = byClass(unanswered).map((u): Bi => {
    const gv = nameOf(u.gvId);
    const who = gv === undefined ? "" : ` (GV ${gv})`;
    return withClass(u.classId, { vi: `${u.count} tin phụ huynh chưa được trả lời kịp${who}`, en: `${u.count} parent message${u.count === 1 ? "" : "s"} not answered in time${who}` });
  });
  const alone = ctx.pack.classes.withoutTeacherGroup();
  const teacherGroupLines: Bi[] = alone.length > 0 ? [same(alone.join(", "))] : [];
  return {
    lines: {
      todayLines: capLines(todayLines),
      planLines: capLines(planLines),
      lateLines: capLines(lateLines),
      skippedLines,
      sheetLines: capLines(sheetLines),
      unreachableLines: capLines(unreachableLines),
      teacherGroupLines,
      unansweredLines: capLines(unansweredLines),
      lateWorkLines: capLines(lateWorkLines(ctx, yesterday, today)),
      gradingLines: vnParts(now).weekday === 1 ? capLines(gradingLines(ctx)) : [],
    },
    skippedKeys: skipped.map((s) => `${s.feature}:${s.key}`),
  };
}

// --- the morning message --------------------------------------------------------------------------------------------------------

/** One message to the control room. Returns what happened, for the log. */
export async function sendDigest(ctx: Ctx): Promise<"sent" | "held" | "draft" | "repeat"> {
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    ctx.log.warn({}, "control room is not pinned; the morning message is held");
    ctx.pack.alert({
      level: "warn", key: NO_CONTROL_ROOM_KEY, titleVi: "Chưa chọn nhóm điều hành",
      detailVi: "Chưa chọn nhóm điều hành nên Linglot giữ lại tin buổi sáng. Hãy chọn nhóm này ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”, rồi bấm “Lưu hai nhóm”.",
      titleEn: "No control group chosen",
      detailEn: "No control group is chosen, so Linglot holds the morning message. Choose it on the dashboard, Settings, “Control group”, then press “Save both groups”.",
    });
    return "held";
  }
  const now = ctx.clock.now();
  const today = dayStart(now);
  const yesterday = addDays(today, -1);
  const drafts = ctx.pack.drafts.summaryForDay(yesterday).byFeature;
  const draftLines = Object.entries(drafts).sort((a, b) => b[1] - a[1]).map(([f, n]) => countLine(featureName(f), n));
  const draftTotal = Object.values(drafts).reduce((s, n) => s + n, 0);
  const recent = ctx.pack.alerts.digestItems(new Date(now.getTime() - DIGEST_LOOKBACK_MS));
  const critical = recent.filter((a) => a.level === "critical" && now.getTime() - a.at.getTime() <= DIGEST_CRITICAL_MS);
  // Critical first, so the 8-line cap never pushes them out.
  const alertRows = [...critical, ...recent.filter((a) => DIGEST_LEVELS.has(a.level))];
  const cut = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const seen = new Set<string>();
  const titles: Bi[] = [];
  for (const a of alertRows) {
    const serious = a.level === "critical";
    const vi = `${serious ? "Nghiêm trọng: " : ""}${cut(a.titleVi, DIGEST_TITLE_CHARS)}`;
    if (seen.has(vi)) continue;
    seen.add(vi);
    titles.push({ vi, en: `${serious ? "Serious: " : ""}${cut(a.titleEn, DIGEST_TITLE_CHARS)}` });
  }
  const alertLines = titles.slice(0, DIGEST_ALERT_LINES);
  const moreAlerts = titles.length - alertLines.length;
  if (moreAlerts > 0) alertLines.push({ vi: `… và ${moreAlerts} cảnh báo khác`, en: `… and ${moreAlerts} more alert${moreAlerts === 1 ? "" : "s"}` });
  const joiners = JSON.parse(getState(ctx, "new_members") ?? "[]") as Joiner[];
  const joinerLines: Bi[] = joiners.slice(0, DIGEST_JOINER_LINES).map((j) => same(cut(j.name, 60)));
  const moreJoiners = joiners.length - joinerLines.length;
  if (moreJoiners > 0) joinerLines.push({ vi: `… và ${moreJoiners} người khác`, en: `… and ${moreJoiners} more` });
  const h = healthLine(ctx);
  const phase1 = await phase1Lines(ctx, now);
  const text = render(ctx, "digest", {
    ...phase1.lines,
    date: dayMonth(now),
    state: h.state,
    zalo: h.zalo,
    sentYesterday: sentBetween(ctx, yesterday, today).total,
    draftTotal,
    noDrafts: draftTotal === 0,
    draftLines,
    unconfirmed: ctx.directory.unconfirmed().length,
    alertLines,
    joiners: joinerLines,
    notebook: ctx.pack.notebook.digestLine() ?? same(""),
  });
  const queued = ctx.send({ threadId: control, threadKind: "group", ...biText(text) }, { idempotencyKey: `control-digest:${vnDay(now)}` });
  if (modeOf(ctx) === "shadow") return "draft";
  // A second run the same day sends nothing new: the alerts it would mark were not in the message that went out.
  if (queued.duplicate || queued.dropped) return "repeat";
  // What the message reported is done with; in shadow it was only a draft, so it stays for the real one.
  ctx.pack.alerts.markDigested(alertRows.map((a) => a.id));
  if (joiners.length > 0) setState(ctx, "new_members", "[]");
  if (phase1.skippedKeys.length > 0) {
    const told = JSON.parse(getState(ctx, SKIPPED_STATE) ?? "[]") as string[];
    setState(ctx, SKIPPED_STATE, JSON.stringify([...told, ...phase1.skippedKeys].slice(-MAX_REPORTED_STEPS)));
  }
  return "sent";
}
