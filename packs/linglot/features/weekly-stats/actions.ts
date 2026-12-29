import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, vnParts, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { noClasses, notDone, staffTool } from "../../src/coping.js";
import { STAT_KINDS, STAT_NAMES, stillFrom, type StatKind, type StatsTable } from "../../src/domain/stats-table.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { vnDay } from "../../src/domain/calendar.js";
import { readWeek, weekIn } from "../../src/domain/when.js";
import { ddmmOf, keepWord, spanOf } from "../../src/stats.js";
import { weekSpokenOf } from "../../src/week-meant.js";
import { applyEdit } from "./edits.js";
import { atTime, byPersonOf, FEATURE_ID, figuresFor, hhmm, markByPerson, POST_ACTION, postFrom, postRound, roundOf, settingsOf, shownNow, statsTimes, statsWeekAt, weekPostedAt, writeWeek, type Ctx } from "./engine.js";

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
  images: z.array(z.string()),
  files: z.array(z.string()),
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
    return { ...biMessage({ vi: `Dạ {{me}} nhận rồi ạ. ${set.postAt} {{me}} đăng thống kê lớp ${a.classId} lên nhóm chính.`, en: `Got it. I will post the stats of ${a.classId} in the main group at ${set.postAt}.` }), quiet: true };
  }
  const out = await postRound(ctx, { ...round, status: "approved", approvedBy: by });
  return out.ok ? { ...biMessage(DONE), quiet: true } : biMessage(out.reason);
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
  shows: (a) => ({ images: a.images, files: a.files }),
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
  answersUs: true,
  description: {
    vi: "Ghi nhận thống kê tuần vừa rồi của một lớp đã có người đăng trên nhóm chính: {{me}} thôi nhắc và không đăng bảng của mình nữa. classId: mã lớp như B2.2.",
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
    const week = weekPostedAt(now);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `(Chế độ thử) Thống kê lớp ${a.classId} đã có người đăng.`, en: `(Trial mode) The stats of ${a.classId} were posted by somebody.` }));
    if (roundOf(ctx, a.classId, week)?.status === "posted") return Promise.resolve(biMessage({ vi: `Dạ thống kê lớp ${a.classId} {{me}} đăng rồi ạ.`, en: `I already posted the stats of ${a.classId}.` }));
    const by = actx.requester.kind === "person" ? actx.requester.zaloId : "bql";
    markByPerson(ctx, a.classId, week, by, now, ctx.pack.people.nameOf(by));
    return Promise.resolve({ ...biMessage({ vi: `Dạ {{me}} ghi nhận thống kê lớp ${a.classId} đăng rồi, {{me}} thôi nhắc ạ.`, en: `Noted: the stats of ${a.classId} are posted. I will not ask again.` }), quiet: true });
  },
}));

// --- stats.file -----------------------------------------------------------------------------------------------------------

const fileArgs = z.object({ classId: zSaidClass.optional(), week: z.string().max(4000).optional(), nonce });

/** The picture and the Word file have no empty cell since each says why (`whyEmpty` in src/stats.ts). */
const CELLS = "Trong ảnh và tệp Word không có ô trống. “Chưa có điểm”, “Chưa rõ”, “Chưa đến hạn” không phải là chưa nộp.";

/** A day or two and nothing else. In a whole sentence such words say something else as well ("bảng để đăng thứ 2"). */
const DAYS_ALONE = /^(?:(?:từ|đến|ngày|from|to|last|this|week)|[\d\s/.–—-])+$/iu;

/**
 * The week they name in their own words. Not named: this week or last week, whichever this chat is about (they asked who has handed in this week,
 * and now want the table); else from Monday to Thursday the one that ended, whose table is due, and from Friday this one.
 */
