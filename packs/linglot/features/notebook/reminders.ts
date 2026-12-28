import { z } from "zod";
import { biMessage, biText, defineAction, foldVi, vnDate, vnParts, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { decides, notDone, staffTool } from "../../src/coping.js";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { CLOCK, readClock, readDate } from "../../src/domain/when.js";
import { bareName, namesSpeaker, staffMeant } from "../../src/staff-person.js";
import { contentWords } from "../../src/words.js";
import { ctxOf, DAY, dayMonth, FEATURE_ID, MIN, nonce, render, STAFF, type Ctx } from "./model.js";

/**
 * "Mai 8h sáng nhắc cô gọi phụ huynh bạn Minh": what a colleague asks to be reminded of, kept in the notebook's own table and
 * said once at that time where it was asked. The rows survive a restart; one whose time passed while the machine was off is
 * said late, with its time.
 */

const REPEATS = ["daily", "weekdays", "weekly", "monthly"] as const;
type Repeat = (typeof REPEATS)[number];
const REPEAT_TEXT: Record<Repeat, Bi> = { daily: { vi: "hằng ngày", en: "every day" }, weekdays: { vi: "thứ 2 đến thứ 6", en: "Monday to Friday" }, weekly: { vi: "hằng tuần", en: "every week" }, monthly: { vi: "hằng tháng", en: "every month" } };
/** With a day and no time, first thing in the morning. */
const MORNING = "08:00";
const DAYS_VI = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "chủ nhật"];
const pad = (n: number): string => String(n).padStart(2, "0");

type Row = { id: number; thread_id: string; thread_kind: "user" | "group"; person_id: string; by_id: string; text: string; next_at: string; repeat: string };

const at = (date: string, hm: string): Date => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return vnDate(y, m, d, Number(hm.slice(0, 2)), Number(hm.slice(3)));
};
const PART = /(?<!\p{L})(sáng|trưa|chiều|tối)(?!\p{L})/iu;

/**
 * When a colleague means: "mai 8h sáng", "20h", "thứ 3 tuần sau", "30 phút nữa", "2 tiếng nữa", "2026-12-22 08:00". A time alone is
 * the next such time, a day alone its morning. Undefined when it says neither; `past` when it is over.
 */
export function readMoment(text: string, now: Date): Date | "past" | undefined {
  const t = text.normalize("NFC");
  const soon = /(\d{1,3}|nửa|một|hai|ba)\s*(phút|tiếng|giờ|minutes?|min|hours?)\s+(?:nữa|from now)/iu.exec(t) ?? /\bin\s+(\d{1,3})\s*(minutes?|min|hours?)\b/iu.exec(t);
  if (soon) {
    const n = Number(soon[1]) || ({ nửa: 0.5, một: 1, hai: 2, ba: 3 }[(soon[1] as string).toLowerCase()] ?? 0);
    return new Date(now.getTime() + n * (/^(?:phút|min)/iu.test(soon[2] as string) ? MIN : 60 * MIN));
  }
  const m = CLOCK.exec(t);
  const part = PART.exec(t)?.[1]?.toLowerCase();
  let hm = m ? readClock(m[0]) : undefined;
  // "chiều mai 3h": the part of the day stands apart from the time.
  if (hm !== undefined && hm < "12:00" && (part === "chiều" || part === "tối")) hm = `${pad(Number(hm.slice(0, 2)) + 12)}${hm.slice(2)}`;
  const today = vnDay(now);
  const date = readDate(m ? t.replace(m[0], " ") : t, today);
  if (hm === undefined && date === undefined) return undefined;
  if (date !== undefined) {
    const day = part === "tối" ? "20:00" : part === "chiều" ? "14:00" : part === "trưa" ? "12:00" : MORNING;
    const when = at(date, hm ?? day);
    if (when.getTime() > now.getTime()) return when;
    // "hôm nay 3h", said at noon: the afternoon's.
    const later = new Date(when.getTime() + DAY / 2);
    return hm !== undefined && hm < "12:00" && part === undefined && later.getTime() > now.getTime() && vnDay(later) === date ? later : "past";
  }
  const same = at(today, hm as string);
  const evening = new Date(same.getTime() + DAY / 2);
  if (same.getTime() > now.getTime()) return same;
  return part === undefined && (hm as string) < "12:00" && evening.getTime() > now.getTime() ? evening : at(addDays(today, 1), hm as string);
}

