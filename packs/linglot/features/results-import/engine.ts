import { spreadsheet } from "../../src/media/documents.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { biText, classOpen, foldVi, isoWeekVn, MediaError, vnDate, vnParts, type AttachmentRef, type Bi, type FeatureCtx, type IncomingEvent, type Mode, takeMessage } from "@linglot/core";
import { capital, msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { parseHm } from "../../src/domain/text.js";
import { K12_QUESTIONS_MIN, parseHandIn, readK12Cell, readTable, readTasks, readWebCell, splitTable, timeVerdict, weekPrinted, type ImportRow, type ImportSource, type NoResult, type WebKind } from "../../src/domain/imports.js";
import { K12_DONE, onlyLacks, type Score } from "../../src/domain/scores.js";
import { isToldOnly, toldBySite } from "../../src/domain/submissions.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { resolveName } from "../../src/matching.js";
import type { LinglotServices } from "../../src/services.js";
import type { ResultsImportSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "results-import";
const EXTRACT_PROMPT = "results-extract";

const MIN = 60_000;
const DAY = 86_400_000;
/** A message that asks "K12 or web?" is answered by the sender's next short message within this time. */
const WAIT_MS = 30 * MIN;
/** Results sent within this many days of Vinh's last ask are expected; a picture later than that is read only when the words say what it is. */
const EXPECT_DAYS = 3;
/** A read still marked working this long after it started was cut off (the bot stopped): it is never read again. */
const INTERRUPTED_MS = 10 * MIN;
const LIST_MAX = 6;
/** A line with a name he does not know is kept this long. */
const KEEP_MS = 14 * DAY;

const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
const settingsOf = (ctx: Ctx): ResultsImportSettings => ctx.settings.get<ResultsImportSettings>();

/** The roles whose pictures, files and tables count: the management and the staff. A student or a parent in the group is never read. */
const SENDER_ROLES = new Set(["admin", "bql", "owner", "staff", "chuyen_mon", "gv", "ta"]);
const maySend = (ctx: Ctx, zaloId: string): boolean => ctx.directory.rolesOf(zaloId).some((r) => SENDER_ROLES.has(r.role));

/** A role with no class scope is centre-wide; one with a class (or a level, "B1") covers only that class. A teacher or assistant of the class is covered too. */
function maySendFor(ctx: Ctx, zaloId: string, classId: string): boolean {
  const cls = ctx.pack.classes.get(classId);
  if (cls?.gvId === zaloId || cls?.ta === zaloId) return true;
  return ctx.directory.rolesOf(zaloId).some((r) => SENDER_ROLES.has(r.role) && (r.classId === undefined ? !["gv", "ta"].includes(r.role) : r.classId === classId || classId.startsWith(`${r.classId}.`)));
}

// --- names and dates -------------------------------------------------------------------------------------------------------------

export const SOURCE_LABEL: Record<ImportSource, Bi> = { k12: { vi: "K12", en: "K12" }, web: { vi: "web LINGLOT", en: "LINGLOT web" } };
const WHERE_LABEL: Record<ImportSource, Bi> = { k12: { vi: "K12", en: "K12" }, web: { vi: "trang web LINGLOT", en: "the LINGLOT web page" } };
const joinBi = (list: Bi[]): Bi => ({ vi: list.map((b) => b.vi).join(" và "), en: list.map((b) => b.en).join(" and ") });
const whatOf = (s: ImportSource[]): Bi => joinBi(s.map((x) => SOURCE_LABEL[x]));
/** The kinds of homework a source has the results of. */
const KINDS_OF: Record<ImportSource, readonly AssignmentKind[]> = { k12: ["k12"], web: ["shadowing", "summary"] };
const whereOf = (s: ImportSource[]): Bi => joinBi(s.map((x) => WHERE_LABEL[x]));
const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const rangeOf = (week: string): { from: string; to: string } => ({ from: ddmm(mondayOfIsoWeek(week)), to: ddmm(addDays(mondayOfIsoWeek(week), 6)) });

const weekBefore = (isoWeek: string): string => isoWeekVn(new Date(`${addDays(mondayOfIsoWeek(isoWeek), -7)}T12:00:00+07:00`));

/** A name from a file or a picture as it may be said in a group: one line, no control characters, at most 40 characters. */
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f<>@]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 40);
const some = (names: string[]): string => (names.length <= LIST_MAX ? names.join(", ") : `${names.slice(0, LIST_MAX).join(", ")} … (+${names.length - LIST_MAX})`);
const note = (vi: string, en: string): Bi => ({ vi, en });

// --- sending ---------------------------------------------------------------------------------------------------------------------

const controlGroup = (ctx: Ctx): string | undefined => ctx.pack.pinned().controlGroupId;

/** One message to the operations group from a template, in both languages. `key` is the send's idempotency key. */
function say(ctx: Ctx, key: string, template: string, data: Record<string, unknown>, tag: string[] = []): void {
  const to = controlGroup(ctx);
  if (to === undefined || modeOf(ctx) === "off") return;
  const b = ctx.templates.both(template, data);
  const ids = tag.filter((x) => x !== "");
  ctx.send({ threadId: to, threadKind: "group", ...biText(b), ...(ids.length > 0 ? { mentionIds: ids } : {}) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1 });
}

// --- asking: the ladder ----------------------------------------------------------------------------------------------------------

type AskRow = { key: string; iso_week: string; wave: string; asked_sources: string; open_sources: string; started_at: string; last_at: string; reminders: number; owner_told: number; state: string };
const sourcesOf = (csv: string): ImportSource[] => csv.split(",").filter((x): x is ImportSource => x === "k12" || x === "web");

/** The classes he works in that have a student list. */
const withStudents = (ctx: Ctx): string[] => activeClassIds(ctx).filter((id) => classOpen(ctx.pack.settings, id) && ctx.pack.students.list(id).length > 0);

/** All of them are off that day (yyyy-mm-dd): nobody is asked for results. */
const closed = (ctx: Ctx, day: string): boolean => withStudents(ctx).every((id) => ctx.pack.classes.offOn(id, day));

/**
 * The three fixed asks of the week: Friday (both), Sunday (K12), Monday (the web page, for the week that ended; K12 too when the
 * centre was off on Sunday). None on a day off.
 */
