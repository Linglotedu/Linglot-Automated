import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { vnDate, vnParts, type AiInput, type AttachmentRef } from "@linglot/core";
import { ClassStore, createLinglotPack, StudentStore, WeekStore, type LinglotServices } from "@linglot/pack-linglot";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";

/*
 * The Phase 3 weeks: grading on a fake channel and a fake clock, from Monday 21 December 2026 09:00 (Vietnam), for two
 * weeks. Two classes on one book (B2.2, cô Lan; B2.3, thầy Nam), two students each, every family's group confirmed. The
 * level's eval set already passed on the PC. Week 1: cô Lan adds page 24's key by photo; three students hand in, one page
 * read unsure; the bot restarts at Sunday 08:01, right after the batches went out; cô Lan corrects and approves, thầy Nam
 * approves; a late piece goes as a late batch at 18:00; on Monday a parent disputes an item. Week 2: thầy Nam types page
 * 25's key; the month's grading budget is used up, so work waits (no AI call, one alert) until the new month; both batches
 * are approved and go back. Every name and id is invented; the pages are drawn here.
 */

const BQL = "u-bql-huong";
const BOOK = "book-b2-sb";
const START = vnDate(2026, 12, 21, 9, 0);
const W1 = "2026-W52";
const W2 = "2026-W53";

type ClassPlan = { id: string; gv: string; students: [string, string] };
const CLASSES: ClassPlan[] = [
  { id: "B2.2", gv: "u-gv-lan", students: ["Đỗ Đức Minh", "Lê Văn An"] },
  { id: "B2.3", gv: "u-gv-nam", students: ["Trần Thu Hà", "Ngô Gia Bảo"] },
];
type Family = { classId: string; studentId: string; name: string; pg: string; parent: string; student: string };

export type Phase3Check = { id: string; nameVi: string; ok: boolean; detail: string };
export type Phase3Report = { weeks: number; checks: Phase3Check[]; sent: number; familySent: number; ok: boolean };

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").toLowerCase();
const slug = (s: string): string => folded(s).replace(/[^a-z0-9]+/gu, "-");
const count = (tb: TestBot, sql: string, ...args: unknown[]): number => (tb.bot.services.db.prepare(sql).get(...args) as { n: number }).n;
const textsTo = (tb: TestBot, thread: string, since = 0): string[] =>
  tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since).map((l) => l.message.text ?? "");
const imagesTo = (tb: TestBot, thread: string, since = 0) => tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since && (l.message.images?.length ?? 0) > 0);
const dayOf = (d: Date): string => {
  const p = vnParts(d);
  return `${p.y}-${p.m}-${p.d}`;
};
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const isAnswersRead = (i: AiInput): boolean => (i.images?.length ?? 0) > 0 && (i.system ?? "").includes("student's workbook page");
const isKeyRead = (i: AiInput): boolean => (i.images?.length ?? 0) > 0 && (i.system ?? "").includes("teacher's book");