function weekAsked(ctx: Ctx, r: Requester, said: string | undefined): string {
  const now = ctx.clock.now();
  const monday = said === undefined ? undefined : (weekIn(said, vnDay(now)) ?? (DAYS_ALONE.test(said.normalize("NFC")) ? readWeek(said, vnDay(now)) : undefined));
  if (monday !== undefined) return isoWeekVn(atTime(monday, "12:00"));
  const [mine, before] = [isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 7 * 86_400_000))];
  const spoken = weekSpokenOf(ctx, r);
  if (spoken === mine || spoken === before) return spoken;
  return vnParts(now).weekday <= 4 ? statsWeekAt(now) : mine;
}

type Made = { classId: string; why?: Bi; shown?: ReturnType<typeof shownNow>; file?: Bi; link?: string | undefined };

/** One class's table of the week as it stands now, written into its file too; or why there is none. */
async function make(ctx: Ctx, cls: ClassRecord, week: string): Promise<Made> {
  const classId = cls.id;
  const hasFile = (cls.sheetId ?? "") !== "";
  const mode = ctx.pack.sheets.mode(FEATURE_ID, classId);
  if (mode === "shadow") return { classId, why: { vi: "{{me}} chưa bắt đầu nhận bài của lớp này nên chưa có số liệu, quản lý cho bắt đầu lớp này thì {{me}} làm được", en: "I have not started with this class, so I have no figures; I can once the management starts me there" } };
  // A week further back is shown, and its cells in the file stay as they are.
  const writes = hasFile && mode !== "off" && week >= statsWeekAt(ctx.clock.now());
  const { table, written } = writes ? await writeWeek(ctx, cls, week) : { table: await figuresFor(ctx, classId, week), written: undefined };
  if (!table) return { classId, why: { vi: "tuần đó chưa có bài tập nào trong kế hoạch và chưa có bài nộp", en: "there is no homework in the plan of that week and none was handed in" } };
  const shown = shownNow(ctx, classId, week, table);
  const tab = ctx.pack.sheets.ownTab(classId);
  if (written?.state === "done") return { classId, shown, link: await ctx.pack.sheets.linkTo(classId, tab), file: { vi: `{{Me}} ghi luôn vào tab ${tab} trong file của lớp.`, en: `It is in the tab ${tab} of the class's file too.` } };
  if (!writes) return { classId, shown, ...(hasFile ? {} : { file: { vi: "Lớp chưa có link file nên {{me}} chưa ghi vào file được.", en: "The class has no file link, so it is not in a file." } }) };
  return {
    classId, shown,
    file: written === undefined || written.state === "queued"
      ? { vi: "{{Me}} chưa ghi được vào file của lớp (Google không trả lời, hoặc file chưa cho {{me}} quyền chỉnh sửa); mở được là {{me}} tự ghi.", en: "It is not in the class's file yet (Google does not answer, or I may not edit the file); I write it as soon as I can." }
      : { vi: "Trong file đã có tuần sau mà chưa có tuần này nên {{me}} không chèn vào giữa.", en: "The file has the following week and not this one, so I did not put it in between." },
  };
}

