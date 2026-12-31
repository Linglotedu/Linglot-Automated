import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { foldVi, MediaError, type AttachmentRef, type FeatureCtx, type IncomingEvent } from "@linglot/core";
import { msgOf } from "./common.js";
import { addDays } from "./domain/calendar.js";
import type { ClassRecord } from "./domain/classes.js";
import { buildTable, isStatKind, STAT_NAMES, type Cell, type FileWeek, type StatKind, type StatsTable } from "./domain/stats-table.js";
import { missingFor, weekClosesAt } from "./domain/submissions.js";
import { mondayOfIsoWeek } from "./domain/weeks.js";
import { resolveName } from "./matching.js";
import { tableDocx } from "./media/table-docx.js";
import { renderTable, type TableModel } from "./media/table-image.js";
import type { LinglotServices } from "./services.js";
import { statsTab, type StatsTabDeps, type StatsWritten } from "./sheets/stats-tab.js";

/* What the Friday table and the Monday table share: the week's data, the picture and the Word file, and seeing that a person posted a table. */

type Ctx = FeatureCtx<LinglotServices>;

export const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
/** The dates of a week as both tables write them. */
export const spanOf = (week: string): { from: string; to: string } => ({ from: ddmmOf(mondayOfIsoWeek(week)), to: ddmmOf(addDays(mondayOfIsoWeek(week), 6)) });
const depsOf = (ctx: Ctx, classId: string): StatsTabDeps => ({ sheets: ctx.pack.sheets, roster: ctx.pack.students.list(classId), now: ctx.clock.now() });

/** Asks the homework site once more, and reads what people wrote about a week in the class's file; from then on their marks, and what they say is handed in, count as theirs. Undefined when it cannot be read now, and the log says so. */
export async function readStats(ctx: Ctx, classId: string, week: string): Promise<FileWeek | undefined> {
  await ctx.pack.site.refresh();
  const planned = ctx.pack.weeks.assignments(classId, week).map((a) => a.kind).filter(isStatKind);
  let file: FileWeek | undefined;
  try {
    file = await statsTab.read(depsOf(ctx, classId), classId, week, planned);
  } catch (err) {
    ctx.log.warn({ classId, week, err: msgOf(err) }, "the class's statistics tab could not be read");
  }
  if (file) {
    keepMarks(ctx, classId, week, file);
    keepHandedIn(ctx, classId, week, file);
  }
  return file;
}

/** The week's table of a class, with what people wrote in its file; without it when it cannot be read now. */
export async function loadTable(ctx: Ctx, classId: string, week: string, o: { final: boolean; kinds: Partial<Record<StatKind, boolean>>; staffOnly?: boolean }): Promise<StatsTable | undefined> {
  const file = await readStats(ctx, classId, week);
  const table = buildTable(ctx.pack, classId, week, ctx.clock.now(), { ...o, file });
  if (table?.columns.includes("workbook") === true && !ctx.pack.site.fresh() && ctx.pack.weeks.assignments(classId, week).some((a) => a.site !== undefined)) {
    table.notes.push({ vi: "Trang bài tập đang không trả lời {{me}}, nên cột Workbook có thể thiếu bài mới nộp.", en: "The homework site is not answering me, so the Workbook column may lack what was handed in lately." });
  }
  return table;
}

/** Who a mark read from the file is recorded as. */
const FROM_FILE = "file";

/**
 * Marks teachers typed into the file count as theirs everywhere (what families ask about, the risk flags). One entered in
 * another way by a person is left alone: nobody can say which is newer, and the table shows the file's.
 */
function keepMarks(ctx: Ctx, classId: string, week: string, file: FileWeek): void {
  const scores = ctx.pack.scores.forWeek(classId, week);
  const set = ctx.pack.weeks.assignments(classId, week);
  for (const [studentId, cells] of file.cells) {
    for (const [kind, w] of Object.entries(cells) as [StatKind, NonNullable<(typeof cells)[StatKind]>][]) {
      if (w.state !== "mark" && w.state !== "done") continue;
      if (w.state === "done" && (w.value !== undefined || !["notebook", "workbook_fix", "writing_fix"].includes(kind))) continue;
      const byPerson = scores.filter((s) => s.studentId === studentId && s.kind === kind && s.source !== "bot" && s.source !== "screenshot");
      if (byPerson.some((s) => s.reviewedBy !== FROM_FILE)) continue;
      const pieces = set.filter((a) => a.kind === kind);
      const level = w.level ?? (w.state === "done" ? w.text : undefined);
      ctx.pack.scores.record({
        classId, isoWeek: week, studentId, kind, source: "gv", reviewedBy: FROM_FILE,
        ...(pieces.length === 1 && pieces[0] ? { assignmentId: pieces[0].id } : {}),
        ...(w.value === undefined ? {} : { value: w.value }), ...(level === undefined ? {} : { level }), ...(w.k12 ?? {}),
        ...(w.lacks === undefined ? {} : { remark: `thiếu ${w.lacks} bài` }),
      });
    }
  }
}

