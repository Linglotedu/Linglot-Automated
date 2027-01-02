import { biMessage, biText, canFinishBeforeQuiet, foldVi, same, vnDate, vnParts, type ActionCtx, type Bi, type ActionResult, type ActionView, type FeatureCtx, type GroupRecord, type Mode, type OutboxSettings, type Requester } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { normalClassId } from "../../src/class-id.js";
import type { LinglotServices } from "../../src/services.js";
import type { ControlRoomSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "control-room";
/** A progress row that cannot be read this many times in a row is closed with a warning. */
const MAX_PROGRESS_FAILURES = 10;
export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const settingsOf = (ctx: Ctx): ControlRoomSettings => ctx.settings.get<ControlRoomSettings>();

// --- texts that are not templates (both languages) ----------------------------------------------------------------------

/** Said to anyone without the BQL or admin role. It never repeats what they asked for. */
export const REFUSAL: Bi = {
  vi: "Dạ việc này {{me}} cần anh chị quản lý giao mới làm được ạ. {{You}} nhắn anh chị quản lý giúp {{me}} nhé.",
  en: "I can only do this when the management asks. Please check with someone in the management.",
};
export const WRONG_PLACE: Bi = {
  vi: "Việc này {{me}} chỉ làm khi được bảo trong nhóm điều hành hoặc nhắn riêng ạ.",
  en: "I only do this when asked in the control group or by direct message.",
};
const TRIAL_NOTE: Bi = { vi: "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm", en: "Trial phase: messages go to the test group only" };
export const TRIAL_REFUSAL: Bi = {
  vi: "Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm. Tin này chưa được gửi đi.",
  en: "Trial phase: messages go to the test group only. This message was not sent.",
};
/** Said while sending is stopped ("dừng gửi"), to anything that would send outside the control room. */
export const STOPPED_REFUSAL: Bi = {
  vi: "{{Me}} đang dừng gửi nên chưa gửi tin này. {{You}} có muốn {{me}} gửi trở lại không? Ban quản lý duyệt là {{me}} gửi.",
  en: "Sending is stopped, so this message was not sent. Shall I start sending again? It needs the management's approval.",
};
const BAD_TARGET: Bi = {
  vi: "{{You}} muốn gửi vào nhóm nào ạ: nhóm của lớp nào, hay tất cả nhóm chính?",
  en: "Which groups shall I send it to: which classes, or all the main groups?",
};

/** A template in both languages, without the line break its files end with. */
export const render = (ctx: Ctx, name: string, data: Record<string, unknown>): Bi => {
  const b = ctx.templates.both(name, data);
  return { vi: b.vi.trim(), en: b.en.trim() };
};

// --- small helpers --------------------------------------------------------------------------------------------------

/** Midnight in Vietnam, `plus` days from the day of `d`. */
const dayStart = (d: Date, plus = 0): Date => {
  const p = vnParts(d);
  return vnDate(p.y, p.m, p.d + plus);
};
const pad2 = (n: number): string => String(n).padStart(2, "0");
const dayMonth = (d: Date): string => `${pad2(vnParts(d).d)}/${pad2(vnParts(d).m)}`;
const hhmm = (d: Date): string => `${pad2(vnParts(d).hh)}:${pad2(vnParts(d).mm)}`;
/** "14:05 21/12" in Vietnam time. */
const timeDay = (d: Date): string => `${hhmm(d)} ${dayMonth(d)}`;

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
};
const featureName = (id: string): Bi => FEATURE_NAMES[id] ?? same(id);
/** "sổ nhóm Zalo: 30 tin" / "group registry: 30 messages". */
const countLine = (name: Bi, n: number): Bi => ({ vi: `${name.vi}: ${n} tin`, en: `${name.en}: ${n} message${n === 1 ? "" : "s"}` });
const featureLines = (counts: Iterable<[string, number]>): Bi[] => [...counts].sort((a, b) => b[1] - a[1]).map(([f, n]) => countLine(featureName(f), n));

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

/** The status line while sending is stopped, or empty. */
function stoppedLine(ctx: Ctx): Bi {
  const s = ctx.pack.sendingStopped();
  if (!s) return same("");
  const at = timeDay(s.at);
  return {
    vi: `Đang dừng gửi (từ ${at}): {{me}} chỉ gửi vào nhóm điều hành. Muốn gửi lại thì {{you}} bảo {{me}}.`,
    en: `Sending is stopped (since ${at}): I write only to the control group. Tell me when to send again.`,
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
    ...healthLine(ctx), trial, stopped: stoppedLine(ctx), waiting: waitingLines(ctx), sentToday: sentBetween(ctx, dayStart(now), dayStart(now, 1)).total,
  });
};

