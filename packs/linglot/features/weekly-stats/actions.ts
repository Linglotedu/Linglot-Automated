import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { noClasses, notDone, staffTool } from "../../src/coping.js";
import { STAT_KINDS, STAT_NAMES } from "../../src/domain/stats-table.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { TableModel } from "../../src/media/table-image.js";
import { ddmmOf, keepWord, spanOf } from "../../src/stats.js";
import { applyEdit } from "./edits.js";
import { byPersonOf, FEATURE_ID, hhmm, markByPerson, pageAsOfNow, POST_ACTION, postFrom, postRound, roundOf, settingsOf, statsTimes, statsWeekAt, tableAsOfNow, writeWeek, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zWeek = z.string().regex(/^\d{4}-W\d{2}$/u);

// --- stats.post (started by the tick and by corrections) -------------------------------------------------------------------

const TOO_LATE: Bi = { vi: "Muộn quá rồi nên {{me}} không đăng bảng tuần trước nữa ạ. Nếu vẫn cần, {{you}} đăng lên nhóm chính giúp {{me}} nhé.", en: "It is too late to post last week's table. If it is still needed, please post it in the main group." };
const BY_PERSON: Bi = { vi: "Thống kê tuần này có người đăng trên nhóm chính rồi nên {{me}} không đăng nữa ạ.", en: "Somebody already posted this week's stats in the main group, so I am not posting them." };
const KEPT: Bi = { vi: "Thống kê tuần này đã đăng hoặc đã đóng rồi nên {{me}} không đổi gì ạ.", en: "This week's stats were already posted or closed, so I changed nothing." };
const DONE: Bi = { vi: "Dạ {{me}} đăng thống kê lên nhóm chính rồi ạ.", en: "I posted the stats in the main group." };

const postArgs = z.object({
  classId: zClassId,
  isoWeek: zWeek,
  nonce: z.string().min(1).max(10),
  /** The question the approvers read, with the words that go under the picture. */
  text: z.object({ vi: z.string(), en: z.string() }),
  threadIds: z.array(z.string()),
  zaloIds: z.array(z.string()),
});
type PostArgs = z.infer<typeof postArgs>;

/**
 * A yes to the class's table: it is for the version shown last. Before 11:00 the table waits for that time; after it, it is
 * posted at once, until 22:00. Nothing goes out when a person posted a table meanwhile.
 */
async function postRun(actx: ActionCtx, a: PostArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const round = roundOf(ctx, a.classId, a.isoWeek);
  if (!round) return biMessage(KEPT);
  if (actx.mode === "shadow") {
    const out = await postRound(ctx, round);
    return biMessage(out.ok ? { vi: "(Chế độ thử) Bảng và các tin nhắn chỉ lưu nháp.", en: "(Trial mode) The table and the messages were only kept as drafts." } : out.reason);
  }
  const set = settingsOf(ctx, a.classId);
  const t = statsTimes(set, a.isoWeek);
  const now = ctx.clock.now();
  if (now.getTime() >= t.until.getTime()) return biMessage(TOO_LATE);
  if (byPersonOf(ctx, a.classId, a.isoWeek) !== undefined) return biMessage(BY_PERSON);
  const by = actx.approvedBy ?? "bql";
  const changed = ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'approved', approved_by = ? WHERE class_id = ? AND iso_week = ? AND status = 'drafting'").run(by, a.classId, a.isoWeek).changes;
  if (changed === 0) return biMessage(KEPT);
  if (now.getTime() < t.postAt.getTime()) {
    return biMessage({ vi: `Dạ {{me}} nhận rồi ạ. ${set.postAt} {{me}} đăng thống kê lớp ${a.classId} lên nhóm chính.`, en: `Got it. I will post the stats of ${a.classId} in the main group at ${set.postAt}.` });
  }
  const out = await postRound(ctx, { ...round, status: "approved", approvedBy: by });
  return biMessage(out.ok ? DONE : out.reason);
}

/**
 * The table as it is shown before it goes out. Nobody has to answer: it is posted at its time (`mondayStep`). A "duyệt" from the
 * class's teachers, cô Hà or cô Hiền posts a late one at once, a "không" holds it back.
 */
export const postAction = defineAction({
  id: POST_ACTION,
  feature: FEATURE_ID,
  args: postArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  requiresApproval: (a) => ({ ...(a.threadIds.length > 0 ? { threadIds: a.threadIds } : {}), ...(a.zaloIds.length > 0 ? { zaloIds: a.zaloIds } : {}), role: "bql" }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}:${a.nonce}`,
  describeVi: (a) => a.text.vi,
  describeEn: (a) => a.text.en,
  run: postRun,
});

// --- stats.correct --------------------------------------------------------------------------------------------------------

const correctArgs = z.object({
  classId: zSaidClass,
  /** The student's name, word for word. */
  student: z.string().min(1).max(100),
  kind: z.enum(STAT_KINDS),
  /** The new value, word for word: "8,6", "95", "18/20", "Tốt, thiếu 1 bài", "đã nộp", "chưa nộp". */
  value: z.string().min(1).max(60),
  nonce,
});
type CorrectArgs = z.infer<typeof correctArgs>;

/** "sửa Workbook của An lớp B2.2 thành 8,6": a cell of the table waiting for approval; the new version is shown at once. */
export const correctAction = staffTool(defineAction({
  id: "stats.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Sửa một ô trong bảng thống kê bài tập tuần sắp đăng (điểm mới, chưa có trong bảng thì scores.enter) (thứ 2, trước 22:00): {{me}} làm bảng mới và gửi lại cho mọi người xem. Chỉ giáo viên, trợ giảng của lớp và ban quản lý. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; kind: workbook, summary (bài viết), shadowing, k12 (TAK12), notebook (vở ghi), workbook_fix (vở chữa Workbook) hoặc writing_fix (vở chữa bài viết); value: giá trị mới, nguyên văn (8,6; 95; 18/20; Tốt, thiếu 1 bài; đã nộp; chưa nộp).",
    en: "Corrects one cell of the weekly homework table about to be posted (a new score that is in no table: scores.enter) (Monday, before 22:00): I make the new table and show it again. The class's teachers and the management only. classId: a class code such as B2.2; student: the student's name, word for word; kind: workbook, summary (writing), shadowing, k12 (TAK12), notebook, workbook_fix (Workbook corrections) or writing_fix (writing corrections); value: the new value, word for word (8.6; 95; 18/20; Tốt, thiếu 1 bài; đã nộp; chưa nộp).",
  },
  examples: [
    { vi: "sửa TAK12 của An lớp B2.2 thành Tốt", en: "change An's TAK12 in B2.2 to Tốt" },
    { vi: "Workbook của Minh lớp B2.2 là 9,5 nhé", en: "Minh's workbook score in B2.2 is 9.5" },
  ],
  reach: "class",
  args: correctArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  // The correction only changes the draft; the approval of the new version is the one question asked.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `sửa ${STAT_NAMES[a.kind].vi} của ${a.student} lớp ${a.classId} thành ${a.value}`,
  describeEn: (a) => `change ${a.student}'s ${STAT_NAMES[a.kind].en} in ${a.classId} to ${a.value}`,
  run: async (actx, a: CorrectArgs) => {
    const ctx = needCtx(actx);
    const r = await applyEdit(ctx, a.classId, { what: "cell", kind: a.kind, student: a.student, value: a.value }, actx.mode === "shadow", byOf(actx.requester));
    return r.ok ? biMessage(r.text) : notDone(r.text, { why: r.why ?? "chưa sửa được bảng", ...(r.need !== undefined ? { need: r.need } : {}) });
  },
}));