/** A drawn workbook page as a PNG: blocks of "handwriting" placed from a seed, so two seeds are two different pages. */
export function drawnPage(seed: number): Buffer {
  const w = 900;
  const h = 1200;
  const px = Buffer.alloc(w * h * 3, 0xff);
  let r = seed;
  const rand = (): number => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 120; y < 1100; y += 60) {
    for (let x = 60; x < 780; ) {
      const bw = 30 + Math.floor(rand() * 140);
      if (rand() > 0.35) for (let yy = y; yy < y + 18; yy++) px.fill(0, (yy * w + x) * 3, (yy * w + Math.min(w, x + bw)) * 3);
      x += bw + 25;
    }
  }
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(rows, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(2, 9);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** A page read by the vision tier: exercise 1, items 1–4 with their answers and certainty. */
const reading = (page: number, answers: [string, number][]) => ({
  page,
  exercises: [{ exercise: "1", items: answers.map(([answer, confidence], i) => ({ item: String(i + 1), answer, confidence, box: { x: 0.1, y: 0.1 * (i + 1), w: 0.3, h: 0.05 } })) }],
});

/** Runs the Phase 3 weeks in a throwaway folder and reports every check. Never touches a real data folder or Zalo. */
export async function runPhase3Weeks(o: { weeks?: number; assetsRoot?: string } = {}): Promise<Phase3Report> {
  const weeks = o.weeks ?? 2;
  if (weeks !== 1 && weeks !== 2) throw new Error("weeks must be 1 or 2");
  const checks: Phase3Check[] = [];
  const check = (id: string, nameVi: string, ok: boolean, detail = ""): void => void checks.push({ id, nameVi, ok, detail });
  const tb = await createTestBot({
    pack: createLinglotPack(),
    start: START,
    enabled: ["control-room", "submissions", "answer-keys", "grading", "handoff", "family-qa"],
    modes: { submissions: "auto", "answer-keys": "auto", grading: "confirm", handoff: "auto", "family-qa": "auto", "control-room": "auto" },
    settings: { "pipeline.familyReplies": true, "answer-keys.books": { B2: BOOK } },
    heartbeatMs: 3_600_000,
    ...(o.assetsRoot ? { assetsRoot: o.assetsRoot } : {}),
  });
  try {
    const pack = (): LinglotServices => tb.bot.services.plugins.ctxOf("grading")?.pack as LinglotServices;
    const db = () => tb.bot.services.db;

    // The vision tier's readings, by the drawn photo they read (its page file carries the photo's SHA-256).
    const readings = new Map<string, unknown>();
    const readingOf = (i: AiInput): unknown => [...readings].find(([sha]) => (i.images?.[0] ?? "").includes(sha))?.[1];
    const says = (re: RegExp) => (i: AiInput): boolean => (i.images?.length ?? 0) === 0 && !(i.text ?? "").startsWith("FACTS:") && re.test(folded(i.text ?? ""));
    const DISPUTE = "Cô chấm nhầm câu 1 của cháu rồi ạ";
    const KEY_24 = { page: 24, exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"] }, { item: "2", answers: ["saw"] }, { item: "3", answers: ["has gone"] }, { item: "4", answers: ["ate"] }] }] };
    tb.ai
      .reply(isKeyRead, KEY_24)
      .reply(says(/cham nham cau/u), { kind: "action", addressed: true, action: "family.notice", args: { kind: "dispute", text: DISPUTE }, confidence: 0.95, reason: "simulation" })
      // Anything else without an image is "nothing for me"; the writer's comment fails its check, so the template is used.
      .reply((i) => (i.images?.length ?? 0) === 0, { kind: "none", addressed: false, confidence: 0.9, reason: "simulation" });
    // A workbook page is answered by the photo it shows (the fake's rules give one fixed answer each).
    const extract = tb.ai.extract.bind(tb.ai);
    tb.ai.extract = (schema, input, opts) => {
      const r = isAnswersRead(input) ? readingOf(input) : undefined;
      if (r === undefined) return extract(schema, input, opts);
      tb.ai.calls.push({ method: "extract", input, tier: opts.tier });
      return Promise.resolve(schema.parse(r));
    };

    /** Moves the clock to a Vietnam time, then waits (real time) until pages are drawn and nothing more is queued. */
    const at = async (y: number, mo: number, d: number, h: number, m: number): Promise<void> => {
      const wait = vnDate(y, mo, d, h, m).getTime() - tb.clock.now().getTime();
      if (wait > 0) await tb.run(wait);
      await settle();
    };
    const settle = async (): Promise<void> => {
      const n = (): number => count(tb, "SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) + (SELECT COUNT(*) FROM p_linglot_gradings) + (SELECT COUNT(*) FROM f_grading_queue WHERE state = 'graded') AS n");
      let last = -1;
      let same = 0;
      const until = Date.now() + 60_000;
      while (Date.now() < until && same < 5) {
        await pause(50);
        await tb.run(0);
        const now = n();
        same = now === last && !pack().busy.has("grading:tick") ? same + 1 : 0;
        last = now;
      }
      await tb.flush();
    };
    const dm = async (who: string, text: string): Promise<void> => {
      await tb.say(who, who, text, { threadKind: "user" });
      await settle();
    };
    const codeOf = (who: string, needle: string): string | undefined =>
      (db().prepare("SELECT code FROM asks WHERE state = 'open' AND approver_json LIKE ? AND text_vi LIKE ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(`%${who}%`, `%${needle}%`) as { code: string } | undefined)?.code;

    // --- setup ----------------------------------------------------------------------------------------------------------
    const s = tb.bot.services;
    const d = s.directory;
    d.grantRole(BQL, "bql");
    const classes = new ClassStore({ db: db(), clock: tb.clock, directory: d, emit: () => {} });
    const students = new StudentStore(db(), tb.clock);
    const weekStore = new WeekStore({ db: db(), clock: tb.clock, emit: () => {} });
    const person = { source: "person" as const, detail: "simulation", at: tb.clock.now() };
    const families: Family[] = [];
    for (const c of CLASSES) {
      classes.upsert(c.id, { gvId: c.gv, startDate: "2026-09-07" }, "simulation");
      d.grantRole(c.gv, "gv", { classId: c.id });
      for (const st of students.addMany(c.id, c.students.map((name, i) => ({ name, row: i + 1 })))) {
        const given = slug(st.name.split(" ").at(-1) ?? st.name);
        const f: Family = { classId: c.id, studentId: st.id, name: st.name, pg: `g-pg-${slug(c.id)}-${given}`, parent: `u-ph-${slug(c.id)}-${given}`, student: `u-hs-${slug(c.id)}-${given}` };
        d.upsertGroup({ zaloId: f.pg, name: `${c.id}. ${st.name}`, memberCount: 4 });
        d.classifyGroup(f.pg, { kind: "private", classId: c.id, subjectId: st.id, confidence: 1, evidence: person });
        d.setMemberRole(f.pg, f.parent, { role: "ph", confidence: 1, evidence: person });
        d.setMemberRole(f.pg, f.student, { role: "hs", confidence: 1, evidence: person });
        families.push(f);
      }
      weekStore.upsert(c.id, W1, { startDate: "2026-12-21", status: "posted", planText: "Unit 5 và Workbook trang 24.", planPostedAt: START.toISOString() }, "simulation");
      weekStore.addAssignment({ classId: c.id, isoWeek: W1, kind: "workbook", title: "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
      weekStore.upsert(c.id, W2, { startDate: "2026-12-28", status: "posted", planText: "Unit 6 và Workbook trang 25.", planPostedAt: START.toISOString() }, "simulation");
      weekStore.addAssignment({ classId: c.id, isoWeek: W2, kind: "workbook", title: "Workbook trang 25", dueAt: vnDate(2027, 1, 1, 23, 59) });
    }
    tb.channel.groups = [{ id: "control", name: "Điều hành thử", memberCount: 2 }, { id: "test", name: "Nhóm thử", memberCount: 2 }, ...families.map((f) => ({ id: f.pg, name: `${f.classId}. ${f.name}`, memberCount: 4 }))];
    // The eval set passed on the PC (grading-eval), so B2's batches reach the GVs.
    pack().accuracy.evals.record([{ level: "B2", pages: 32, items: 320, itemsAgreed: 314, scored: 32, scoresAgreed: 31, runAt: tb.clock.now() }]);
    const fam = (name: string): Family => families.find((f) => f.name === name) as Family;
    const familyThreads = new Set(families.map((f) => f.pg));
    let seq = 0;
    /** A photo of a workbook page in the family's group, "workbook ạ", read by the vision tier as `read`. */
    const handIn = async (f: Family, read: unknown): Promise<void> => {
      seq++;
      const bytes = drawnPage(1000 + seq * 7919);
      readings.set(createHash("sha256").update(bytes).digest("hex"), read);
      tb.channel.addMedia(`p-sim3-${seq}`, bytes, "image/png");
      const photo: AttachmentRef = { kind: "photo", refId: `p-sim3-${seq}`, url: `https://photo.example.test/sim3-${seq}.png` };
      await tb.say(f.pg, f.student, "workbook ạ", { msgId: `m-sim3-${seq}`, attachments: [photo] });
    };
    const gradingOf = (f: Family, week: string) => pack().gradings.ofStudent(f.classId, f.studentId).find((g) => g.isoWeek === week);
    check("setup", "Hai lớp cùng một sách, bốn học viên, nhóm riêng đã xác nhận, bộ chấm thử trình độ B2 đã đạt", families.length === 4, `${families.length} gia đình`);

    // === week 1 ===========================================================================================================
    // Monday 10:00: cô Lan sends page 24 of the teacher's book and asks Vinh to keep it.
    tb.channel.addMedia("k-sim3-24", drawnPage(24), "image/png");
    await tb.say("u-gv-lan", "u-gv-lan", "", { threadKind: "user", msgId: "m-key-1", attachments: [{ kind: "photo", refId: "k-sim3-24", url: "https://photo.example.test/k24.png" }] });
    await dm("u-gv-lan", "Đáp án trang 24 sách B2 nhé");
    const readBack = textsTo(tb, "u-gv-lan").join("\n");
    await dm("u-gv-lan", "ok");
    const key24 = pack().keys.forPage(BOOK, 24);
    check("key-photo", "Đáp án trang 24 từ ảnh: đọc lại thành danh sách, “ok” thì lưu, dùng cho cả hai lớp cùng sách",
      key24?.items.length === 4 && readBack.includes("1. went") && pack().books.of("B2.3") === BOOK, `${key24?.items.length ?? 0} câu, sách B2.3 ${pack().books.of("B2.3") ?? "?"}`);

    // Tuesday 20:00: Minh (item 2 wrong), An (item 3 unsure) and Hà (all right) hand in.
    await at(2026, 12, 22, 20, 0);
    await handIn(fam("Đỗ Đức Minh"), reading(24, [["went", 0.95], ["seen", 0.95], ["has gone", 0.95], ["ate", 0.95]]));
    await handIn(fam("Lê Văn An"), reading(24, [["went", 0.95], ["saw", 0.95], ["has gone", 0.4], ["ate", 0.95]]));
    await handIn(fam("Trần Thu Hà"), reading(24, [["went", 0.95], ["saw", 0.95], ["has gone", 0.95], ["ate", 0.95]]));
    await at(2026, 12, 22, 20, 30);
    const minh1 = gradingOf(fam("Đỗ Đức Minh"), W1);
    const an1 = gradingOf(fam("Lê Văn An"), W1);
    const ha1 = gradingOf(fam("Trần Thu Hà"), W1);
    check("graded", "Ba bài được chấm bằng code theo đáp án, câu đọc không chắc để giáo viên quyết (không tính sai)",
      minh1?.score === 7.5 && an1?.score === 10 && an1.unsure === 1 && ha1?.score === 10 && [minh1, an1, ha1].every((g) => g?.state === "draft"),
      `Minh ${minh1?.score ?? "?"}, An ${an1?.score ?? "?"} (${an1?.unsure ?? 0} câu chưa chắc), Hà ${ha1?.score ?? "?"}`);
    check("not-before", "Chưa duyệt thì không gửi gì cho gia đình", families.every((f) => imagesTo(tb, f.pg).length === 0));

    // Sunday 08:00 the batches go out; the bot restarts at 08:01.
    await at(2026, 12, 27, 8, 1);
    await tb.restart();
    await at(2026, 12, 27, 8, 10);
    const asksOf = (gv: string, week: string): number => count(tb, "SELECT COUNT(*) AS n FROM f_grading_rounds WHERE gv_id = ? AND iso_week = ? AND ask_id IS NOT NULL", gv, week);
    const pageMsgs = (gv: string): number => imagesTo(tb, gv).length;
    check("restart", "Khởi động lại lúc 08:01 Chủ nhật: mỗi giáo viên nhận lượt bài đúng một lần, ảnh bài mỗi bạn một tin",
      asksOf("u-gv-lan", W1) === 1 && asksOf("u-gv-nam", W1) === 1 && pageMsgs("u-gv-lan") === 2 && pageMsgs("u-gv-nam") === 1,
      `lượt cô Lan ${asksOf("u-gv-lan", W1)}, thầy Nam ${asksOf("u-gv-nam", W1)}; ảnh ${pageMsgs("u-gv-lan")}/${pageMsgs("u-gv-nam")}`);

    // Cô Lan: Minh's item 2 is right after all ("seen" is accepted) and An's unsure item 3 is right; read back, then "ok".
    await dm("u-gv-lan", "Đức Minh câu 2 đúng; An câu 3 đúng");
    const rb = codeOf("u-gv-lan", "sẽ sửa");
    const rbText = (db().prepare("SELECT text_vi FROM asks WHERE code = ?").get(rb ?? "") as { text_vi: string } | undefined)?.text_vi ?? "";
    if (rb !== undefined) await dm("u-gv-lan", `${rb} ok`);
    const batchLan = codeOf("u-gv-lan", "lớp B2.2");
    if (batchLan !== undefined) await dm("u-gv-lan", `${batchLan} ok`);
    const batchNam = codeOf("u-gv-nam", "lớp B2.3");
    if (batchNam !== undefined) await dm("u-gv-nam", `${batchNam} ok`);
    await at(2026, 12, 27, 8, 40);
    const minhAfter = gradingOf(fam("Đỗ Đức Minh"), W1);
    check("correction", "Giáo viên sửa: đọc lại với điểm mới, “ok” mới sửa, được ghi là chỗ khác với Vinh",
      rbText.includes("điểm 7,5 → 10") && minhAfter?.score === 10 && count(tb, "SELECT COUNT(*) AS n FROM p_linglot_disagreements WHERE kind = 'item' AND bot_verdict = 'wrong'") === 1,
      `đọc lại ${rbText.includes("điểm 7,5 → 10") ? "có" : "không có"} điểm mới; Minh ${minhAfter?.score ?? "?"}`);
    const returned1 = ["Đỗ Đức Minh", "Lê Văn An", "Trần Thu Hà"].map((n) => imagesTo(tb, fam(n).pg).length);
    const scores1 = pack().scores.forWeek("B2.2", W1).filter((x) => x.kind === "workbook").map((x) => x.value);
    check("return", "Duyệt xong: mỗi gia đình nhận đúng một tin có ảnh bài, điểm được ghi cho thống kê tuần",
      returned1.every((n) => n === 1) && scores1.length === 2 && scores1.every((v) => v === 10), `ảnh ${returned1.join("/")}, điểm B2.2 ${scores1.join(", ")}`);

    // Sunday 10:00: Bảo hands in after the deadline; graded, it goes to thầy Nam as a late batch at 18:00.
    await at(2026, 12, 27, 10, 0);
    await handIn(fam("Ngô Gia Bảo"), reading(24, [["went", 0.95], ["saw", 0.95], ["have gone", 0.95], ["ate", 0.95]]));
    await at(2026, 12, 27, 18, 10);
    const bao = gradingOf(fam("Ngô Gia Bảo"), W1);
    const lateAsk = codeOf("u-gv-nam", "nộp muộn");
    if (lateAsk !== undefined) await dm("u-gv-nam", `${lateAsk} ok`);
    await at(2026, 12, 27, 18, 30);
    check("late", "Bài nộp muộn được chấm, gửi giáo viên một lượt muộn lúc 18:00, duyệt rồi gửi về",
      bao?.late === true && lateAsk !== undefined && imagesTo(tb, fam("Ngô Gia Bảo").pg).length === 1, `muộn ${bao?.late === true ? "có" : "không"}, lượt muộn ${lateAsk ?? "không có"}`);

    // Monday 28/12: the morning message has the grading line; a parent disputes item 1 of returned work.
    await at(2026, 12, 28, 7, 40);
    const digest = textsTo(tb, "control").filter((t) => t.includes("Tin buổi sáng")).at(-1) ?? "";
    check("digest", "Tin buổi sáng thứ 2 có dòng độ chính xác chấm bài theo trình độ", digest.includes("Chấm bài (thứ 2") && digest.includes("B2: 4 tuần qua giáo viên giữ nguyên"), digest.includes("B2:") ? "có" : "không có");
    await at(2026, 12, 28, 10, 0);
    const minhF = fam("Đỗ Đức Minh");
    const gvBefore = imagesTo(tb, "u-gv-lan").length;
    await tb.say(minhF.pg, minhF.parent, DISPUTE, { msgId: "m-sim3-dispute" });
    await at(2026, 12, 28, 10, 30);
    const disputePages = imagesTo(tb, "u-gv-lan").length - gvBefore;
    const replies = textsTo(tb, minhF.pg).filter((t) => t.includes("kiểm tra lại")).length;
    check("dispute", "Phụ huynh nói chấm nhầm: giáo viên nhận trang bài đó, gia đình được trả lời một lần",
      disputePages >= 1 && replies === 1 && count(tb, "SELECT COUNT(*) AS n FROM f_grading_disputes") === 1, `ảnh cho cô Lan ${disputePages}, trả lời ${replies}`);

    // === week 2 ===========================================================================================================
    if (weeks === 2) {
      // Monday 11:00: thầy Nam types page 25's key.
      await at(2026, 12, 28, 11, 0);
      await dm("u-gv-nam", "đáp án trang 25 bài 1: 1 is, 2 are, 3 was, 4 were");
      await dm("u-gv-nam", "ok");
      // Tuesday: the month's grading share is used up; Hà's work waits with no AI call; BQL is told once.
      tb.ai.setSpend({ byFeature: { grading: 20 }, monthUsd: 20 });
      await at(2026, 12, 29, 20, 0);
      const visionBefore = tb.ai.calls.filter((c) => c.tier === "vision").length;
      await handIn(fam("Trần Thu Hà"), reading(25, [["is", 0.95], ["are", 0.95], ["was", 0.95], ["was", 0.95]]));
      await at(2026, 12, 30, 20, 0);
      const waiting = count(tb, "SELECT COUNT(*) AS n FROM f_grading_queue WHERE state = 'waiting' AND reason = 'budget'");
      const budgetAlerts = count(tb, "SELECT COUNT(*) AS n FROM alerts WHERE key LIKE 'grading-budget:%'");
      const visionWhileOut = tb.ai.calls.filter((c) => c.tier === "vision").length - visionBefore;
      // Friday 01/01: a new month, the share is free again; the work is graded.
      tb.ai.setSpend({ byFeature: {}, monthUsd: 0 });
      await at(2027, 1, 1, 9, 0);
      const ha2 = gradingOf(fam("Trần Thu Hà"), W2);
      check("budget", "Hết ngân sách AI tháng cho chấm bài: bài chờ, không gọi AI, báo ban quản lý; sang tháng mới thì chấm",
        waiting === 1 && budgetAlerts >= 1 && budgetAlerts <= 2 && visionWhileOut === 0 && ha2?.score === 7.5, `chờ ${waiting}, cảnh báo ${budgetAlerts}, gọi AI khi hết ${visionWhileOut}, điểm Hà ${ha2?.score ?? "?"}`);
      await at(2027, 1, 1, 10, 0);
      await handIn(fam("Lê Văn An"), reading(25, [["is", 0.95], ["are", 0.95], ["was", 0.95], ["were", 0.95]]));
      await at(2027, 1, 3, 8, 10);
      for (const [gv, cls] of [["u-gv-lan", "B2.2"], ["u-gv-nam", "B2.3"]] as const) {
        const code = codeOf(gv, `lớp ${cls}`);
        if (code !== undefined) await dm(gv, `${code} ok`);
      }
      await at(2027, 1, 3, 8, 40);
      const w2 = [fam("Trần Thu Hà"), fam("Lê Văn An")].map((f) => gradingOf(f, W2)?.state);
      check("week2", "Tuần 2: đáp án gõ tay, hai lớp duyệt, bài gửi về", w2.every((x) => x === "returned"), w2.join("/"));
    }

    // --- checks over the run -------------------------------------------------------------------------------------------------
    const acc = await tb.bot.services.commands.run({ action: "grading.accuracy", args: {}, requester: { kind: "person", zaloId: BQL, threadId: "control" }, reason: "simulation" });
    check("accuracy", "Ban quản lý hỏi độ chính xác: theo trình độ, số câu giáo viên giữ nguyên và bộ chấm thử",
      (acc.messageVi ?? "").includes("B2: 4 tuần qua giáo viên giữ nguyên") && (acc.messageVi ?? "").includes("bộ chấm thử đạt"), (acc.messageVi ?? "").split("\n")[1] ?? "");
    const family = tb.channel.sentLog.filter((l) => familyThreads.has(l.message.threadId));
    const keyOf = (l: { at: Date; message: { threadId: string; text?: string } }): string => `${l.message.threadId}\u0000${l.message.text ?? ""}\u0000${dayOf(l.at)}`;
    const twice = family.filter((l, i) => family.findIndex((x) => keyOf(x) === keyOf(l)) !== i);
    check("once", "Không tin nào vào nhóm gia đình hai lần trong một ngày", twice.length === 0, twice.map((l) => (l.message.text ?? "").slice(0, 60)).join(" | "));
    const leaks = families.flatMap((f) => families.filter((g) => g.studentId !== f.studentId).flatMap((g) => textsTo(tb, f.pg).filter((t) => t.includes(g.name))));
    check("privacy", "Bài và điểm của một bạn không tới gia đình khác", leaks.length === 0, leaks.map((t) => t.slice(0, 60)).join(" | "));
    const unapproved = count(tb, "SELECT COUNT(*) AS n FROM f_grading_returns r JOIN p_linglot_gradings g ON g.id = r.grading_id WHERE r.state = 'sent' AND g.approved_at IS NULL");
    check("approved-only", "Chỉ bài giáo viên đã duyệt mới được gửi về", unapproved === 0, `${unapproved} bài gửi khi chưa duyệt`);
    if (weeks < 2) check("budget", "Hết ngân sách AI tháng (cần 2 tuần)", true, "bỏ qua");
    return { weeks, checks, sent: tb.channel.sentLog.length, familySent: family.length, ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}

/** The report in Vietnamese, one line a check, then the verdict. */
export function summaryPhase3Vi(r: Phase3Report): string {
  const lines = [`Mô phỏng Giai đoạn 3: ${r.weeks} tuần, ${r.sent} tin đã gửi (${r.familySent} vào nhóm gia đình).`];
  for (const c of r.checks) lines.push(`${c.ok ? "ĐẠT" : "LỖI"}  ${c.nameVi}${c.detail ? ` (${c.detail})` : ""}`);
  lines.push(`Kết quả: ${r.ok ? "ĐẠT" : "CÓ LỖI"}`);
  return lines.join("\n");
}