/** A broadcast held for the morning that "dừng gửi" dropped. */
type DroppedHeld = { groups: number; releaseAt: Date };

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
  vi: "Phòng điều khiển đang ở chế độ thử nên việc gửi lại không xin duyệt được ở đây. Để gửi lại: mở Bảng điều khiển, mục Tính năng, chuyển “Phòng điều khiển” sang “Tự động”, rồi bảo {{me}} gửi lại.",
  en: "The control room is in trial mode, so sending again cannot be approved from here. To send again: open the dashboard, Features, switch “Control room” to “Auto”, then tell me to send again.",
};

/** "Dừng gửi": what was stopped, in both languages. */
export function stopSendingText(results: { sent: number; total: number }[], held: DroppedHeld[] = [], trial = false): Bi {
  const lines = results.map((r) => ({ vi: `- Đợt gửi hàng loạt đã dừng: ${r.sent}/${r.total} nhóm đã nhận tin.`, en: `- Broadcast stopped: ${r.sent}/${r.total} group(s) had received it.` }));
  for (const h of held) {
    const at = timeDay(h.releaseAt);
    lines.push({ vi: `- Đã bỏ tin gửi hàng loạt đang giữ tới ${at} (${h.groups} nhóm): tin này sẽ không được gửi nữa.`, en: `- Dropped the broadcast held until ${at} (${h.groups} group(s)): it will not be sent.` });
  }
  const resume: Bi = trial
    ? { vi: "Muốn gửi lại: chuyển “Phòng điều khiển” sang “Tự động” (Bảng điều khiển, mục Tính năng) rồi bảo {{me}} gửi lại (cần ban quản lý duyệt).", en: "To send again: switch “Control room” to “Auto” (dashboard, Features), then tell me to send again (the management must approve)." }
    : { vi: "Khi nào gửi lại được thì {{you}} bảo {{me}} (cần ban quản lý duyệt).", en: "Tell me when I may send again (the management must approve)." };
  return {
    vi: ["Đã dừng gửi: {{me}} không gửi tin nào nữa, trừ vào nhóm điều hành.", ...lines.map((l) => l.vi), resume.vi].join("\n"),
    en: ["Sending stopped: I send nothing more, except to the control group.", ...lines.map((l) => l.en), resume.en].join("\n"),
  };
}

// --- what was sent -----------------------------------------------------------------------------------------------------

type SentRow = { thread_id: string; feature: string; n: number };

