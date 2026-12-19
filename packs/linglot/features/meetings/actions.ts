import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, foldVi, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi } from "@linglot/core";
import {
  ATTENDANCE_ACTION,
  CALL_ACTION,
  CANCEL_ACTION,
  COMMAND_ACTION,
  REQUEST_ACTION,
  dayName,
  ddmmOfDate,
  EXAMPLES,
  FEATURE_ID,
  findPerson,
  isLive,
  meetingOf,
  modeOf,
  needCtx,
  NO_MEETING,
  nextMeetingDate,
  noticeOf,
  parseAttendance,
  REFUSAL,
  REMIND_ACTION,
  RULE_ABSENT,
  RULE_LATE,
  RULE_NO_EXCUSE,
  settingsOf,
  staffGroup,
  staffNames,
  startOf,
  submit,
  tell,
  typeThis,
  weekdayFromWords,
  windowOf,
  byOf,
  type Ctx,
  type Meeting,
} from "./engine.js";
import type { MeetingsSettings } from "./settings.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;
const BQL_APPROVES = { role: "bql" } as const;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

const settingsOfView = (view: ActionView): MeetingsSettings => view.settings.effective<MeetingsSettings>(FEATURE_ID);

// --- the typed commands: one step that finds the date and the people, then the approved action -------------------------------

type CommandArgs = { op: "call" | "cancel" | "attendance"; day?: string | undefined; text?: string | undefined; nonce: string };

const mayAsk = (ctx: Ctx, actx: ActionCtx): boolean => actx.requester.kind === "person" && (ctx.directory.hasRole(actx.requester.zaloId, "bql") || ctx.directory.hasRole(actx.requester.zaloId, "admin"));

/** The meeting to cancel: the first called meeting that has not started. */
function upcoming(ctx: Ctx, now: Date): Meeting | undefined {
  const mode = modeOf(ctx);
  const rows = ctx.db.prepare("SELECT id FROM f_meetings_meetings ORDER BY id").all() as { id: string }[];
  for (const r of rows) {
    const m = meetingOf(ctx, r.id);
    if (m && isLive(m, mode) && startOf(settingsOf(ctx), m.id).getTime() > now.getTime()) return m;
  }
  return undefined;
}

function callCommand(ctx: Ctx, actx: ActionCtx, a: CommandArgs): Promise<ActionResult> {
  const set = settingsOf(ctx);
  const asked = weekdayFromWords(a.day === undefined ? undefined : foldVi(a.day).replace(/\s+/gu, " "));
  if (a.day !== undefined && a.day.trim() !== "" && asked === undefined) return Promise.resolve(biMessage(typeThis(EXAMPLES.call, { vi: "{{Me}} chưa hiểu họp vào thứ mấy.", en: "I did not understand which day the meeting is on." })));
  if (asked !== undefined && asked !== set.weekday) {
    const d = dayName(set.weekday);
    return Promise.resolve(
      biMessage({
        vi: `Họp chuyên môn theo quy chế vào ${d.vi} (Điều 5), nên {{me}} chỉ triệu tập họp ${d.vi}. Muốn đổi ngày họp thì đổi cài đặt meetings.weekday ở Bảng điều khiển, mục Cài đặt.`,
        en: `The staff meeting is on ${d.en} by the rules (Article 5), so I only call a ${d.en} meeting. To change the day, change the setting meetings.weekday in the control panel, section Settings.`,
      }),
    );
  }
  const group = staffGroup(ctx);
  if (!group.ok) return Promise.resolve(biMessage(group.reason));
  const date = nextMeetingDate(set, ctx.clock.now());
  const existing = meetingOf(ctx, date);
  if (isLive(existing, modeOf(ctx))) {
    return Promise.resolve(
      biMessage({
        vi: `Buổi họp ngày ${ddmmOfDate(date)} đã được triệu tập rồi; {{me}} không đăng thông báo lần nữa.`,
        en: `The meeting on ${ddmmOfDate(date)} is already called; I am not posting the notice again.`,
      }),
    );
  }
  return submit(ctx, actx, CALL_ACTION, { date, nonce: a.nonce });
}

function cancelCommand(ctx: Ctx, actx: ActionCtx, a: CommandArgs): Promise<ActionResult> {
  const m = upcoming(ctx, ctx.clock.now());
  if (!m) return Promise.resolve(biMessage(NO_MEETING));
  return submit(ctx, actx, CANCEL_ACTION, { date: m.id, nonce: a.nonce });
}