/** Work a teacher wrote there as handed in is handed in, though it never reached Vinh: nobody is asked for it any more. When it came, the file does not say. */
function keepHandedIn(ctx: Ctx, classId: string, week: string, file: FileWeek): void {
  for (const m of missingFor(ctx.pack, classId, week, ctx.clock.now(), { upcoming: true })) {
    for (const { assignment: a } of [...m.items, ...m.claimed]) {
      if (isStatKind(a.kind) && file.cells.get(m.studentId)?.[a.kind]?.state === "done") ctx.pack.submissions.mark({ studentId: m.studentId, classId, isoWeek: week, assignmentId: a.id, onTime: true, by: FROM_FILE });
    }
  }
}

/** Writes the week's table into Vinh's own tab of the class's file. Never throws: the file is a copy. Undefined when Google could not be reached, "queued" when it refused: the caller has it written later. */
export async function writeTable(ctx: Ctx, cls: ClassRecord, week: string, table: StatsTable, final: boolean): Promise<StatsWritten | undefined> {
  if ((cls.sheetId ?? "") === "") return { state: "skipped", unclear: [] };
  try {
    return await statsTab.write(depsOf(ctx, cls.id), cls, week, table, { feature: ctx.feature, mode: ctx.pack.sheets.mode(ctx.feature, cls.id), final });
  } catch (err) {
    ctx.log.warn({ classId: cls.id, week, err: msgOf(err) }, "the week's results were not written into the class's file");
    return undefined;
  }
}

// --- the picture -------------------------------------------------------------------------------------------------------------------

const KEEP_MS = 30 * 86_400_000;

const plainName = (name: string): string => name.replace(/[^\w.-]+/gu, "_");
const drawnName = (name: string, classId: string, week: string): string => plainName(`${name}-${classId}-${week}`);