/** What a table still waits for, in words: whose work a teacher marks, whose results are to come from the sites. */
function openIn(ctx: Ctx, classId: string, week: string, table: StatsTable): Bi[] {
  const waits = (owner: "teacher" | "k12" | "web", vi: string, en: string): Bi[] => {
    const of = stillFrom(table, owner);
    return of.vi === "" ? [] : [{ vi: `${vi} ${of.vi}`, en: `${en} ${of.en}` }];
  };
  const nameOf = (id: string): string => ctx.pack.students.get(id)?.name ?? "";
  const came = ctx.pack.submissions.forWeek(classId, week, { closed: true });
  const who = [...new Set(came.filter((s) => s.assignmentId === undefined).map((s) => `${nameOf(s.studentId)} (${ddmmOf(vnDay(s.receivedAt))})`))].join(", ");
  const kinds = new Map(ctx.pack.weeks.assignments(classId, week).map((x) => [x.id, x.kind]));
  const tooLate = Map.groupBy(came.filter((s) => !s.counts && kinds.has(s.assignmentId ?? "") && !came.some((x) => x.counts && x.studentId === s.studentId && x.assignmentId === s.assignmentId)), (s) => s.studentId);
  const late = [...tooLate].map(([id, list]) => `${nameOf(id)} (${[...new Set(list.map((s) => STAT_NAMES[kinds.get(s.assignmentId ?? "") as StatKind].vi))].join(", ")})`).join(", ");
  return [
    ...waits("teacher", "chờ chấm", "to be marked:"), ...waits("k12", "chưa có", "to come:"), ...waits("web", "chưa có", "to come:"),
    ...(late === "" ? [] : [{ vi: `bài gửi sau giờ chốt tuần nên bảng tính là chưa làm: ${late}`, en: `work sent after the week closed, which the table counts as not done: ${late}` }]),
    ...(who === "" ? [] : [{ vi: `ảnh {{me}} chưa rõ là bài nào: ${who}`, en: `pictures I could not place: ${who}` }]),
  ];
}

const fileAction = defineAction(staffTool({
  id: "stats.file",
  feature: FEATURE_ID,
  description: {
    vi: "Bảng thống kê bài tập tuần theo số liệu lúc này: {{me}} gửi vào đây ảnh bảng và tệp Word, ghi luôn vào tab THỬ NGHIỆM TRỢ GIẢNG trong file lớp. Dùng khi họ bảo làm, làm lại, cập nhật, xuất, đưa hay cho xem thống kê. classId: bỏ trống = mọi lớp (một tệp Word); week: tuần nào, nguyên văn lời họ (“tuần rồi”, “tuần 21-27/12”), họ không nói thì bỏ trống.",
    en: "The weekly homework table as it stands now: I send its picture and a Word file here and write it into my own tab of the class's file. For making, updating, exporting or showing the statistics. classId: empty for every class (one Word file); week: their words, empty when not said.",
  },
  examples: [
    { vi: "lập giúp cô bảng thống kê của B2.2", en: "make the homework stats of B2.2 for me" },
    { vi: "cho cô xin thống kê B2.2 tuần trước, có file word càng tốt", en: "last week's stats of B2.2 please, best with a Word file" },
    { vi: "mỗi file lớp có sheet thử nghiệm trợ giảng, thống kê tuần này vào đó nhé", en: "put this week's stats into the trial tab of each class file" },
  ],
  reach: "class",
  args: fileArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  verbatim: ["week"],
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `làm bảng thống kê tuần của ${a.classId === undefined ? "các lớp" : `lớp ${a.classId}`} và ghi vào file`,
  describeEn: (a) => `make the weekly stats of ${a.classId ?? "every class"} and write them into the class file`,
  async run(actx, a: z.infer<typeof fileArgs>): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const week = weekAsked(ctx, actx.requester, a.week);
    const { from, to } = spanOf(week);
    const classes = a.classId !== undefined ? [ctx.pack.classes.view(a.classId)] : ctx.pack.classes.list({ status: "active" });
    if (classes.length === 0) return noClasses(ctx, actx.requester);
    const made: Made[] = [];
    for (const c of classes) made.push(await make(ctx, c, week));
    const pages = made.flatMap((m) => m.shown?.page ?? []);
    const without = made.flatMap((m) => (m.why === undefined ? [] : [{ vi: `${m.classId}: ${m.why.vi}`, en: `${m.classId}: ${m.why.en}` }]));
    if (pages.length === 0) {
      return notDone({ vi: `Chưa có bảng thống kê tuần ${from} - ${to} ạ. ${without.map((x) => x.vi).join("; ")}.`, en: `There is no table for ${from} - ${to}. ${without.map((x) => x.en).join("; ")}.` }, { why: "chưa có số liệu của tuần đó", keep: false });
    }
    const file = await keepWord(ctx, `Thong-ke-bai-tap-${a.classId ?? "cac-lop"}`, week, pages);
    const [one] = made;
    if (a.classId === undefined || one?.shown === undefined) {
      return {
        ...biMessage({
          vi: [`Thống kê bài tập tuần ${from} - ${to} của lớp ${made.filter((m) => m.shown).map((m) => m.classId).join(", ")} trong tệp Word này ạ, {{me}} ghi cả vào file của từng lớp.`, ...without.map((x) => `- ${x.vi}`)].join("\n"),
          en: [`The homework stats of ${from} - ${to} for ${made.filter((m) => m.shown).map((m) => m.classId).join(", ")} are in this Word file and in each class's own file.`, ...without.map((x) => `- ${x.en}`)].join("\n"),
        }),
        files: [file],
        data: { ok: true, week: `${from} - ${to}`, note: CELLS },
      };
    }
    const open = openIn(ctx, one.classId, week, one.shown.table);
    return {
      ...biMessage({
        vi: [`Thống kê bài tập lớp ${one.classId} tuần ${from} - ${to} trong ảnh và tệp Word này ạ.`, ...(open.length > 0 ? [`Còn ${open.map((x) => x.vi).join("; ")}.`] : []), ...(one.file ? [one.file.vi] : [])].join(" "),
        en: [`The homework stats of ${one.classId} for ${from} - ${to} are in this picture and Word file.`, ...(open.length > 0 ? [`Still open: ${open.map((x) => x.en).join("; ")}.`] : []), ...(one.file ? [one.file.en] : [])].join(" "),
      }),
      images: [await one.shown.picture()],
      files: [file],
      data: { ok: true, week: `${from} - ${to}`, ...(one.link === undefined ? {} : { link: one.link }), note: CELLS },
    };
  },
}));