function startAsks(ctx: Ctx): void {
  const set = settingsOf(ctx);
  const now = ctx.clock.now();
  const p = vnParts(now);
  const here = isoWeekVn(now);
  const waves: { wave: string; weekday: number; at: string; sources: ImportSource[]; week: string }[] = [
    { wave: "fri", weekday: 5, at: set.fridayAt, sources: ["k12", "web"], week: here },
    { wave: "sun", weekday: 7, at: set.sundayAt, sources: ["k12"], week: here },
    { wave: "mon", weekday: 1, at: set.mondayAt, sources: closed(ctx, addDays(vnDay(now), -1)) ? ["k12", "web"] : ["web"], week: weekBefore(here) },
  ];
  for (const w of waves) {
    if (p.weekday !== w.weekday) continue;
    const { h, m } = parseHm(w.at);
    const due = vnDate(p.y, p.m, p.d, h, m).getTime();
    if (now.getTime() < due || now.getTime() >= due + set.giveUpMinutes * MIN) continue;
    const key = `${w.week}:${w.wave}`;
    if (ctx.db.prepare("SELECT 1 FROM f_results_import_asks WHERE key = ?").get(key) !== undefined || closed(ctx, vnDay(now))) continue;
    ctx.db
      .prepare("INSERT INTO f_results_import_asks (key, iso_week, wave, asked_sources, open_sources, started_at, last_at, reminders, owner_told, state) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'open')")
      .run(key, w.week, w.wave, w.sources.join(","), w.sources.join(","), now.toISOString(), now.toISOString());
    say(ctx, `${key}:ask`, "ask", { Who: capital(set.coordinatorName), what: whatOf(w.sources), where: whereOf(w.sources), ...rangeOf(w.week) }, [set.coordinatorId]);
  }
}

/** The classes that have such homework that week and whose list has not come since the asking began. */
const listless = (ctx: Ctx, a: AskRow, source: ImportSource): string[] =>
  withStudents(ctx).filter((id) => ctx.pack.weeks.assignments(id, a.iso_week).some((x) => KINDS_OF[source].includes(x.kind))
    && (ctx.pack.imports.of(id, a.iso_week, source)?.at.getTime() ?? 0) < new Date(a.started_at).getTime());

/** Reminds every `repeatMinutes` while a source is still missing; tells the owner at `ownerAfterMinutes`; stops at `giveUpMinutes`. */
function remind(ctx: Ctx): void {
  const set = settingsOf(ctx);
  const now = ctx.clock.now();
  const busy = ctx.db.prepare("SELECT 1 FROM f_results_import_inbox WHERE state IN ('open', 'working', 'waiting') AND at >= ? LIMIT 1").get(new Date(now.getTime() - WAIT_MS).toISOString()) !== undefined;
  for (const a of ctx.db.prepare("SELECT * FROM f_results_import_asks WHERE state = 'open' ORDER BY started_at").all() as AskRow[]) {
    const data = { who: set.coordinatorName, Who: capital(set.coordinatorName), what: whatOf(sourcesOf(a.open_sources)), ...rangeOf(a.iso_week) };
    const elapsed = now.getTime() - new Date(a.started_at).getTime();
    if (elapsed >= set.giveUpMinutes * MIN) {
      ctx.db.prepare("UPDATE f_results_import_asks SET state = 'gave-up' WHERE key = ?").run(a.key);
      say(ctx, `${a.key}:giveup`, "giveup", { ...data, minutes: String(set.giveUpMinutes) }, [set.coordinatorId]);
      continue;
    }
    if (busy) continue;
    if (now.getTime() - new Date(a.last_at).getTime() >= set.repeatMinutes * MIN) {
      const n = a.reminders + 1;
      ctx.db.prepare("UPDATE f_results_import_asks SET reminders = ?, last_at = ? WHERE key = ?").run(n, now.toISOString(), a.key);
      say(ctx, `${a.key}:r${n}`, "remind", data, [set.coordinatorId]);
    }
    if (a.owner_told === 0 && elapsed >= set.ownerAfterMinutes * MIN) {
      ctx.db.prepare("UPDATE f_results_import_asks SET owner_told = 1 WHERE key = ?").run(a.key);
      say(ctx, `${a.key}:owner`, "owner", { ...data, Owner: capital(set.ownerName), minutes: String(Math.floor(elapsed / MIN)) }, [set.ownerId]);
    }
  }
}

/** A list of this site came since the asking began, of whichever class. */
const answered = (ctx: Ctx, a: AskRow, source: ImportSource): boolean =>
  ctx.db.prepare("SELECT 1 FROM p_linglot_imports WHERE iso_week = ? AND source = ? AND at >= ? LIMIT 1").get(a.iso_week, source, a.started_at) !== undefined;

/**
 * The reminders about a source end with the first list of it: whoever was asked has not forgotten. Says once which classes' lists
 * are still missing.
 */
function closeAsks(ctx: Ctx): Bi[] {
  return (ctx.db.prepare("SELECT * FROM f_results_import_asks WHERE state = 'open'").all() as AskRow[]).flatMap((a) => {
    const open = sourcesOf(a.open_sources);
    const came = open.filter((s) => answered(ctx, a, s));
    if (came.length === 0) return [];
    const left = open.filter((s) => !came.includes(s));
    ctx.db.prepare("UPDATE f_results_import_asks SET open_sources = ?, state = ? WHERE key = ?").run(left.join(","), left.length === 0 ? "done" : "open", a.key);
    return came.flatMap((s) => {
      const out = listless(ctx, a, s).join(", ");
      if (out === "") return [];
      return [s === "k12"
        ? note(`K12 lớp ${out} chưa có danh sách, {{me}} tính theo ảnh các bạn gửi trước nhé.`, `There is no K12 list of ${out} yet; until there is one I go by the pictures the children send.`)
        : note(`Còn ${SOURCE_LABEL[s].vi} lớp ${out} {{me}} chưa nhận được.`, `${SOURCE_LABEL[s].en} of ${out} has not come yet.`)];
    });
  });
}

/** The one source still asked for, when exactly one is. */
function onlyOpenSource(ctx: Ctx): ImportSource | undefined {
  const open = new Set<ImportSource>();
  for (const a of ctx.db.prepare("SELECT open_sources FROM f_results_import_asks WHERE state = 'open'").all() as { open_sources: string }[]) for (const s of sourcesOf(a.open_sources)) open.add(s);
  return open.size === 1 ? [...open][0] : undefined;
}

/** The week a list of this source is about: the week of Vinh's latest ask for it, else Monday–Thursday the week that ended and Friday–Sunday this one. */
function weekFor(ctx: Ctx, source: ImportSource): string {
  const now = ctx.clock.now();
  const r = ctx.db
    .prepare("SELECT iso_week FROM f_results_import_asks WHERE started_at >= ? AND (',' || asked_sources || ',') LIKE ? ORDER BY started_at DESC LIMIT 1")
    .get(new Date(now.getTime() - 4 * DAY).toISOString(), `%,${source},%`) as { iso_week: string } | undefined;
  if (r) return r.iso_week;
  const here = isoWeekVn(now);
  return vnParts(now).weekday <= 4 ? weekBefore(here) : here;
}

// --- what staff send -------------------------------------------------------------------------------------------------------------

const extOf = (a: AttachmentRef): string => (/\.([a-z0-9]{1,5})$/iu.exec(a.name ?? "")?.[1] ?? "").toLowerCase();

/** "k12" or "web" said in words (the name of a file counts): both together say nothing, and "Linglot" alone is his own name there. */
function sourceIn(text: string): ImportSource | undefined {
  const t = foldVi(text);
  const k = /(?<![a-z0-9])(k12|tak12)(?![a-z0-9])/u.test(t);
  const w = /(?<![a-z0-9])(web|shadowing|tom tat|summary)(?![a-z0-9])/u.test(t);
  return k === w ? undefined : k ? "k12" : "web";
}