/** Keeps a drawn picture or a Word file until it is sent; those older than 30 days go. Returns its path. A file's name is what people see in the chat. */
export async function keepDrawn(ctx: Ctx, name: string, data: Buffer, ext: "png" | "docx" = "png"): Promise<string> {
  const dir = ctx.pack.drawnDir;
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${plainName(name)}.${ext}`);
  await writeFile(file, data);
  for (const old of await readdir(dir)) {
    const s = await stat(join(dir, old)).catch(() => undefined);
    if (s?.isFile() && ctx.clock.now().getTime() - s.mtimeMs > KEEP_MS) await rm(join(dir, old), { force: true });
  }
  return file;
}

/**
 * What was not handed in is in red letters, also where a teacher wrote "Thiếu" (red in their own sheets too); what lacks some pieces is in
 * orange. A mark has no colour, however low.
 */
const inkOf = (c: Cell): { ink?: "red" | "orange" | "soft" } =>
  c.state === "missing" || c.text === "Thiếu" ? { ink: "red" } : c.state === "partial" || c.lacks !== undefined ? { ink: "orange" } : c.text === "" ? { ink: "soft" } : {};

/** Why a cell has nothing in it: an empty one leaves people asking (the management, 28/12). In the class's file it stays empty, for a person to fill in. */
const whyEmpty = (c: Cell): string => (c.state === "none" ? "–" : c.owner !== undefined ? "Chưa có điểm" : c.unsure === true ? "Chưa rõ" : "Chưa đến hạn");

/** Keeps the tables as one Word file, `name` and the week's dates in its file name. Returns its path. */
export function keepWord(ctx: Ctx, name: string, week: string, tables: readonly TableModel[]): Promise<string> {
  const { from, to } = spanOf(week);
  const plain = name.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").replace(/Đ/gu, "D").replace(/[^A-Za-z0-9.]+/gu, "-");
  return keepDrawn(ctx, `${plain}-tuan-${from}-den-${to}`.replaceAll("/", "-"), tableDocx(tables), "docx");
}

/** A class's table as it is drawn or written into a Word file. */
export const modelOf = (t: Pick<StatsTable, "columns" | "rows">, o: { title: string; subtitle?: string }): TableModel => ({
  title: o.title, ...(o.subtitle === undefined ? {} : { subtitle: o.subtitle }),
  head: ["Họ và tên", ...t.columns.map((k) => STAT_NAMES[k].vi)],
  rows: t.rows.map((r) => [r.name, ...r.cells.map((c) => ({ text: c.text === "" ? whyEmpty(c) : c.text, ...inkOf(c) }))]),
});

/** Draws the table and keeps the picture until it is sent. Returns its path. */
export async function drawTable(ctx: Ctx, t: Pick<StatsTable, "columns" | "rows">, o: { classId: string; week: string; title: string; subtitle?: string; name: string }): Promise<string> {
  const png = await renderTable(modelOf(t, o));
  return keepDrawn(ctx, drawnName(o.name, o.classId, o.week), png);
}

/** What each student has in red ("Chưa nộp") in the week's table as it stands now, without what people wrote in the class's file. */
export function redIn(ctx: Ctx, classId: string, week: string): Map<string, StatKind[]> {
  const now = ctx.clock.now();
  const final = now.getTime() >= weekClosesAt(week, ctx.pack.submissions.weekTimes(classId)).getTime();
  const t = buildTable(ctx.pack, classId, week, now, { final, kinds: {}, staffOnly: true });
  return new Map((t?.rows ?? []).map((r) => [r.studentId, (t?.columns ?? []).filter((_, i) => r.cells[i]?.state === "missing")]));
}

/** A table he sent to whoever asked for it. */
export const SHOWN = "xem";
const SHOWN_LATELY_MS = 2 * 3_600_000;
const SHOWN_TWICE_MS = 15 * 60_000;

/**
 * When he sent this class's table of that week into this chat, if it is time to send it anew after a correction: within two hours, for people
 * correct what they have before them; not when he sent it twice in the last quarter of an hour, for corrections come one after another.
 */
export function shownAt(ctx: Ctx, threadId: string, classId: string, week: string): Date | undefined {
  const now = ctx.clock.now().getTime();
  const sent = ctx.db
    .prepare("SELECT sent_at AS at FROM outbox WHERE thread_id = ? AND sent_at >= ? AND instr(message_json, ?) > 0 ORDER BY sent_at DESC LIMIT 2")
    .all(threadId, new Date(now - SHOWN_LATELY_MS).toISOString(), `${drawnName(SHOWN, classId, week)}.png`) as { at: string }[];
  const [last, before] = sent.map((x) => new Date(x.at));
  return before !== undefined && now - before.getTime() < SHOWN_TWICE_MS ? undefined : last;
}

// --- a table somebody posted ---------------------------------------------------------------------------------------------------------

/** The active class whose main group (its 1-1 group for a 1-1 class) this was posted in by a staff member of the class. */
export function staffPostOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  return ctx.pack.people.isStaffOf(e.senderId, cls.id) ? cls : undefined;
}

export const PICTURE_PROMPT = "stats-picture";
const MAX_IMAGES = 4;
const pictureSchema = z.object({ isResults: z.boolean(), names: z.array(z.string().max(100)).max(40).nullish() });

/**
 * Whether the pictures show the class's table of homework results: the vision tier says it is one, and the names it reads are
 * students of this class. Undefined when nothing could be read (no download, no AI).
 */
export async function showsResults(ctx: Ctx, classId: string, refs: AttachmentRef[]): Promise<boolean | undefined> {
  const images: string[] = [];
  for (const a of refs.slice(0, MAX_IMAGES)) {
    try {
      const f = await ctx.media.get(a);
      if (f.mime.startsWith("image/")) images.push(f.path);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
    }
  }
  if (images.length === 0) return undefined;
  try {
    const got = await ctx.ai.extract(pictureSchema, { images, system: `Lớp / class: ${classId}` }, { tier: "look", feature: ctx.feature, prompt: PICTURE_PROMPT, background: true, effort: "none", maxTokens: 512 });
    const roster = ctx.pack.students.list(classId);
    const known = new Set((got.names ?? []).flatMap((n) => {
      const r = resolveName(n, roster);
      return r.ok ? [r.student.id] : [];
    }));
    return got.isResults && known.size >= Math.min(2, roster.length);
  } catch (err) {
    ctx.log.warn({ classId, err: msgOf(err) }, "a picture in the main group could not be read");
    return undefined;
  }
}

/** The words of a person who posts or speaks of the week's results. */
export const saysStats = (text: string): boolean => /\bthong ke\b|\btien do\b|\bket qua bai tap\b|\bweekly stats\b|\bhomework stats\b/u.test(foldVi(text));