async function attendanceCommand(ctx: Ctx, actx: ActionCtx, a: CommandArgs): Promise<ActionResult> {
  const mode = modeOf(ctx);
  const set = settingsOf(ctx);
  const now = ctx.clock.now();
  const rows = (ctx.db.prepare("SELECT id FROM f_meetings_meetings ORDER BY id DESC").all() as { id: string }[]).map((r) => meetingOf(ctx, r.id) as Meeting);
  const started = rows.find((m) => (isLive(m, mode) || m.state === "held") && startOf(set, m.id).getTime() <= now.getTime());
  if (!started) {
    const next = upcoming(ctx, now);
    if (next) {
      return biMessage({
        vi: `Buổi họp ngày ${ddmmOfDate(next.id)} chưa bắt đầu (${set.at}), nên chưa ghi ai vắng hay muộn được.`,
        en: `The meeting on ${ddmmOfDate(next.id)} has not started yet (${set.at}), so nobody can be recorded as absent or late.`,
      });
    }
    return biMessage(NO_MEETING);
  }
  if (started.state === "held") {
    return biMessage({
      vi: `Điểm danh buổi họp ngày ${ddmmOfDate(started.id)} đã được ghi rồi; {{me}} không ghi thêm. Cần sửa thì nhờ Tri.`,
      en: `The attendance of the meeting on ${ddmmOfDate(started.id)} is already recorded; I am not adding to it. Ask Tri if it needs a correction.`,
    });
  }
  const parsed = parseAttendance(a.text ?? "");
  if (!parsed) return biMessage(typeThis(EXAMPLES.attendance, { vi: "{{Me}} chưa đọc được ai vắng, ai muộn.", en: "I could not read who was absent or late." }));
  const group = staffGroup(ctx);
  if (!group.ok) return biMessage(group.reason);
  const names = await staffNames(ctx, group.groupId);
  const found = new Map<string, string>();
  const read = (typed: string[]): string[] | Bi => {
    const ids: string[] = [];
    for (const t of typed) {
      const who = findPerson(names, t);
      if (!who.ok) return who.reply;
      found.set(who.id, who.name);
      if (!ids.includes(who.id)) ids.push(who.id);
    }
    return ids;
  };
  const absent = read(parsed.absent);
  if (!Array.isArray(absent)) return biMessage(absent);
  const late = read(parsed.late);
  if (!Array.isArray(late)) return biMessage(late);
  const both = absent.find((id) => late.includes(id));
  if (both !== undefined) {
    const n = found.get(both) ?? both;
    return biMessage({ vi: `${n} vừa vắng vừa muộn; mỗi người chỉ ghi một trong hai. Bạn gõ lại nhé.`, en: `${n} is listed as both absent and late; each person is one or the other. Please type it again.` });
  }
  const excused = (ctx.db.prepare("SELECT person_id FROM f_meetings_excuses WHERE meeting_id = ?").all(started.id) as { person_id: string }[]).map((r) => r.person_id).filter((id) => absent.includes(id));
  return submit(ctx, actx, ATTENDANCE_ACTION, { date: started.id, absent, late, names: Object.fromEntries(found), excused, nonce: a.nonce });
}

/**
 * Step one of every typed meeting command: checks who asks, finds the date and the people, and runs the real action, which asks
 * BQL for approval where it changes something. Anyone may reach it, so that a person without the right gets a polite answer
 * instead of silence; the real actions check the permission again.
 */
export const commandAction = defineAction({
  id: COMMAND_ACTION,
  feature: FEATURE_ID,
  description: {
    vi: "Họp chuyên môn: triệu tập họp (op call, day như \"thứ 3\"), hủy họp (op cancel), ghi ai vắng, ai muộn sau họp (op attendance, text: phần \"vắng …; muộn …\" nguyên văn). Ban quản lý duyệt trước khi đăng hay ghi.",
    en: "The staff meeting: call it (op call, day such as \"thứ 3\"), cancel it (op cancel), record who was absent or late afterwards (op attendance, text: the \"absent …; late …\" part, word for word). The management approves before anything is posted or recorded.",
  },
  examples: [
    { vi: "Vinh ơi triệu tập họp chuyên môn thứ 3 tuần này nhé", en: "call the staff meeting on Tuesday" },
    { vi: "thôi hủy buổi họp đi em", en: "cancel the meeting" },
    { vi: "hôm nay họp vắng Lan, Minh; muộn Hạnh", en: "meeting: absent Lan, Minh; late Hanh" },
  ],
  verbatim: ["text"],
  grounded: ["day"],
  reach: "multi",
  args: z.object({ op: z.enum(["call", "cancel", "attendance"]), day: z.string().max(40).optional(), text: z.string().max(1000).optional(), nonce }),
  permission: ["everyone"],
  addressedOnly: true,
  hiddenFromHelp: true,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!mayAsk(ctx, actx)) return biMessage(REFUSAL);
    switch (a.op) {
      case "call":
        return callCommand(ctx, actx, a);
      case "cancel":
        return cancelCommand(ctx, actx, a);
      case "attendance":
        return attendanceCommand(ctx, actx, a);
    }
  },
});