/** How a table written into a message is called in what is said about it. */
const PASTED = "bảng dán";

const tableLike = (text: string): boolean => {
  const t = splitTable(text);
  return t.length >= 3 && t.filter((r) => r.length >= 2).length >= Math.ceil(t.length / 2);
};

/** Keeps what a person with a management or staff role sent to the operations group; a short "k12" or "web" answers a waiting question. */
export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.kind !== "message" || e.fromSelf === true || e.threadId !== controlGroup(ctx)) return;
  if (!maySend(ctx, e.senderId)) return;
  const text = (e.text ?? "").normalize("NFC");
  const items = e.attachments.filter((a) => a.kind === "photo" || a.kind === "file");
  if (items.length === 0 && !tableLike(text)) {
    const s = text.length <= 60 ? sourceIn(text) : undefined;
    if (s === undefined) return;
    const waiting = ctx.db
      .prepare(
        `UPDATE f_results_import_inbox SET hint_source = ?, state = 'open' WHERE msg_id = (SELECT msg_id FROM f_results_import_inbox
           WHERE sender_id = ? AND thread_id = ? AND state = 'waiting' AND at >= ? ORDER BY at DESC LIMIT 1)`,
      )
      .run(s, e.senderId, e.threadId, new Date(ctx.clock.now().getTime() - WAIT_MS).toISOString());
    if (waiting.changes > 0) takeMessage();
    return;
  }
  const set = settingsOf(ctx);
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_results_import_inbox (msg_id, thread_id, sender_id, text, attachments_json, at, state) VALUES (?, ?, ?, ?, ?, ?, 'open')")
    .run(e.msgId, e.threadId, e.senderId, text.slice(0, set.maxPasteChars + 2000), JSON.stringify(items), ctx.clock.now().toISOString());
  if (items.length === 0 || sourceIn(text) !== undefined) takeMessage();
}

// --- reading ---------------------------------------------------------------------------------------------------------------------

/** What the vision tier reads from one picture of a result list (`results-extract.v1.md`). */
/**
 * Every field is asked for (null: the page does not say). A form is filled in its own order, and what may be left out gets passed over: of a
 * page with "assigned" to the left of "done" every line came without the number done, of another the class code was missing.
 */
const zMark = z.number().min(0).max(1000).nullable().default(null);
const zCount = z.number().int().min(0).max(1000).nullable().default(null);
const zYes = z.boolean().default(false);

export const pageSchema = z.object({
  /** Something else than a list of results. */
  otherPicture: zYes,
  unreadable: zYes,
  source: z.enum(["k12", "web"]).nullable().default(null),
  classId: z.string().max(20).nullable().default(null),
  /** The days it is about, as printed over the list. */
  week: z.string().max(80).nullable().default(null),
  /** The figures of a K12 list count exercises done and given, not right answers. */
  exercises: zYes,
  rows: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        correct: zCount,
        assigned: zCount,
        shadowing: zMark,
        summary: zMark,
        handedIn: z.string().max(40).nullable().default(null),
        notDone: zYes,
        unsure: zYes,
      }),
    )
    .max(1000)
    .default([]),
});
type Page = z.infer<typeof pageSchema>;

/** Names alone, with nothing beside any of them, are a class list ("Danh sách chính thức"), not results. */
const namesOnly = (page: Page): boolean =>
  page.rows.length > 0 && page.rows.every((r) => r.unsure !== true && r.notDone !== true && [r.correct, r.assigned, r.shadowing, r.summary].every((v) => !v) && (r.handedIn ?? "").trim() === "");

/** The week a list is about, by what stands over it (in a table a cell of its own over the lines), else by the words it was sent with. */
const weekSaid = (b: Block, words: string, near: string): string | undefined =>
  [...(b.kind === "page" ? [b.page.week ?? ""] : b.table.slice(0, 5).flat()), words].map((x) => weekPrinted(x, near)).find((w) => w !== undefined);

/** The site a read page is from: the kind of figures in its lines tells it better than any word. */
const siteOf = (page: Page): ImportSource | undefined =>
  page.exercises || page.rows.some((r) => (r.assigned ?? 0) > 0) ? "k12" : page.rows.some((r) => (r.shadowing ?? 0) > 0 || (r.summary ?? 0) > 0) ? "web" : undefined;

/** The lines of a read picture, checked like the lines of a table. */
function rowsOfPage(page: Page, source: ImportSource, week: string): ImportRow[] {
  const hasTimes = page.rows.some((r) => r.handedIn != null && r.handedIn.trim() !== "");
  return page.rows.map((r): ImportRow => {
    const row: ImportRow = { name: r.name.replace(/\s+/gu, " ").trim() };
    if (r.unsure === true) return { ...row, unsure: "ảnh không rõ" };
    if (source === "k12") {
      const assigned = r.assigned ?? 0;
      if (r.correct != null && assigned > 0) Object.assign(row, page.exercises ? readTasks(r.correct, assigned) : readK12Cell(`${r.correct}/${assigned}`));
      else if (r.notDone === true) row.noResult = true;
      else row.unsure = "không thấy kết quả";
    } else {
      for (const kind of ["shadowing", "summary"] as WebKind[]) {
        const v = r[kind];
        if (v == null) continue;
        const c = readWebCell(String(v));
        if ("value" in c) row.web = { ...row.web, [kind]: c.value };
        else if ("unsure" in c) row.unsure = c.unsure;
      }
      if (row.web === undefined && row.unsure === undefined) {
        if (r.notDone === true) row.noResult = true;
        else row.unsure = "không thấy điểm";
      }
    }
    if (row.unsure === undefined && (row.k12 !== undefined || row.web !== undefined)) {
      const text = r.handedIn?.trim() ?? "";
      if (text !== "") {
        const t = parseHandIn(text, week);
        if (t) row.handedIn = t;
        else row.unsure = "không rõ giờ nộp";
      } else if (hasTimes) row.unsure = "thiếu giờ nộp";
    }
    return row;
  });
}

type Block = { kind: "table"; table: string[][]; label: string } | { kind: "page"; page: Page; label: string };
type Gathered = { blocks: Block[]; notes: Bi[] };

const PHOTO_FILE = /\.(?:jpe?g|jfif|png|webp|gif|bmp|heic|heif|avif|jxl|tiff?)$/iu;

const notLoaded = (name: string, nameEn = name): Bi => note(`${name}: {{me}} chưa tải được, gửi lại giúp {{me}} nhé.`, `${nameEn}: {{me}} could not download it. Please send it again.`);