/** Messages that went out between two instants (the outbox's own record; no text is read). */
function sentBetween(ctx: Ctx, from: Date, to: Date): { total: number; rows: SentRow[] } {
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
  const { total, rows } = sentBetween(ctx, dayStart(now), dayStart(now, 1));
  const day = dayMonth(now);
  if (classId !== undefined) {
    const perGroup = new Map<string, number>();
    for (const r of rows) if (ctx.directory.group(r.thread_id)?.classId === classId) perGroup.set(r.thread_id, (perGroup.get(r.thread_id) ?? 0) + r.n);
    const classTotal = [...perGroup.values()].reduce((s, n) => s + n, 0);
    const lines = [...perGroup].map(([id, n]) => countLine(groupName(ctx, id), n));
    return render(ctx, "sent-today", {
      head: classTotal === 0
        ? { vi: `Hôm nay (${day}) chưa có tin nào gửi tới các nhóm lớp ${classId}.`, en: `Today (${day}) no message has gone to the groups of class ${classId}.` }
        : { vi: `Hôm nay (${day}) các nhóm lớp ${classId} nhận ${classTotal} tin:`, en: `Today (${day}) the groups of class ${classId} received ${classTotal} message${classTotal === 1 ? "" : "s"}:` },
      lines,
    });
  }
  const perFeature = new Map<string, number>();
  for (const r of rows) perFeature.set(r.feature, (perFeature.get(r.feature) ?? 0) + r.n);
  const lines = featureLines(perFeature);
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

/** "lop b1.7", "nhom chinh lop b1.7", "b1.7 nhom chinh", "nhom b1 7" → "B1.7". */
const classOfToken = (token: string): string => normalClassId(token.replace(/^(?:nhom chinh|nhom|main group|group)\s+(?:cua\s+|of\s+)?|\s+(?:nhom chinh|main group)$/gu, ""));

/** A group's name for a message, or "unknown group". */
const groupName = (ctx: { directory: { group(id: string): { name: string } | null } }, id: string): Bi => {
  const name = ctx.directory.group(id)?.name;
  return name === undefined ? { vi: "nhóm không rõ", en: "unknown group" } : same(name);
};

/**
 * Turns "B1.7, lớp B2.2", "tất cả nhóm chính" / "all main groups" or "nhóm thử nghiệm" / "test group" into group ids and
 * names.
 */
export function resolveTargets(ctx: Ctx, typed: string): Resolved {
  const tokens = foldVi(typed).split(/\s*(?:,|;|\bva\b|\band\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  if (tokens.length === 0) return { ok: false, reason: BAD_TARGET };
  const found = new Map<string, string>();
  const missing: Bi[] = [];
  const add = (g: GroupRecord): void => void found.set(g.zaloId, g.name);
  for (const token of tokens) {
    if (/^(?:tat ca (?:cac )?(?:nhom chinh|nhom|lop)|cac (?:nhom chinh|lop)|all (?:the )?(?:main groups|classes))$/u.test(token)) {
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
    } else if (ctx.pack.classes.possible(ctx.pack.classes.named(classOfToken(token)))) {
      const classId = ctx.pack.classes.named(classOfToken(token));
      // A class of one learner has only the learner's own group.
      const kind = ctx.pack.classes.isGroup(classId) ? "main" : "one_to_one";
      const mains = ctx.directory.groupsOfClass(classId).filter((g) => g.kind === kind);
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
        vi: `{{Me}} chưa thấy ${missing.map((m) => m.vi).join(", ")} nên chưa gửi được ạ. Tài khoản Linglot đã ở trong nhóm đó chưa ạ?`,
        en: `I do not see ${missing.map((m) => m.en).join(", ")}, so I could not send it. Is the Linglot account in that group?`,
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

type BroadcastJob = { threadIds: string[]; text: string; nonce: string; by: string; approver: string; where: ReplyTo[] };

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

/** Deletes a held broadcast and tells those who wait for it why it will not go out. */
function dropHeld(ctx: Ctx, nonce: string, where: ReplyTo[], reason: Bi, key: "drop" | "restored"): void {
  ctx.db.prepare("DELETE FROM f_control_room_held WHERE nonce = ?").run(nonce);
  for (const w of where) ctx.send({ ...w, ...biText(render(ctx, "broadcast-held-refused", { reason })) }, { idempotencyKey: `control-held-${key}:${nonce}:${w.threadId}` });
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
  for (const r of rows) dropHeld(ctx, r.nonce, (JSON.parse(r.payload) as BroadcastJob).where ?? [], reason, "restored");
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
    const drop = (reason: Bi): void => dropHeld(ctx, r.nonce, j.where, reason, "drop");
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

/** What went into groups today, answers of the talk aside, main groups first, newest first, without what was taken back: asked to stop what no longer waits, he says this. */
export function wentOutToday(ctx: Ctx, here: string): string[] {
  const { y, m, d } = vnParts(ctx.clock.now());
  const rows = ctx.db
    .prepare(
      `SELECT thread_id, sent_at, message_json FROM outbox WHERE state = 'sent' AND reason IS NULL AND purpose = 'message' AND thread_kind = 'group'
         AND feature NOT IN ('core-pipeline', 'core-ask', 'core-admin') AND thread_id <> ? AND sent_at >= ? ORDER BY sent_at DESC, seq DESC`,
    )
    .all(here, vnDate(y, m, d).toISOString()) as { thread_id: string; sent_at: string; message_json: string }[];
  // The notes to families that follow a table must not push the table itself out.
  const main = (r: { thread_id: string }): number => (ctx.directory.group(r.thread_id)?.kind === "main" ? 0 : 1);
  return rows.sort((a, b) => main(a) - main(b)).slice(0, 8).map((r) => {
    const p = vnParts(new Date(r.sent_at));
    const text = (JSON.parse(r.message_json) as { text?: string }).text ?? "";
    return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}, nhóm "${ctx.directory.group(r.thread_id)?.name ?? ""}": ${text.replace(/\s+/gu, " ").slice(0, 120)}`;
  });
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
      const giveUp = row.failures + 1 >= MAX_PROGRESS_FAILURES;
      ctx.db.prepare(`UPDATE f_control_room_broadcasts SET failures = failures + 1${giveUp ? ", done_sent = 1" : ""} WHERE broadcast_id = ?`).run(row.broadcast_id);
      if (giveUp) {
        ctx.log.warn({ broadcastId: row.broadcast_id }, "broadcast progress closed after repeated failures");
        ctx.pack.alert({
          level: "warn", key: `control-room-progress:${row.broadcast_id}`, titleVi: "Không theo dõi được một đợt gửi tin",
          detailVi: "Linglot không đọc được tiến độ của một đợt gửi tin sau nhiều lần thử nên thôi báo tiến độ cho đợt đó. Tin vẫn gửi như bình thường; xem Bảng điều khiển, mục Bảo trì, nếu cần.",
          titleEn: "A broadcast could not be followed",
          detailEn: "Linglot could not read the progress of a broadcast after several tries, so it stopped reporting on it. The messages still go out as usual; see the dashboard, Maintenance, if needed.",
        });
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