// --- stats.seen -----------------------------------------------------------------------------------------------------------

const seenArgs = z.object({ classId: zSaidClass, nonce });

/** "thống kê B1.9 đăng rồi": a person says the week's table is in the main group (a picture Vinh could not read): he stops asking. */
const seenAction = staffTool(defineAction({
  id: "stats.seen",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi nhận thống kê tuần trước của một lớp đã có người đăng trên nhóm chính: {{me}} thôi nhắc và không đăng bảng của mình nữa. classId: mã lớp như B2.2.",
    en: "Records that somebody already posted a class's stats of last week in the main group: I stop asking and do not post my own table. classId: a class code such as B2.2.",
  },
  examples: [{ vi: "thống kê B2.2 đăng rồi", en: "the B2.2 stats are posted" }, { vi: "cô đăng bảng tuần lên nhóm B2.2 rồi nhé", en: "I posted the week's table in B2.2" }],
  reach: "class",
  args: seenArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi nhận thống kê tuần trước của lớp ${a.classId} đã đăng rồi`,
  describeEn: (a) => `record that last week's stats of ${a.classId} are posted`,
  run: (actx, a: z.infer<typeof seenArgs>): Promise<ActionResult> => {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const week = statsWeekAt(now);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `(Chế độ thử) Thống kê lớp ${a.classId} đã có người đăng.`, en: `(Trial mode) The stats of ${a.classId} were posted by somebody.` }));
    if (roundOf(ctx, a.classId, week)?.status === "posted") return Promise.resolve(biMessage({ vi: `Dạ thống kê lớp ${a.classId} {{me}} đăng rồi ạ.`, en: `I already posted the stats of ${a.classId}.` }));
    const by = actx.requester.kind === "person" ? actx.requester.zaloId : "bql";
    markByPerson(ctx, a.classId, week, by, now, ctx.pack.people.nameOf(by));
    return Promise.resolve(biMessage({ vi: `Dạ {{me}} ghi nhận thống kê lớp ${a.classId} đăng rồi, {{me}} thôi nhắc ạ.`, en: `Noted: the stats of ${a.classId} are posted. I will not ask again.` }));
  },
}));