const whenText = (d: Date): Bi => {
  const p = vnParts(d);
  const hm = `${pad(p.hh)}:${pad(p.mm)}`;
  return { vi: `${hm} ${DAYS_VI[p.weekday] ?? ""} ${dayMonth(d)}`, en: `${hm} on ${dayMonth(d)}` };
};

/** What there is to do, without "nhắc cô Lan" before it: he says that himself. A colleague who is to be reminded is not taken for the one he reminds. */
function taskOf(text: string, whom = ""): string {
  const t = text.normalize("NFC").trim();
  const begins = /^(?:nhớ\s+)?nhắc\s+/iu.exec(t)?.[0];
  if (begins === undefined) return t;
  const rest = t.slice(begins.length);
  const title = /^(?:(?:cô|thầy|chị|anh|em|bạn)\s+)?/iu.exec(rest)?.[0] ?? "";
  const name = `${bareName(whom.normalize("NFC").trim()).toLowerCase()} `;
  const called = name !== " " && rest.slice(title.length).toLowerCase().startsWith(name) ? title.length + name.length : (/^(?:cô|thầy|chị|anh|em|mình|tôi)\s+(?=\p{Ll})/u.exec(rest)?.[0].length ?? 0);
  return called === 0 ? t : rest.slice(called).trim().replace(/^(?:là|rằng)\s+/iu, "");
}

/** The next time of a repeated reminder, after `now`. */
function following(d: Date, repeat: string, now: Date): Date {
  let next = d;
  const p = vnParts(d);
  for (let i = 1; next.getTime() <= now.getTime(); i++) {
    // The 31st in a short month is its last day.
    if (repeat === "monthly") next = vnDate(p.y, p.m + i, Math.min(p.d, new Date(Date.UTC(p.y, p.m - 1 + i + 1, 0)).getUTCDate()), p.hh, p.mm);
    else next = new Date(next.getTime() + (repeat === "weekly" ? 7 : 1) * DAY);
    if (repeat === "weekdays") while (weekdayOf(vnDay(next)) > 5) next = new Date(next.getTime() + DAY);
  }
  return next;
}

/** "Nhắc cô Hiền tạo file" said to cô Hiền herself is "tạo file". */
function toThem(ctx: Ctx, personId: string, text: string): string {
  const said = /^\s*(?:nhắc|bảo|báo|nhắn)\s+(?:(?:cô|thầy|anh|chị|em|bạn)\s+)?/iu.exec(text)?.[0];
  if (said === undefined) return text;
  const rest = text.slice(said.length);
  const name = [ctx.pack.people.nameOf(personId).replace(/^(?:Cô|Thầy)\s+/u, "")].flatMap((n) => [n, n.split(/\s+/u).at(-1) ?? ""]).find((n) => n !== "" && foldVi(rest).startsWith(`${foldVi(n)} `));
  return name === undefined ? text : rest.slice(name.length).trim();
}

/** Once a minute: says what is due. The row moves on first, so a failure while sending never says it twice (loss over a duplicate). */
export function remindDue(ctx: Ctx, callOf: (personId: string) => Bi): number {
  const now = ctx.clock.now();
  const rows = ctx.db.prepare("SELECT * FROM f_notebook_reminders WHERE ended_at IS NULL AND next_at <= ? ORDER BY next_at, id").all(now.toISOString()) as Row[];
  for (const r of rows) {
    const due = new Date(r.next_at);
    if (r.repeat === "") ctx.db.prepare("UPDATE f_notebook_reminders SET ended_at = ? WHERE id = ?").run(now.toISOString(), r.id);
    else ctx.db.prepare("UPDATE f_notebook_reminders SET next_at = ? WHERE id = ?").run(following(due, r.repeat, now).toISOString(), r.id);
    // Whoever is no longer staff hears nothing more.
    if (!ctx.pack.notebook.isStaff(r.person_id)) continue;
    const late: Bi = now.getTime() - due.getTime() > 15 * MIN ? { vi: ` (hẹn ${whenText(due).vi}, lúc đó máy đang tắt)`, en: ` (due ${whenText(due).en}; the computer was off)` } : { vi: "", en: "" };
    const by = r.by_id === r.person_id ? undefined : ctx.pack.notebook.called(r.by_id, ctx.pack.notebook.authority({ kind: "person", zaloId: r.by_id, threadId: r.thread_id }));
    const text = biText(render(ctx, "remind", { call: r.thread_kind === "group" && ctx.pack.people.titleOf(r.person_id) !== undefined ? { vi: ctx.pack.people.callOf(r.person_id), en: "Hello" } : callOf(r.person_id), text: toThem(ctx, r.person_id, r.text), late, ...(by ? { by } : {}) }));
    ctx.send({ threadId: r.thread_id, threadKind: r.thread_kind, ...text, ...(r.thread_kind === "group" ? { mentionIds: [r.person_id] } : {}) }, { idempotencyKey: `${FEATURE_ID}:remind:${r.id}:${r.next_at}`, priority: 1 });
  }
  return rows.length;
}