/** Reads every attachment and the pasted text of one message into blocks (a table or a read picture) and what could not be read. */
async function gather(ctx: Ctx, text: string, items: AttachmentRef[], hint: ImportSource | undefined): Promise<Gathered> {
  const set = settingsOf(ctx);
  const out: Gathered = { blocks: [], notes: [] };
  const asPhoto = (a: AttachmentRef): boolean => a.kind === "photo" || PHOTO_FILE.test(a.name ?? "");
  const photos = items.filter(asPhoto);
  const files = items.filter((a) => a.kind === "file" && !asPhoto(a));
  if (photos.length > set.maxPictures) {
    out.notes.push(note(`{{me}} chỉ đọc ${set.maxPictures} ảnh đầu của mỗi tin, ${photos.length - set.maxPictures} ảnh sau chưa đọc; gửi các ảnh đó trong tin khác giúp {{me}} nhé.`, `{{me}} only read the first ${set.maxPictures} pictures of a message; the other ${photos.length - set.maxPictures} were not read. Please send them in another message.`));
  }
  let n = 0;
  for (const a of photos.slice(0, set.maxPictures)) {
    n++;
    const label = photos.length > 1 ? `ảnh ${n}` : "ảnh";
    const labelEn = photos.length > 1 ? `picture ${n}` : "the picture";
    let path: string;
    try {
      const f = await ctx.media.get(a);
      if (!f.mime.startsWith("image/")) {
        out.notes.push(note(`${label}: không phải ảnh nên {{me}} chưa đọc.`, `${labelEn}: it is not a picture, so {{me}} did not read it.`));
        continue;
      }
      path = f.path;
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      out.notes.push(notLoaded(label, labelEn));
      continue;
    }
    try {
      const system = `Ảnh danh sách kết quả của một lớp trên K12 hoặc web LINGLOT / a picture of one class's result list from K12 or the LINGLOT web page.${hint ? ` The sender says it is ${hint === "k12" ? "K12" : "the LINGLOT web page"}.` : ""}`;
      const page = await ctx.ai.extract(pageSchema, { images: [path], system }, { tier: "look", feature: FEATURE_ID, prompt: EXTRACT_PROMPT, effort: "none", maxTokens: 2048 });
      if (page.otherPicture === true || namesOnly(page)) {
        // Only who said K12 or the web is waiting to hear of it: with other words it is something else, which the conversation answers.
        if (hint !== undefined) out.notes.push(note(`${label}: {{me}} không thấy danh sách kết quả nào trong ảnh nên chưa ghi gì.`, `${labelEn}: {{me}} saw no list of results in it, so I recorded nothing.`));
      } else if (page.unreadable === true || page.rows.length === 0) out.notes.push(note(`${label}: {{me}} đọc không rõ nên chưa ghi gì; chụp lại rõ hơn giúp {{me}} nhé.`, `${labelEn}: {{me}} could not read it clearly, so I recorded nothing. Please send a clearer one.`));
      else if (page.rows.length > set.maxRows) out.notes.push(note(`${label}: dài quá ${set.maxRows} dòng nên {{me}} chưa đọc; chia nhỏ giúp {{me}} nhé.`, `${labelEn}: longer than ${set.maxRows} rows, so {{me}} did not read it. Please split it.`));
      else out.blocks.push({ kind: "page", page, label });
    } catch (err) {
      ctx.log.warn({ err: msgOf(err) }, "result picture not read by the vision tier");
      out.notes.push(note(`${label}: {{me}} chưa đọc được lúc này, gửi lại giúp {{me}} sau ít phút nhé.`, `${labelEn}: {{me}} cannot read it right now. Please send it again in a few minutes.`));
    }
  }
  const tooBig = (name: string): Bi => note(`${name}: lớn quá ${set.maxFileKb} KB nên {{me}} chưa đọc; chia nhỏ giúp {{me}} nhé.`, `${name}: bigger than ${set.maxFileKb} KB, so {{me}} did not read it. Please split it.`);
  const tooLong = (name: string): Bi => note(`${name}: dài quá ${set.maxRows} dòng nên {{me}} chưa đọc; chia nhỏ giúp {{me}} nhé.`, `${name}: longer than ${set.maxRows} rows, so {{me}} did not read it. Please split it.`);
  for (const a of files) {
    const name = clean(a.name ?? "tệp");
    const ext = extOf(a);
    if (!["csv", "tsv", "txt", "xlsx", "xlsm"].includes(ext)) {
      const excel = ["xls", "ods"].includes(ext);
      out.notes.push(note(
        `${name}: {{me}} chưa đọc được ${excel ? "file Excel kiểu cũ" : "bảng kết quả từ loại tệp này"}; {{me}} đọc ảnh chụp, bảng dán vào tin nhắn, file Excel .xlsx và CSV. Lưu lại thành .xlsx hoặc chụp ảnh giúp {{me}} nhé.`,
        `${name}: {{me}} cannot read ${excel ? "old Excel files" : "results from this kind of file"} yet; I read pictures, tables pasted into a message, .xlsx Excel files and CSV. Please save it as .xlsx or send a picture.`,
      ));
      continue;
    }
    if (a.size !== undefined && a.size > set.maxFileKb * 1024) {
      out.notes.push(tooBig(name));
      continue;
    }
    try {
      const f = await ctx.media.get(a);
      if (f.bytes > set.maxFileKb * 1024) {
        out.notes.push(tooBig(name));
        continue;
      }
      const bytes = await readFile(f.path);
      const book = spreadsheet(bytes);
      if (book !== undefined) {
        if (book.length === 0) out.notes.push(note(`${name}: file không có dòng nào.`, `${name}: the file has no rows.`));
        for (const s of book) {
          const label = book.length > 1 ? `${name}, ${clean(s.name)}` : name;
          if (s.rows.length > set.maxRows + 1) out.notes.push(tooLong(label));
          else out.blocks.push({ kind: "table", table: s.rows, label });
        }
        continue;
      }
      if (ext.startsWith("xls")) {
        out.notes.push(note(`${name}: file Excel này hỏng hoặc có mật khẩu nên {{me}} chưa mở được; lưu lại rồi gửi giúp {{me}} nhé.`, `${name}: this Excel file is damaged or has a password, so {{me}} could not open it. Please save it again and send it.`));
        continue;
      }
      const raw = bytes.toString("utf8").replace(/^\uFEFF/u, "");
      if (raw.includes("\u0000")) {
        out.notes.push(note(`${name}: không phải văn bản CSV nên {{me}} chưa đọc.`, `${name}: it is not a CSV text file, so {{me}} did not read it.`));
        continue;
      }
      const table = splitTable(raw);
      if (table.length > set.maxRows + 1) out.notes.push(tooLong(name));
      else out.blocks.push({ kind: "table", table, label: name });
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      out.notes.push(notLoaded(name));
    }
  }
  if (tableLike(text)) {
    const table = splitTable(text.slice(0, set.maxPasteChars));
    if (text.length > set.maxPasteChars || table.length > set.maxRows + 1) out.notes.push(tooLong(PASTED));
    else out.blocks.push({ kind: "table", table, label: PASTED });
  }
  return out;
}

// --- which class -----------------------------------------------------------------------------------------------------------------

const activeClassIds = (ctx: Ctx): string[] => ctx.pack.classes.list({ status: "active" }).map((c) => c.id);