// --- stats.file -----------------------------------------------------------------------------------------------------------

const fileArgs = z.object({ classId: zSaidClass.optional(), week: z.enum(["this", "last"]).default("this"), nonce });

const EMPTY_CELLS = "Ô trống là em chưa thấy nộp hay chưa có kết quả; 'chưa nộp' chỉ được ghi sau khi chốt tuần tối Chủ nhật, và chỉ khi em nhận bài của lớp từ đầu tuần đó. Ô người ta gõ thì giữ nguyên.";

/** Writes one class's week into its file now, and says how the week stands there, or why it is not written. */
async function fileNow(ctx: Ctx, cls: ClassRecord, which: "this" | "last"): Promise<Record<string, unknown>> {
  const no = (why: string): Record<string, unknown> => ({ classId: cls.id, ok: false, why });
  if ((cls.sheetId ?? "") === "") return no("lớp chưa có link file; cần link file và quyền chỉnh sửa cho địa chỉ của em");
  const mode = ctx.pack.sheets.mode(FEATURE_ID, cls.id);
  if (mode === "off") return no("việc ghi thống kê vào file đang tắt ở Bảng điều khiển");
  if (mode === "shadow") return no("em chưa bắt đầu nhận bài của lớp này nên chưa có số liệu để ghi; quản lý cho bắt đầu lớp này thì em tự ghi");
  const now = ctx.clock.now();
  const week = which === "last" ? statsWeekAt(now) : isoWeekVn(now);
  const { table, written } = await writeWeek(ctx, cls, week);
  if (!table) return no("tuần đó chưa có bài tập nào trong kế hoạch và chưa có bài nộp");
  if (written === undefined || written.state === "queued") return no("chưa mở được file (Google không trả lời hoặc file chưa chia sẻ quyền chỉnh sửa cho em); khi mở được em tự ghi");
  if (written.state !== "done") return no("trong tab chưa có tuần đó mà đã có tuần sau, nên em không chèn vào giữa");
  const { from, to } = spanOf(week);
  const tab = ctx.pack.sheets.ownTab(cls.id);
  const loose = ctx.pack.submissions.forWeek(cls.id, week, { closed: true }).filter((s) => s.assignmentId === undefined);
  const count = (i: number, states: string[]): number => table.rows.filter((r) => states.includes(r.cells[i]?.state ?? "")).length;
  return {
    classId: cls.id, ok: true, tab, link: await ctx.pack.sheets.linkTo(cls.id, tab), week: `${from} - ${to}`, students: table.rows.length,
    work: table.columns.map((k, i) => ({ name: STAT_NAMES[k].vi, marked: count(i, ["mark"]), handedIn: count(i, ["done", "handed", "partial"]), empty: count(i, ["waiting", "none", "missing"]) })),
    ...(written.unclear.length > 0 ? { sameName: table.rows.filter((r) => written.unclear.includes(r.studentId)).map((r) => r.name), sameNameNote: "các bạn này trùng tên ngắn trong tab nên em để trống, cần ghi đủ họ tên ở cột tên" } : {}),
    ...(loose.length > 0 ? { notSorted: loose.map((s) => `${ctx.pack.students.get(s.studentId)?.name ?? ""} (${ddmmOf(vnDay(s.receivedAt))})`), notSortedNote: "bài các bạn này gửi mà em chưa rõ là bài nào nên chưa ghi vào bảng; ai biết là bài gì thì nói em xếp vào" } : {}),
  };
}