// --- the tools -----------------------------------------------------------------------------------------------------------------

/** The reminders a person may see and cancel: their own and those they asked for; the management every one. */
function mine(ctx: Ctx, actx: ActionCtx): Row[] {
  const all = ctx.db.prepare("SELECT * FROM f_notebook_reminders WHERE ended_at IS NULL ORDER BY next_at, id").all() as Row[];
  const r = actx.requester;
  return r.kind !== "person" || (decides(ctx, r) && r.threadId === ctx.pack.pinned().controlGroupId) ? all : all.filter((x) => x.person_id === r.zaloId || x.by_id === r.zaloId);
}
const lineOf = (ctx: Ctx, x: Row, me: string): Bi => {
  const w = whenText(new Date(x.next_at));
  const repeat = (REPEATS as readonly string[]).includes(x.repeat) ? REPEAT_TEXT[x.repeat as Repeat] : undefined;
  const who = x.person_id === me ? undefined : ctx.pack.people.nameOf(x.person_id);
  return { vi: `${x.id}. ${w.vi}${repeat ? `, ${repeat.vi}` : ""}${who ? `, nhắc ${who}` : ""}: ${x.text}`, en: `${x.id}. ${w.en}${repeat ? `, ${repeat.en}` : ""}${who ? `, for ${who}` : ""}: ${x.text}` };
};