/** The one class whose code the words name ("B1.9"); none, or two, say nothing. */
function classIn(ctx: Ctx, text: string): string | undefined {
  const t = foldVi(text);
  const found = activeClassIds(ctx).filter((id) => new RegExp(`(?<![a-z0-9.])${id.toLowerCase().replace(/[.]/gu, "\\.")}(?![a-z0-9])`, "u").test(t));
  return found.length === 1 ? found[0] : undefined;
}

const sameClass = (ctx: Ctx, id: string | null | undefined): string | undefined => (id ? activeClassIds(ctx).find((c) => foldVi(c) === foldVi(id)) : undefined);

/**
 * The child a line of a site's list means: by their own full name, else by a name a colleague said is theirs ("Thanh Mai trên K12 là Lê
 * Na"), else by the end of a name only one child has.
 */
function childOf(ctx: Ctx, classId: string, name: string): ReturnType<typeof resolveName> {
  const roster = ctx.pack.students.list(classId);
  const plain = (s: string): string => clean(s).normalize("NFC").toLowerCase();
  const told = roster.some((s) => plain(s.name) === plain(name)) ? [] : ctx.pack.notebook.nicknamed(classId, name, { byStaff: true });
  const student = told.length === 1 ? roster.find((s) => s.id === told[0]) : undefined;
  return student !== undefined ? { ok: true, student } : resolveName(name, roster);
}

/** The class most of the names belong to: at least half of the lines and clearly more than any other class. */
function classOfNames(ctx: Ctx, names: string[]): string | undefined {
  if (names.length === 0) return undefined;
  const scores = activeClassIds(ctx)
    .map((id) => ({ id, n: names.filter((x) => childOf(ctx, id, x).ok).length }))
    .sort((a, b) => b.n - a.n);
  const best = scores[0];
  if (!best || best.n < 1 || best.n * 2 < names.length || (scores[1] !== undefined && scores[1].n >= best.n)) return undefined;
  return best.id;
}

/** A list of results has a column of names, or names a student of some class. */
const isList = (ctx: Ctx, table: readonly (readonly string[])[]): boolean => {
  const rosters = activeClassIds(ctx).map((id) => ctx.pack.students.list(id));
  if (table.slice(0, 5).some((r) => r.some((c) => /^(?:ho (?:va )?ten|ten|(?:full |student )?name)(?: hoc (?:sinh|vien))?$/u.test(foldVi(c).trim())))) return true;
  return table.some((r) => r.some((c) => c.trim() !== "" && c.length <= 60 && rosters.some((x) => resolveName(c, x).ok)));
};

// --- applying one list -----------------------------------------------------------------------------------------------------------

const sameMark = (a: Score, b: Pick<Score, "correct" | "assigned" | "value">): boolean => a.correct === b.correct && a.assigned === b.assigned && a.value === b.value;

/** What the conversation read in the same picture: whose mark it is, by the class list. */
export type SecondReading = { studentId: string; value?: number | undefined; correct?: number | undefined };

/** `at`: when the list came, if that was not now. `kinds`: the kinds of work it shows, where its lines do not say it. */
type ListIn = { classId: string; source: ImportSource; week: string; rows: ImportRow[]; by: string; saysWhole: boolean; at?: Date; kinds?: AssignmentKind[] | undefined; read?: SecondReading[] | undefined };

const figureOf = (r: ImportRow): number | undefined => r.k12?.correct ?? r.web?.shadowing ?? r.web?.summary;

/**
 * A picture is read twice, for the conversation and here. A name this reading got wrong is the child whom the other one names with the very same
 * mark, when that child has no line of their own and nobody else fits.
 */
function otherReading(ctx: Ctx, o: ListIn): (row: ImportRow) => string | undefined {
  const strange: ImportRow[] = [];
  const here = new Set<string>();
  for (const r of o.rows) {
    const c = childOf(ctx, o.classId, r.name);
    if (c.ok) here.add(c.student.id);
    else if (c.options.length <= 1) strange.push(r);
  }
  return (row) => {
    const mark = figureOf(row);
    if (mark === undefined || strange.filter((r) => figureOf(r) === mark).length !== 1) return undefined;
    const fits = [...new Set((o.read ?? []).filter((x) => !here.has(x.studentId) && (x.correct ?? x.value) === mark).map((x) => x.studentId))];
    return fits.length === 1 ? fits[0] : undefined;
  };
}

/**
 * K12's count of exercises done. A mark the child has stays, with what is missing beside it; without one the count is kept, in place of
 * an earlier count.
 */
function keepCount(ctx: Ctx, at: Pick<Score, "classId" | "isoWeek" | "studentId" | "kind" | "assignmentId">, marks: readonly Score[], lacks: number): void {
  const own = marks.filter((s) => s.studentId === at.studentId && s.kind === at.kind && (s.source !== "import" || (s.assigned ?? 0) >= K12_QUESTIONS_MIN));
  if (own.some((s) => s.source === "gv" || s.source === "ta")) return;
  const mark = own.at(-1);
  const score: Score = mark !== undefined ? { ...mark } : { ...at, source: "import", ...(lacks > 0 ? {} : { level: K12_DONE }) };
  if (lacks > 0) score.remark = `thiếu ${lacks} bài`;
  else delete score.remark;
  ctx.pack.scores.record(score);
}

/**
 * Stores the lines of one class's list that are clear, and says what it did with the rest. Never stored: a line that is unsure, a
 * name the class list cannot place or that fits two children, a hand-in after the week closed. A list without hand-in times (K12's
 * own has none) counts as it stands. A mark a teacher typed stays.
 */