/**
 * The same step for a request written in free words and for the guide: offered only to the management, so nobody else is
 * shown or offered it. The typed command keeps `meeting.command`, which answers everyone else politely.
 */
export const requestAction = defineAction({ ...commandAction, id: REQUEST_ACTION, permission: [...PERMISSION], hiddenFromHelp: false });

// --- meeting.call -------------------------------------------------------------------------------------------------------------

const callArgs = z.object({ date: DATE.optional(), nonce });

const callPreview = (view: ActionView, date: string | undefined): Bi => {
  const set = settingsOfView(view);
  const d = date ?? nextMeetingDate(set, view.now());
  const notice = noticeOf(view.templates, set, d);
  return {
    vi: `{{Me}} sắp đăng thông báo họp này vào nhóm giáo viên:\n${notice.vi}\nTrả lời "ok" để đăng.`,
    en: `{{Me}} am about to post this meeting notice in the staff group:\n${notice.en}\nReply "ok" to post it.`,
  };
};

/**
 * `meeting.call`: the notice of the meeting goes to the staff group once BQL has approved its preview (in every mode but shadow,
 * where it is a draft). A meeting already called for that date is left as it is.
 */
export const callAction = defineAction({
  id: CALL_ACTION,
  feature: FEATURE_ID,
  args: callArgs,
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: BQL_APPROVES,
  describeVi: (a, view) => callPreview(view, a.date).vi,
  describeEn: (a, view) => callPreview(view, a.date).en,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const set = settingsOf(ctx);
    const group = staffGroup(ctx);
    if (!group.ok) return Promise.resolve(biMessage(group.reason));
    const date = a.date ?? nextMeetingDate(set, ctx.clock.now());
    const mode = modeOf(ctx);
    const existing = meetingOf(ctx, date);
    if (isLive(existing, mode)) {
      return Promise.resolve(biMessage({ vi: `Buổi họp ngày ${ddmmOfDate(date)} đã được triệu tập rồi; {{me}} không đăng lại.`, en: `The meeting on ${ddmmOfDate(date)} is already called; I am not posting it again.` }));
    }
    const state = actx.mode === "shadow" ? "draft" : "called";
    const now = ctx.clock.now().toISOString();
    const by = byOf(actx.requester);
    ctx.db
      .prepare("INSERT INTO f_meetings_meetings (id, called_by, notice_at, state) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET called_by = excluded.called_by, notice_at = excluded.notice_at, state = excluded.state")
      .run(date, by, now, state);
    const notice = noticeOf(ctx.templates, set, date);
    actx.send({ threadId: group.groupId, threadKind: "group", ...biText(notice) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:notice:${date}:${a.nonce}` });
    const said: Bi =
      actx.mode === "shadow"
        ? {
            vi: `(Chế độ thử) Bản nháp thông báo họp ngày ${ddmmOfDate(date)} lúc ${set.at} đã được lưu, chưa gửi vào nhóm giáo viên.`,
            en: `(Trial mode) A draft of the notice of the meeting on ${ddmmOfDate(date)} at ${set.at} was saved; nothing was sent to the staff group.`,
          }
        : {
            vi: `Đã đăng thông báo họp ngày ${ddmmOfDate(date)} lúc ${set.at} vào nhóm giáo viên. Linglot sẽ nhắc lúc ${set.reminders[0]} và ${set.reminders[1]}.`,
            en: `The notice of the meeting on ${ddmmOfDate(date)} at ${set.at} was posted in the staff group. Linglot will remind at ${set.reminders[0]} and ${set.reminders[1]}.`,
          };
    return Promise.resolve(tell(ctx, actx, said));
  },
});

// --- meeting.cancel -----------------------------------------------------------------------------------------------------------

const cancelArgs = z.object({ date: DATE.optional(), nonce });

const cancelPreview = (a: { date?: string | undefined }): Bi => ({
  vi: `Linglot sắp hủy họp${a.date ? ` ngày ${ddmmOfDate(a.date)}` : ""}: không nhắc và không lập danh sách xin phép nữa. Trả lời "ok" để hủy.`,
  en: `Linglot is about to cancel the meeting${a.date ? ` on ${ddmmOfDate(a.date)}` : ""}: no more reminders and no excuses list. Reply "ok" to cancel.`,
});

/** `meeting.cancel`: stops the reminders and the excuses list. The staff group is not told (the notice stays there). */
export const cancelAction = defineAction({
  id: CANCEL_ACTION,
  feature: FEATURE_ID,
  args: cancelArgs,
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => cancelPreview(a).vi,
  describeEn: (a) => cancelPreview(a).en,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const m = a.date !== undefined ? meetingOf(ctx, a.date) : undefined;
    if (!m || (m.state !== "called" && m.state !== "draft")) return Promise.resolve(biMessage(NO_MEETING));
    // In shadow only a meeting called in shadow is touched; a real one is shown as it would be.
    const real = actx.mode === "shadow" && m.state === "called";
    const said: Bi = {
      vi: `Đã hủy họp ngày ${ddmmOfDate(m.id)}; Linglot không nhắc nữa. Nhóm giáo viên chưa báo hủy (thông báo cũ vẫn ở đó), bạn nhắn vào nhóm nếu cần.`,
      en: `The meeting on ${ddmmOfDate(m.id)} is cancelled; Linglot will not remind. The staff group was not told (the old notice is still there); tell them yourself if needed.`,
    };
    if (real) return Promise.resolve(biMessage({ vi: `(Chế độ thử) Chưa hủy gì: ${said.vi}`, en: `(Trial mode) Nothing was cancelled: ${said.en}` }));
    ctx.db.prepare("UPDATE f_meetings_meetings SET state = 'cancelled' WHERE id = ?").run(m.id);
    return Promise.resolve(tell(ctx, actx, said));
  },
});

// --- meeting.attendance -------------------------------------------------------------------------------------------------------

const attendanceArgs = z.object({
  date: DATE,
  absent: z.array(z.string().min(1)).max(60),
  late: z.array(z.string().min(1)).max(60),
  names: z.record(z.string(), z.string()).default({}),
  excused: z.array(z.string()).default([]),
  nonce,
});
type AttendanceArgs = z.infer<typeof attendanceArgs>;

const nameOf = (a: AttendanceArgs, id: string): string => a.names[id] ?? id;

/** The rule a person's entry is recorded under: an absence with an excuse is "Vắng họp"; without one, the Tuesday-meeting row. */
const ruleOf = (a: AttendanceArgs, id: string, status: "absent" | "late"): string => (status === "late" ? RULE_LATE : a.excused.includes(id) ? RULE_ABSENT : RULE_NO_EXCUSE);

function attendanceText(templates: { both(name: string, data: Record<string, unknown>): Bi }, a: AttendanceArgs, how: "ask" | "trial" | "applied"): Bi {
  const lines: Bi[] = [
    ...a.absent.map((id): Bi => ({
      vi: `${nameOf(a, id)}: vắng${a.excused.includes(id) ? " (có xin phép)" : " (không xin phép)"} → “${ruleOf(a, id, "absent")}”`,
      en: `${nameOf(a, id)}: absent${a.excused.includes(id) ? " (asked for permission)" : " (did not ask for permission)"} → “${ruleOf(a, id, "absent")}”`,
    })),
    ...a.late.map((id): Bi => ({ vi: `${nameOf(a, id)}: đến muộn → “${RULE_LATE}”`, en: `${nameOf(a, id)}: late → “${RULE_LATE}”` })),
  ];
  const b = templates.both("meeting-attendance", { date: ddmmOfDate(a.date), lines, none: lines.length === 0, ask: how === "ask", trial: how === "trial", applied: how === "applied" });
  return { vi: b.vi.trim(), en: b.en.trim() };
}

/**
 * `meeting.attendance`: who was absent or late, shown to BQL and recorded only after "ok" (in shadow only the preview). It records
 * a fact for BQL per person under the rule of Điều 22 and never an amount.
 */
export const attendanceAction = defineAction({
  id: ATTENDANCE_ACTION,
  feature: FEATURE_ID,
  args: attendanceArgs,
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: BQL_APPROVES,
  describeVi: (a, view) => attendanceText(view.templates, a, "ask").vi,
  describeEn: (a, view) => attendanceText(view.templates, a, "ask").en,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(attendanceText(ctx.templates, a, "trial")));
    const m = meetingOf(ctx, a.date);
    if (!m || m.state === "cancelled" || m.state === "draft") return Promise.resolve(biMessage(NO_MEETING));
    if (m.state === "held") {
      return Promise.resolve(biMessage({ vi: `Điểm danh buổi họp ngày ${ddmmOfDate(a.date)} đã được ghi rồi.`, en: `The attendance of the meeting on ${ddmmOfDate(a.date)} is already recorded.` }));
    }
    const put = ctx.db.prepare("INSERT INTO f_meetings_attendance (meeting_id, person_id, status) VALUES (?, ?, ?) ON CONFLICT DO NOTHING");
    const day = ddmmOfDate(a.date);
    const record = (id: string, status: "absent" | "late"): void => {
      put.run(a.date, id, status);
      const excuse = ctx.db.prepare("SELECT text FROM f_meetings_excuses WHERE meeting_id = ? AND person_id = ?").get(a.date, id) as { text: string } | undefined;
      const what = status === "late" ? `Đến họp muộn ngày ${day}` : `Vắng họp chuyên môn ngày ${day}`;
      ctx.pack.lapses.observe({
        personId: id,
        rule: ruleOf(a, id, status),
        subjectKey: a.date,
        evidence: `${what}, BQL ghi nhận${excuse ? `; có xin phép: ${excuse.text}` : "; không có lời xin phép"}`,
        coveredByBot: false,
        shadow: false,
      });
    };
    for (const id of a.absent) record(id, "absent");
    for (const id of a.late) record(id, "late");
    ctx.db.prepare("UPDATE f_meetings_meetings SET state = 'held' WHERE id = ?").run(a.date);
    return Promise.resolve(tell(ctx, actx, attendanceText(ctx.templates, a, "applied")));
  },
});

// --- meeting.remind -----------------------------------------------------------------------------------------------------------

const remindArgs = z.object({ date: DATE, n: z.union([z.literal(1), z.literal(2)]) });
type RemindArgs = z.infer<typeof remindArgs>;

const TOO_LATE: Bi = {
  vi: "Buổi họp đã bắt đầu nên Linglot không nhắc nữa (nhắc muộn không còn ích gì).",
  en: "The meeting has already started, so Linglot is not reminding any more (a late reminder helps nobody).",
};
const NOT_NEEDED: Bi = { vi: "Buổi họp không còn được triệu tập nên {{me}} không nhắc.", en: "The meeting is no longer called, so I am not reminding." };

const reminderText = (templates: { both(name: string, data: Record<string, unknown>): Bi }, set: MeetingsSettings, a: RemindArgs): Bi => {
  const win = windowOf(set, a.date, set.reminders[a.n - 1] as string);
  const minutes = Math.max(1, Math.round((startOf(set, a.date).getTime() - win.dueAt.getTime()) / 60_000));
  return templates.both("meeting-reminder", { date: ddmmOfDate(a.date), time: set.at, minutes });
};

/**
 * `meeting.remind`: the reminder before the meeting, started only by the tick (permission `scheduler`). In shadow it is a draft; in
 * confirm BQL is asked first; in auto it goes out. Nothing is posted once the meeting has started or after it was cancelled.
 */
export const remindAction = defineAction({
  id: REMIND_ACTION,
  feature: FEATURE_ID,
  args: remindArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.date}:${a.n}`,
  describeVi: (a, view) => `{{Me}} sắp đăng nhắc họp vào nhóm giáo viên: ${reminderText(view.templates, settingsOfView(view), a).vi} Trả lời "ok" để đăng.`,
  describeEn: (a, view) => `{{Me}} am about to post a meeting reminder in the staff group: ${reminderText(view.templates, settingsOfView(view), a).en} Reply "ok" to post it.`,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const set = settingsOf(ctx);
    if (!isLive(meetingOf(ctx, a.date), modeOf(ctx))) return Promise.resolve(biMessage(NOT_NEEDED));
    if (ctx.clock.now().getTime() >= startOf(set, a.date).getTime()) return Promise.resolve(biMessage(TOO_LATE));
    const group = staffGroup(ctx);
    if (!group.ok) return Promise.resolve(biMessage(group.reason));
    actx.send({ threadId: group.groupId, threadKind: "group", ...biText(reminderText(ctx.templates, set, a)) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:remind-${a.n}:${a.date}`, deadline: startOf(set, a.date) });
    return Promise.resolve(biMessage({ vi: "Đã đăng nhắc họp vào nhóm giáo viên.", en: "The meeting reminder was posted in the staff group." }));
  },
});

export const meetingsActions: AnyActionDef[] = [commandAction, requestAction, callAction, cancelAction, attendanceAction, remindAction];