export const remindAction = staffTool(defineAction({
  id: "notebook.remind",
  feature: FEATURE_ID,
  description: {
    vi: "Hẹn giờ nhắc một nhân viên một việc của họ (“mai 8h sáng nhắc cô gọi phụ huynh bạn Minh”): đến giờ {{me}} nhắn ở đúng chỗ họ nhờ, một lần hoặc lặp lại. Nhắc học viên nộp bài thì homework.remindClass; đổi giờ {{me}} vẫn nhắc hằng ngày thì memory.update. text: việc cần nhắc, viết để đọc lại là hiểu (“gọi phụ huynh bạn Minh”); at: ngày giờ bằng lời của họ, đủ cả ngày lẫn giờ nếu họ nói (“mai 8h sáng”, “30 phút nữa”, “thứ 6 14h”); whom: tên người cần nhắc, bỏ trống là chính người nói; repeat: daily, weekdays, weekly hoặc monthly khi họ muốn lặp lại.",
    en: "Sets a time to remind a colleague of something of theirs (“remind me at 8 tomorrow to call Minh's parents”): at that time I write where they asked, once or repeated. Reminding students of homework is homework.remindClass; moving a reminder I already send every day is memory.update. text: what to remind them of, clear on its own (“call Minh's parents”); at: day and time in their words, both when they said both (“mai 8h sáng”, “30 phút nữa”, “thứ 6 14h”); whom: whom to remind, empty for the speaker; repeat: daily, weekdays, weekly or monthly when they want it repeated.",
  },
  examples: [
    { vi: "mai 8h sáng nhắc cô gọi phụ huynh bạn Minh", en: "remind me at 8 tomorrow morning to call Minh's parents" },
    { vi: "30 phút nữa nhắc chị vào lớp nhé", en: "remind me to go to class in 30 minutes" },
  ],
  reach: "thread",
  args: z.object({ text: z.string().min(1).max(400), at: z.string().min(1).max(80), whom: z.string().max(80).optional(), repeat: z.enum(REPEATS).optional(), nonce }),
  permission: STAFF,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `nhắc ${a.whom ?? "người nói"} lúc ${a.at}: ${a.text}`,
  describeEn: (a) => `remind ${a.whom ?? "the speaker"} at ${a.at}: ${a.text}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const r = actx.requester;
    if (r.kind !== "person") return biMessage({ vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." });
    const now = ctx.clock.now();
    const when = readMoment(a.at, now);
    if (when === undefined || when === "past" || when.getTime() > now.getTime() + 400 * DAY) {
      return notDone({ vi: when === "past" ? "Giờ đó qua rồi ạ, {{me}} nhắc lúc nào ạ?" : "{{Me}} nhắc lúc mấy giờ, hôm nào ạ?", en: when === "past" ? "That time has passed. When shall I remind you?" : "At what time, on which day?" }, {
        why: when === "past" ? "giờ đó đã qua" : `chưa rõ “${a.at}” là lúc nào`,
        // A lesson's number is no day; the fees are the one thing he reminds about by lesson, and from which one is a setting.
        need: /\bbuoi (?:thu )?\d/u.test(foldVi(a.at)) ? "ngày giờ cần nhắc; riêng nhắc thu học phí từ buổi mấy của khóa thì gọi memory.update" : "ngày giờ cần nhắc",
      });
    }
    if (ctx.pack.modeOf(FEATURE_ID) === "shadow") return notDone({ vi: "Sổ tay của {{me}} đang ở chế độ thử nên {{me}} chưa hẹn nhắc được ạ.", en: "My notebook is in trial mode, so I cannot set reminders yet." }, { why: "sổ tay đang ở chế độ thử", need: "bật tính năng Sổ tay trên Bảng điều khiển" });
    let person = r.zaloId;
    let called: string | undefined;
    if (!namesSpeaker(a.whom ?? "")) {
      const found = await staffMeant(ctx, r.zaloId, a.whom as string);
      if (!found.ok) return notDone(found.reply, { why: "chưa rõ nhắc ai", need: "đúng tên người cần nhắc", facts: { candidates: found.options.map((o) => o.name) } });
      if (!ctx.pack.notebook.isStaff(found.id)) return notDone({ vi: `{{Me}} chỉ nhắc người của trung tâm, mà “${found.name}” chưa có vai trò nào ạ.`, en: `I only remind the centre's staff, and “${found.name}” has no role yet.` }, { why: "người này chưa có vai trò ở trung tâm", need: "vai trò của người đó" });
      person = found.id;
      called = person === r.zaloId ? undefined : found.name;
    }
    // Where families read, a colleague's own reminder goes to them alone.
    const dm = r.threadId === r.zaloId || ctx.pack.notebook.isFamilyThread(r.threadId);
    const thread = dm ? person : r.threadId;
    const kind = dm ? "user" : "group";
    const task = taskOf(a.text, a.whom);
    const w = whenText(when);
    const repeat: Bi = a.repeat === undefined ? { vi: "", en: "" } : { vi: `, rồi ${REPEAT_TEXT[a.repeat].vi}`, en: `, then ${REPEAT_TEXT[a.repeat].en}` };
    // Asked again word for word, it is still one reminder.
    const twin = ctx.db.prepare("SELECT id FROM f_notebook_reminders WHERE ended_at IS NULL AND person_id = ? AND thread_id = ? AND text = ? AND next_at = ? AND repeat = ?").get(person, thread, task, when.toISOString(), a.repeat ?? "") as { id: number } | undefined;
    const id = twin?.id ?? Number(ctx.db.prepare("INSERT INTO f_notebook_reminders (thread_id, thread_kind, person_id, by_id, text, next_at, repeat, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(thread, kind, person, r.zaloId, task, when.toISOString(), a.repeat ?? "", now.toISOString()).lastInsertRowid);
    return { ...biMessage({ vi: `Dạ, ${w.vi}${repeat.vi} {{me}} nhắc ${called ?? "{{you}}"}: ${task}. Không cần nữa thì {{you}} bảo {{me}} bỏ ạ.`, en: `I will remind ${called ?? "you"} at ${w.en}${repeat.en}: ${task}. Tell me if it is no longer needed.` }), data: { ok: true, id, at: w.vi } };
  },
}));