function applyList(ctx: Ctx, o: ListIn): Bi {
  const set = settingsOf(ctx);
  const roster = ctx.pack.students.list(o.classId);
  const label = SOURCE_LABEL[o.source];
  const { from, to } = rangeOf(o.week);
  const seen = new Set<string>();
  const unplaced: string[] = [];
  const strangers: string[] = [];
  const placed = new Map<string, ImportRow>();
  const conflicted = new Set<string>();
  const undone = new Set<string>();
  const tooLate = new Set<string>();
  const nameOf = (id: string): string => clean(roster.find((s) => s.id === id)?.name ?? "");
  const marks = ctx.pack.scores.forWeek(o.classId, o.week);
  const assignments = ctx.pack.weeks.assignments(o.classId, o.week);
  const lateCounts = ctx.pack.submissions.weekTimes(o.classId).lateCounts === true;
  /** The kinds of work it shows. A page of the web has one: a mark for the other is no sign that this one was done. Without a mark it is of the only kind the class had. */
  const all = KINDS_OF[o.source];
  const shown = all.filter((k) => k === "k12" || o.rows.some((r) => r.web?.[k as WebKind] !== undefined));
  const had = all.filter((k) => assignments.some((a) => a.kind === k));
  const kinds = shown.length > 0 ? shown : (o.kinds ?? (had.length === 1 ? had : []));
  const kindsHere = kinds.length > 0 ? kinds : all;
  const twin = otherReading(ctx, o);
  const twins: Bi[] = [];
  /** Done by a colleague's word ("bạn làm bằng tài khoản khác"): the list need not show it. */
  const told = new Set(ctx.pack.submissions.forWeek(o.classId, o.week).filter((s) => isToldOnly(s) && assignments.some((a) => a.id === s.assignmentId && a.kind === "k12")).map((s) => s.studentId));
  const keep = ctx.db.prepare("INSERT INTO f_results_import_unplaced (class_id, iso_week, source, name, row_json, sent_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const forget = ctx.db.prepare("DELETE FROM f_results_import_unplaced WHERE class_id = ? AND iso_week = ? AND source = ? AND name = ?");
  let late = 0;
  for (const row of o.rows) {
    const name = clean(row.name);
    // The newest list counts: a line kept from an earlier one never comes after it.
    forget.run(o.classId, o.week, o.source, foldVi(row.name));
    const own = childOf(ctx, o.classId, row.name);
    const same = own.ok || own.options.length > 1 ? undefined : roster.find((s) => s.id === twin(row));
    const r = same === undefined ? own : { ok: true as const, student: same };
    if (same !== undefined) twins.push({ vi: `“${name}” trong ảnh {{me}} hiểu là ${clean(same.name)}.`, en: `I take “${name}” in the picture to be ${clean(same.name)}.` });
    if (row.unsure !== undefined && (r.ok || r.options.length > 1)) {
      unplaced.push(`${name} (${row.unsure})`);
      continue;
    }
    const verdict = row.handedIn === undefined ? undefined : timeVerdict(row.handedIn, o.week, set.closesAt);
    const v = verdict === "late" && lateCounts ? undefined : verdict;
    if (!r.ok) {
      if (r.options.length > 1) unplaced.push(`${name} (trùng tên ${r.options.length} bạn)`);
      else strangers.push(name);
      const line = { ...row };
      delete line.handedIn;
      if (row.unsure === undefined && v !== "late" && v !== "vague") keep.run(o.classId, o.week, o.source, foldVi(row.name), JSON.stringify({ ...line, kinds } satisfies KeptLine), o.by, ctx.clock.now().toISOString());
      continue;
    }
    const id = r.student.id;
    if (row.k12 === undefined && row.web === undefined && (row.tasks === undefined || (told.has(id) && row.tasks.done < row.tasks.given))) {
      seen.add(id);
      if (!told.has(id) && !marks.some((s) => s.studentId === id && kindsHere.includes(s.kind) && !onlyLacks(s))) undone.add(id);
      continue;
    }
    if (v !== undefined) {
      if (v === "late") {
        late++;
        seen.add(id);
        tooLate.add(id);
        continue;
      }
      if (v === "vague") {
        unplaced.push(`${name} (chỉ có ngày nộp, không rõ trước hay sau ${set.closesAt})`);
        continue;
      }
    }
    const before = placed.get(id);
    if (before) {
      if (JSON.stringify([before.k12, before.web, before.tasks]) !== JSON.stringify([row.k12, row.web, row.tasks])) {
        conflicted.add(id);
        unplaced.push(`${name} (hai dòng khác nhau)`);
      }
      continue;
    }
    placed.set(id, row);
  }
  for (const id of conflicted) placed.delete(id);
  let kept = 0;
  let stored = 0;
  let finished: number | undefined;
  const short: string[] = [];
  const only = (kind: AssignmentKind): Pick<Score, "assignmentId"> => {
    const [a, ...more] = assignments.filter((x) => x.kind === kind);
    return a !== undefined && more.length === 0 ? { assignmentId: a.id } : {};
  };
  for (const [id, row] of placed) {
    seen.add(id);
    if (row.tasks !== undefined) {
      const lacks = row.tasks.given - row.tasks.done;
      keepCount(ctx, { classId: o.classId, isoWeek: o.week, studentId: id, kind: "k12", ...only("k12") }, marks, lacks);
      finished = (finished ?? 0) + (lacks > 0 ? 0 : 1);
      if (lacks > 0) short.push(`${nameOf(id)} (${lacks} bài)`);
      continue;
    }
    const kinds: { kind: "k12" | WebKind; mark: Pick<Score, "correct" | "assigned" | "value"> }[] = [
      ...(row.k12 ? [{ kind: "k12" as const, mark: { correct: row.k12.correct, assigned: row.k12.assigned } }] : []),
      ...(["shadowing", "summary"] as WebKind[]).flatMap((k) => (row.web?.[k] !== undefined ? [{ kind: k, mark: { value: row.web[k] } }] : [])),
    ];
    let wrote = false;
    for (const k of kinds) {
      if (marks.some((s) => s.studentId === id && s.kind === k.kind && (s.source === "gv" || s.source === "ta") && !sameMark(s, k.mark))) {
        kept++;
        continue;
      }
      ctx.pack.scores.record({ classId: o.classId, isoWeek: o.week, studentId: id, kind: k.kind, ...only(k.kind), ...k.mark, source: "import" });
      wrote = true;
    }
    if (wrote) stored++;
  }
  const prev = ctx.pack.imports.of(o.classId, o.week, o.source);
  // Who is on the list without a result, with what earlier lists of the week said: the newest one counts for each child.
  const results = ctx.pack.scores.forWeek(o.classId, o.week);
  const none: NoResult = {};
  for (const k of all) {
    const before = prev?.none === undefined ? roster.filter((s) => !results.some((m) => m.studentId === s.id && m.kind === k) && toldBySite(ctx.pack, o.classId, o.week, k)(s.id) !== undefined).map((s) => s.id) : (prev.none[k] ?? []);
    const without = new Set(before);
    if (kinds.includes(k)) {
      for (const [id, row] of placed) if (k === "k12" || row.web?.[k as WebKind] !== undefined) without.delete(id);
      else without.add(id);
      for (const id of [...undone, ...tooLate]) without.add(id);
    }
    if (without.size > 0 || kinds.includes(k)) none[k] = [...without];
  }
  const known = (id: string): boolean => seen.has(id) || told.has(id) || kinds.some((k) => none[k]?.includes(id) === true) || results.some((m) => m.studentId === id && kindsHere.includes(m.kind));
  const missing = roster.filter((s) => !known(s.id));
  const saidWhole = o.saysWhole && unplaced.length + strangers.length === 0;
  if (saidWhole) for (const k of kinds) none[k] = [...(none[k] ?? []), ...missing.map((s) => s.id)];
  const whole = missing.length === 0 || saidWhole;
  const sentNow = new Set(o.rows.map((r) => foldVi(r.name)));
  const unplacedNames = [...new Set([...(prev?.unplaced ?? []).filter((n) => !sentNow.has(foldVi(n))), ...strangers, ...unplaced.map((u) => u.replace(/ \([^)]*\)$/u, ""))])];
  ctx.pack.imports.record({ classId: o.classId, isoWeek: o.week, source: o.source, by: o.by, rows: roster.length - missing.length, unplaced: unplacedNames, late: Math.max(prev?.late ?? 0, late), complete: whole, none, ...(o.at === undefined ? {} : { at: o.at }) });
  const parts: Bi[] = [];
  if (finished !== undefined) parts.push({ vi: `ghi ${finished} bạn đã hoàn thành.`, en: `recorded ${finished} who did everything.` });
  else parts.push({ vi: `ghi ${stored} bạn.`, en: `recorded ${stored} ${stored === 1 ? "child" : "children"}.` });
  if (short.length > 0) parts.push({ vi: `Còn thiếu bài: ${some(short)}.`, en: `Not everything yet: ${some(short)}.` });
  if (undone.size > 0) parts.push({ vi: `${o.source === "k12" ? "Chưa làm" : "Chưa nộp"}: ${some([...undone].map(nameOf))}.`, en: `Not done: ${some([...undone].map(nameOf))}.` });
  if (late > 0) parts.push({ vi: `Bỏ ${late} dòng nộp sau ${set.closesAt} Chủ nhật.`, en: `Left out ${late} ${late === 1 ? "line" : "lines"} handed in after ${set.closesAt} on Sunday.` });
  if (kept > 0) parts.push({ vi: `Giữ điểm giáo viên đã nhập của ${kept} bạn.`, en: `Kept the marks a teacher typed for ${kept} ${kept === 1 ? "child" : "children"}.` });
  parts.push(...twins);
  if (unplaced.length > 0) parts.push({ vi: `Chưa ghi được: ${some(unplaced)}.`, en: `Not recorded: ${some(unplaced)}.` });
  if (strangers.length > 0) {
    parts.push({
      vi: `Tên không có trong danh sách lớp: ${some(strangers)}. Có bạn nào trong lớp dùng tên khác thì nói {{me}} biết, {{me}} ghi thêm ngay.`,
      en: `Names not on the class list: ${some(strangers)}. If one of them is a child of the class under another name, tell me and I add the result at once.`,
    });
  }
  if (whole) parts.push({ vi: "Danh sách đủ cả lớp.", en: "The list covers the whole class." });
  else if (missing.length > 0) parts.push({ vi: `Chưa thấy: ${some(missing.map((s) => clean(s.name)))}.`, en: `Not on the list yet: ${some(missing.map((s) => clean(s.name)))}.` });
  return { vi: `${o.classId}, ${label.vi}, tuần ${from}–${to}: ${parts.map((x) => x.vi).join(" ")}`, en: `${o.classId}, ${label.en}, week ${from}–${to}: ${parts.map((x) => x.en).join(" ")}` };
}