const fileAction = defineAction(staffTool({
  id: "stats.file",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi ngay thống kê bài tập tuần vào tab THỬ NGHIỆM TRỢ GIẢNG trong file lớp, chưa có tuần đó thì tự thêm tuần mới; trả về link và tuần đó đã có gì. Sau đó {{me}} tự ghi tiếp hằng ngày. classId: mã lớp như B2.2, bỏ trống = mọi lớp. week: this, last.",
    en: "Writes the weekly homework stats into the tab THỬ NGHIỆM TRỢ GIẢNG of the class's file now, adding the week when it is not there; gives the link and how the week stands. I keep it up every day from then on. classId: a class code such as B2.2, empty = every class. week: this, last.",
  },
  examples: [{ vi: "mỗi file lớp có sheet thử nghiệm trợ giảng, thống kê tuần này vào đó nhé", en: "put this week's stats into the trial tab of each class file" }, { vi: "copy ra tuần mới trong file B2.2 để thống kê giúp cô", en: "add the new week in the B2.2 file" }],
  reach: "class",
  args: fileArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `cập nhật thống kê tuần của ${a.classId === undefined ? "các lớp" : `lớp ${a.classId}`} vào file`,
  describeEn: (a) => `bring the weekly stats of ${a.classId ?? "every class"} in the class file up to date`,
  async run(actx, a: z.infer<typeof fileArgs>): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classes = a.classId !== undefined ? [ctx.pack.classes.view(a.classId)] : ctx.pack.classes.list({ status: "active" });
    if (classes.length === 0) return noClasses(ctx, actx.requester);
    const done: Record<string, unknown>[] = [];
    for (const c of classes) done.push(await fileNow(ctx, c, a.week));
    const note = done.some((x) => x.ok === true) ? { note: EMPTY_CELLS } : {};
    return { data: a.classId !== undefined ? { ...done[0], ...note } : { classes: done, ...note } };
  },
}));

// --- stats.status ---------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zSaidClass.optional(), picture: z.boolean().default(false), word: z.boolean().default(false), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** One line about a class's table of `week`: posted (when), approved, waiting, not posted, or not made yet. */
function statusLine(ctx: Ctx, classId: string, week: string, now: Date): Bi {
  const set = settingsOf(ctx, classId);
  const round = roundOf(ctx, classId, week);
  const say = (vi: string, en: string): Bi => ({ vi: `${classId}: ${vi}.`, en: `${classId}: ${en}.` });
  if (byPersonOf(ctx, classId, week) !== undefined) return say("thầy cô đã đăng", "posted by the teachers");
  if (!round) {
    return now.getTime() < statsTimes(set, week).draftAt.getTime()
      ? say(`chưa đến giờ làm bảng (${set.draftAt} thứ 2)`, `not made yet (Monday ${set.draftAt})`)
      : say("chưa có bảng: còn thiếu điểm, hoặc tuần đó lớp không có bài", "no table yet: marks are missing, or there was no homework that week");
  }
  switch (round.status) {
    case "posted":
      return say(`đã đăng lúc ${round.postedAt ? hhmm(round.postedAt) : ""}`, `posted at ${round.postedAt ? hhmm(round.postedAt) : ""}`);
    case "unseen":
      return say(`em đăng lúc ${round.postedAt ? hhmm(round.postedAt) : ""} mà Zalo không hiện lên nhóm chính, thầy cô đăng giúp`, `posted at ${round.postedAt ? hhmm(round.postedAt) : ""}, but Zalo did not show it in the main group: the teachers post it`);
    case "approved":
      return say(`đã duyệt, ${set.postAt} đăng`, `approved, posted at ${set.postAt}`);
    case "skipped":
      return say(`không đăng (qua ${set.until})`, `not posted (${set.until} passed)`);
    default: {
      const from = hhmm(postFrom(round.at, statsTimes(set, week).postAt));
      return round.askedAt === undefined ? say("bản nháp ở chế độ thử, chưa hỏi ai", "a trial-mode draft, nobody was asked") : say(`đã gửi thầy cô xem, ${from} đăng`, `shown to the teachers, posted at ${from}`);
    }
  }
}