const remindersAction = staffTool(defineAction({
  id: "notebook.reminders",
  feature: FEATURE_ID,
  description: { vi: "Những lời hẹn nhắc còn chờ (đặt bằng notebook.remind) của người hỏi, có kèm số. Chỉ đọc.", en: "The reminders still to come (set with notebook.remind) of the person asking, with their numbers. Read-only." },
  examples: [
    { vi: "em đang hẹn nhắc cô những gì", en: "what are you going to remind me of?" },
    { vi: "mai có nhắc chị việc gì không", en: "any reminders for me tomorrow?" },
  ],
  readOnly: true,
  reach: "read",
  args: z.object({ nonce }),
  permission: STAFF,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const me = actx.requester.kind === "person" ? actx.requester.zaloId : "";
    // In a group only what is said there anyway is read out.
    const group = actx.requester.kind === "person" && actx.requester.threadId !== me ? actx.requester.threadId : undefined;
    const lines = mine(ctx, actx).filter((x) => group === undefined || x.thread_id === group).slice(0, 20).map((x) => lineOf(ctx, x, me));
    if (lines.length === 0) return Promise.resolve({ ...biMessage({ vi: "Hiện không có hẹn nhắc nào ạ.", en: "There is no reminder waiting." }), data: { reminders: [] } });
    return Promise.resolve({ ...biMessage({ vi: `{{Me}} đang hẹn nhắc:\n${lines.map((l) => l.vi).join("\n")}`, en: `Reminders:\n${lines.map((l) => l.en).join("\n")}` }), data: { reminders: lines.map((l) => l.vi) } });
  },
}));

const unremindAction = staffTool(defineAction({
  id: "notebook.unremind",
  feature: FEATURE_ID,
  description: { vi: "Bỏ một lời hẹn nhắc còn chờ (đặt bằng notebook.remind). id: số của nó nếu biết; không thì about: lời họ tả nó. Đổi giờ thì bỏ rồi đặt lại.", en: "Cancels a reminder still to come (set with notebook.remind). id: its number when known; otherwise about: their words for it. To move one, cancel it and set it again." },
  examples: [
    { vi: "thôi khỏi nhắc cô vụ gọi phụ huynh nữa", en: "no need to remind me about the call" },
    { vi: "bỏ hẹn nhắc sáng mai đi em", en: "cancel tomorrow morning's reminder" },
  ],
  reach: "thread",
  args: z.object({ id: z.number().int().positive().optional(), about: z.string().max(200).optional(), nonce }),
  permission: STAFF,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `bỏ hẹn nhắc ${a.id ?? a.about ?? ""}`,
  describeEn: (a) => `cancel the reminder ${a.id ?? a.about ?? ""}`,
  run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const me = actx.requester.kind === "person" ? actx.requester.zaloId : "";
    const all = mine(ctx, actx);
    const words = contentWords(a.about ?? "").filter((w) => !["nhac", "hen", "bo", "khoi", "thoi", "vu", "nua", "reminder", "remind", "cancel"].includes(w));
    const score = (x: Row): number => words.filter((w) => contentWords(`${x.text} ${whenText(new Date(x.next_at)).vi}`).includes(w)).length;
    const best = Math.max(0, ...all.map(score));
    const hits = a.id !== undefined ? all.filter((x) => x.id === a.id) : best > 0 ? all.filter((x) => score(x) === best) : all;
    const x = hits[0];
    if (!x || hits.length > 1) {
      const lines = hits.slice(0, 8).map((h) => lineOf(ctx, h, me));
      return Promise.resolve(notDone(x ? { vi: `Bỏ cái nào ạ?\n${lines.map((l) => l.vi).join("\n")}`, en: `Which one?\n${lines.map((l) => l.en).join("\n")}` } : { vi: "Hiện không có hẹn nhắc nào như vậy ạ.", en: "There is no such reminder waiting." }, { why: x ? "có nhiều hẹn nhắc" : "không có hẹn nhắc nào như vậy", keep: false, facts: { candidates: lines.map((l) => l.vi) } }));
    }
    ctx.db.prepare("UPDATE f_notebook_reminders SET ended_at = ? WHERE id = ?").run(ctx.clock.now().toISOString(), x.id);
    return Promise.resolve({ ...biMessage({ vi: `Dạ {{me}} bỏ hẹn nhắc “${x.text}” rồi ạ.`, en: `Cancelled the reminder “${x.text}”.` }), data: { ok: true, id: x.id } });
  },
}));

export const reminderActions: AnyActionDef[] = [remindAction, remindersAction, unremindAction];