// --- stats.status ---------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zSaidClass.optional(), nonce });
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
      : ctx.pack.weeks.assignments(classId, week).length === 0
        ? say("tuần đó kế hoạch không có bài tập nào", "there was no homework in the plan of that week")
        : say("chưa đăng, còn chờ điểm hoặc kết quả", "not posted, marks or results are still to come");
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
    vi: "Thống kê bài tập tuần trước của các lớp đã duyệt, đã đăng lên nhóm chính chưa. Chỉ đọc; muốn có bảng thì stats.file. classId (không bắt buộc): mã lớp như B2.2; bỏ trống = mọi lớp (chỉ ban quản lý, chuyên môn).",
    en: "Whether each class's homework stats of last week were approved and posted in the main group. Read-only; stats.file gives the table itself. classId (optional): a class code such as B2.2; empty = every class (management and chuyên môn only).",
  },
  examples: [
    { vi: "Cô Lan tuần này duyệt thống kê chưa?", en: "has the B2.2 GV approved the stats this week?" },
    { vi: "thống kê B2.2 đăng chưa", en: "were the B2.2 stats posted?" },
  ],
  readOnly: true,
  reach: "read",
  args: statusArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: StatusArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const week = statsWeekAt(now);
    const classes = a.classId !== undefined ? [ctx.pack.classes.view(a.classId)] : ctx.pack.classes.list({ status: "active" });
    if (classes.length === 0) return Promise.resolve(noClasses(ctx, actx.requester));
    const lines = classes.map((c) => statusLine(ctx, c.id, week, now));
    const { from, to } = spanOf(week);
    return Promise.resolve(
      biMessage({
        vi: [`Thống kê bài tập tuần ${from} - ${to}:`, ...lines.map((l) => `- ${l.vi}`)].join("\n"),
        en: [`Homework stats for ${from} - ${to}:`, ...lines.map((l) => `- ${l.en}`)].join("\n"),
      }),
    );
  },
}));

export const weeklyStatsActions: AnyActionDef[] = [postAction, correctAction, seenAction, fileAction, statusAction];