export const statusAction = staffTool(defineAction({
  id: "stats.status",
  feature: FEATURE_ID,
  description: {
    vi: "Thống kê bài tập tuần (đăng sáng thứ 2) của các lớp đã duyệt, đã đăng chưa. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2; bỏ trống = mọi lớp (chỉ ban quản lý, chuyên môn). picture: true khi họ muốn xem bảng của lớp, hay bảo làm lại bảng cho xem: gửi vào đây ảnh bảng theo số liệu lúc này. word: true khi họ muốn tệp Word (để tải về, in); bỏ trống classId = một tệp mọi lớp.",
    en: "Whether each class's weekly homework stats (posted on Monday morning) were approved and posted. Read-only. classId (optional): a class code such as B2.2; empty = every class (management and chuyên môn only). picture: true when they want to see the class's table, or have it made again to look at: sends the picture here, from the figures as they are now. word: true when they want a Word file (to download, print); empty classId = one file of all classes.",
  },
  examples: [
    { vi: "Cô Lan tuần này duyệt thống kê chưa?", en: "has the B2.2 GV approved the stats this week?" },
    { vi: "thống kê B2.2 đăng chưa", en: "were the B2.2 stats posted?" },
    { vi: "làm lại bảng B2.2 cho cô xem", en: "make the B2.2 table again and show me" },
    { vi: "xuất thống kê B2.2 ra file word", en: "export the B2.2 stats as a Word file" },
  ],
  readOnly: true,
  reach: "read",
  args: statusArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: StatusArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const week = statsWeekAt(now);
    const classes = a.classId !== undefined ? [ctx.pack.classes.view(a.classId)] : ctx.pack.classes.list({ status: "active" });
    if (classes.length === 0) return noClasses(ctx, actx.requester);
    const lines = classes.map((c) => statusLine(ctx, c.id, week, now));
    const { from, to } = spanOf(week);
    const image = a.picture && a.classId !== undefined ? await tableAsOfNow(ctx, a.classId, week) : undefined;
    // The Word file goes with the picture, for whoever wants to print the table or work on in it.
    const pages: TableModel[] = [];
    const without: string[] = [];
    if (a.word || image !== undefined) {
      for (const c of classes) {
        const page = await pageAsOfNow(ctx, c.id, week);
        if (page) pages.push(page);
        else without.push(c.id);
      }
    }
    const file = pages.length > 0 ? await keepWord(ctx, `Thong-ke-bai-tap-${a.classId ?? "cac-lop"}`, week, pages) : undefined;
    const data = {
      ...(a.picture && image === undefined ? { noPicture: a.classId === undefined ? "phải nói lớp nào mới gửi được ảnh bảng" : "tuần đó lớp không có bài tập nào nên chưa có bảng" } : {}),
      ...(a.word && file === undefined ? { noWord: "tuần đó không có bài tập nào nên chưa có bảng để làm tệp" } : {}),
      ...(file !== undefined && without.length > 0 ? { notInFile: without, notInFileNote: "các lớp này chưa có bảng nên không có trong tệp" } : {}),
    };
    return {
      ...biMessage({
        vi: [`Thống kê bài tập tuần ${from} - ${to}:`, ...lines.map((l) => `- ${l.vi}`)].join("\n"),
        en: [`Homework stats for ${from} - ${to}:`, ...lines.map((l) => `- ${l.en}`)].join("\n"),
      }),
      ...(image !== undefined ? { images: [image] } : {}),
      ...(file !== undefined ? { files: [file] } : {}),
      ...(Object.keys(data).length > 0 ? { data } : {}),
    };
  },
}));

export const weeklyStatsActions: AnyActionDef[] = [postAction, correctAction, seenAction, fileAction, statusAction];