/**
 * Takes back the last list of a class from one site, recorded by mistake: its marks and all that was kept of it. The site is asked for again as
 * long as the asking lasts, unless other classes' lists came. `missing`: the classes whose list he still has not got.
 */
export function dropList(ctx: Ctx, classId: string, source: ImportSource): { from: string; to: string; children: number; missing: string[] } | undefined {
  const now = ctx.clock.now();
  const last = ctx.pack.imports.latest(classId, source);
  if (last === undefined || now.getTime() - last.at.getTime() > KEEP_MS) return undefined;
  const week = last.isoWeek;
  const children = ctx.pack.scores.dropImported(classId, week, KINDS_OF[source]).length;
  ctx.pack.imports.forget(classId, week, source);
  ctx.db.prepare("DELETE FROM f_results_import_unplaced WHERE class_id = ? AND iso_week = ? AND source = ?").run(classId, week, source);
  const a = ctx.db
    .prepare("SELECT * FROM f_results_import_asks WHERE iso_week = ? AND (',' || asked_sources || ',') LIKE ? ORDER BY started_at DESC LIMIT 1")
    .get(week, `%,${source},%`) as AskRow | undefined;
  if (a !== undefined && !answered(ctx, a, source) && now.getTime() - new Date(a.started_at).getTime() < settingsOf(ctx).giveUpMinutes * MIN) {
    const open = [...new Set([...sourcesOf(a.open_sources), source])];
    ctx.db.prepare("UPDATE f_results_import_asks SET open_sources = ?, last_at = ?, state = 'open' WHERE key = ?").run(open.join(","), now.toISOString(), a.key);
  }
  return { ...rangeOf(week), children, missing: [...new Set([classId, ...(a === undefined ? [] : listless(ctx, a, source))])] };
}

/** A line as it is kept until he knows who it is. `kinds`: what the list was of. */
type KeptLine = ImportRow & { kinds?: AssignmentKind[] };

/** A line whose name he did not know counts once he was told who it is ("Lê Na trên K12 là Thanh Mai"), or the child is on the class's list. */
function placeLines(ctx: Ctx): void {
  ctx.db.prepare("DELETE FROM f_results_import_unplaced WHERE at < ?").run(new Date(ctx.clock.now().getTime() - KEEP_MS).toISOString());
  const lines = ctx.db.prepare("SELECT * FROM f_results_import_unplaced").all() as { class_id: string; iso_week: string; source: ImportSource; row_json: string; sent_by: string }[];
  for (const l of lines) {
    const { kinds, ...row } = JSON.parse(l.row_json) as KeptLine;
    if (!childOf(ctx, l.class_id, row.name).ok) continue;
    const at = ctx.pack.imports.of(l.class_id, l.iso_week, l.source)?.at;
    applyList(ctx, { classId: l.class_id, source: l.source, week: l.iso_week, rows: [row], by: l.sent_by, saysWhole: false, kinds, ...(at === undefined ? {} : { at }) });
  }
}

// --- the tick: reading what arrived ----------------------------------------------------------------------------------------------

type InboxRow = { msg_id: string; thread_id: string; sender_id: string; text: string; attachments_json: string; at: string; state: string; hint_source: string | null };

const expecting = (ctx: Ctx): boolean =>
  ctx.db.prepare("SELECT 1 FROM f_results_import_asks WHERE started_at >= ? LIMIT 1").get(new Date(ctx.clock.now().getTime() - EXPECT_DAYS * DAY).toISOString()) !== undefined;

/** What a list came with: the site and the class as far as the words say them, the words themselves, and who sent it. `week`: the one the sender named. */
type Sent = { hint: ImportSource | undefined; classId: string | undefined; words: string; by: string; saysWhole: boolean; week?: string | undefined; read?: SecondReading[] | undefined };

/** Records one list, or says why not; `week`: the one it was recorded for. Undefined: nothing tells whether it is K12's or the web's. */
function record(ctx: Ctx, b: Block, o: Sent): { said: Bi; week?: string } | undefined {
  // Which source: the figures of a page, the words, what the page or the table looks like, then the one thing Vinh is waiting for.
  const looks = b.kind === "page" ? (b.page.source ?? undefined) : readTable(b.table, weekFor(ctx, "k12")).source;
  const source = (b.kind === "page" ? siteOf(b.page) : undefined) ?? o.hint ?? looks ?? onlyOpenSource(ctx);
  if (source === undefined) return undefined;
  const week = o.week ?? weekFor(ctx, source);
  // Of another week than he asked for: it says nothing of this one, and he goes on waiting.
  const said = weekSaid(b, o.words, week);
  if (said !== undefined && said !== week) {
    const [is, wanted] = [rangeOf(said), rangeOf(week)];
    return { said: note(
      `${b.label}: đây là kết quả tuần ${is.from}–${is.to}, {{me}} đang cần tuần ${wanted.from}–${wanted.to} nên chưa ghi gì.`,
      `${b.label}: this is about the week ${is.from}–${is.to} and I need ${wanted.from}–${wanted.to}, so I recorded nothing.`,
    ) };
  }
  const rows = b.kind === "page" ? rowsOfPage(b.page, source, week) : readTable(b.table, week, source).rows;
  if (rows.length === 0) return { said: note(`${b.label}: {{me}} không thấy dòng kết quả nào nên chưa ghi gì.`, `${b.label}: {{me}} saw no result lines, so I recorded nothing.`) };
  if (b.kind === "page" && rows.every((r) => r.unsure !== undefined)) {
    const fields = [...new Set(b.page.rows.flatMap((r) => Object.entries(r).flatMap(([k, v]) => (v == null || v === false ? [] : [k]))))];
    ctx.log.warn({ source, fields, why: rows[0]?.unsure }, "no line of a result picture could be used");
  }
  const classId = o.classId ?? sameClass(ctx, b.kind === "page" ? b.page.classId : undefined) ?? classOfNames(ctx, rows.map((r) => r.name));
  if (classId === undefined || ctx.pack.students.list(classId).length === 0) {
    return { said: note(
      `${b.label}: {{me}} không nhận ra bảng này của lớp nào (tên trong bảng không khớp rõ với lớp nào) nên chưa ghi gì. Ghi thêm mã lớp, ví dụ "B1.9", rồi gửi lại giúp {{me}} nhé.`,
      `${b.label}: {{me}} cannot tell which class this list is for (the names do not clearly match one class), so I recorded nothing. Please add the class code, for example "B1.9", and send it again.`,
    ) };
  }
  if (!maySendFor(ctx, o.by, classId)) return { said: note(`${b.label}: người gửi không có quyền gửi kết quả của lớp ${classId} nên {{me}} chưa ghi gì.`, `${b.label}: the sender may not send results for class ${classId}, so {{me}} recorded nothing.`) };
  return { said: applyList(ctx, { classId, source, week, rows, by: o.by, saysWhole: o.saysWhole, read: o.read }), week };
}

/**
 * A list of results a colleague shows him in another chat, such as the class's teachers' group: read and recorded like one sent to the operations
 * group. Undefined when what was shown is no such list, most of its names are not of this class, or it cannot be read now.
 */
export async function takeShown(ctx: Ctx, o: { classId: string; source: ImportSource; week?: string | undefined; items: AttachmentRef[]; words: string; by: string; read?: SecondReading[] }): Promise<{ said: Bi[]; week?: string } | undefined> {
  const { blocks } = await gather(ctx, "", o.items, o.source);
  const itsOwn = blocks.filter((b) => {
    const lines = b.kind === "page" ? b.page.rows : readTable(b.table, o.week ?? weekFor(ctx, o.source), o.source).rows;
    return lines.filter((r) => childOf(ctx, o.classId, r.name).ok).length * 2 >= lines.length;
  });
  const done = itsOwn.flatMap((b) => record(ctx, b, { ...o, hint: o.source, saysWhole: false }) ?? []);
  const week = done.findLast((d) => d.week !== undefined)?.week;
  return done.length === 0 ? undefined : { said: done.map((d) => d.said), ...(week === undefined ? {} : { week }) };
}

/** Reads one message and answers it in the operations group. */
async function readMessage(ctx: Ctx, row: InboxRow): Promise<string> {
  const text = row.text;
  const items = JSON.parse(row.attachments_json) as AttachmentRef[];
  const words = `${text} ${items.map((a) => a.name ?? "").join(" ")}`;
  const hint = sourcesOf(row.hint_source ?? "")[0] ?? sourceIn(words);
  const hintClass = classIn(ctx, words);
  const saysWhole = /(?<![a-z])(du ca lop|ca lop|day du|het lop|toan bo)(?![a-z])/u.test(foldVi(text));
  // A picture nobody asked for, with no word saying what it is, is none of Vinh's business.
  if (hint === undefined && hintClass === undefined && !expecting(ctx) && items.every((a) => a.kind === "photo")) return "ignored";
  const got = await gather(ctx, text, items, hint);
  const lines: Bi[] = [...got.notes];
  let needsSource = false;
  for (const b of got.blocks) {
    // Words in lines ("1. ...", "2. ...") cut like a table but name nobody: something said, which the conversation answers.
    if (b.kind === "table" && b.label === PASTED && !isList(ctx, b.table)) continue;
    const said = record(ctx, b, { hint, classId: hintClass, words, by: row.sender_id, saysWhole });
    if (said === undefined) needsSource = true;
    else lines.push(said.said);
  }
  // Pages sent one after the other: what is still missing is said after the last of them.
  if (allRead(ctx)) lines.push(...closeAsks(ctx));
  if (lines.length > 0) say(ctx, `report:${row.msg_id}:${row.hint_source ?? "-"}`, "report", { lines });
  if (needsSource) {
    say(ctx, `which:${row.msg_id}`, "which-source", {});
    return "waiting";
  }
  return lines.length > 0 ? "read" : "empty";
}

/** No message is left to read. */
const allRead = (ctx: Ctx): boolean => ctx.db.prepare("SELECT 1 FROM f_results_import_inbox WHERE state = 'open' LIMIT 1").get() === undefined;

/** Reads the messages waiting, oldest first. Claimed first: a crash never reads one twice (prefer loss over a duplicate). */
async function processInbox(ctx: Ctx): Promise<void> {
  const now = ctx.clock.now();
  ctx.db.prepare("UPDATE f_results_import_inbox SET state = 'done', outcome = 'interrupted' WHERE state = 'working' AND worked_at < ?").run(new Date(now.getTime() - INTERRUPTED_MS).toISOString());
  for (const row of ctx.db.prepare("SELECT * FROM f_results_import_inbox WHERE state = 'open' ORDER BY at, rowid").all() as InboxRow[]) {
    const claimed = ctx.db.prepare("UPDATE f_results_import_inbox SET state = 'working', worked_at = ? WHERE msg_id = ? AND state = 'open'").run(now.toISOString(), row.msg_id).changes;
    if (claimed === 0) continue;
    let outcome: string;
    try {
      outcome = await readMessage(ctx, row);
    } catch (err) {
      ctx.log.error({ err: msgOf(err), msg: row.msg_id }, "results not read");
      outcome = "failed";
    }
    ctx.db.prepare("UPDATE f_results_import_inbox SET state = ?, outcome = ? WHERE msg_id = ?").run(outcome === "waiting" ? "waiting" : "done", outcome, row.msg_id);
  }
  // A last page that could not be read does not keep the reminders going after the lists that were.
  if (allRead(ctx)) closeAsks(ctx);
}

/** Every minute: what staff sent, the fixed asks, and the reminders. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off" || controlGroup(ctx) === undefined) return;
  try {
    await processInbox(ctx);
    placeLines(ctx);
    startAsks(ctx);
    remind(ctx);
  } catch (err) {
    ctx.log.error({ err: msgOf(err) }, "results import tick failed");
  }
}
