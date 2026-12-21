import { crc32, deflateSync } from "node:zlib";
import { vnDate, type AiInput, type AttachmentRef } from "@linglot/core";
import type { LinglotServices } from "@linglot/pack-linglot";
import type { TestBot } from "@linglot/testkit/test-bot";
import { CLASS, GV, MAIN, STUDENTS, TEACHERS, type PilotPart } from "./world.js";

const WEEK = "2026-W52";
const BOOK = "Prepare 3";
/** Passed on only after the reminder; passed on at once. */
const [KHOI, HAN] = [STUDENTS[0]!, STUDENTS[2]!];

const packOf = (t: TestBot): LinglotServices => t.bot.services.plugins.ctxOf("grading")?.pack as LinglotServices;

/** A drawn sheet as a PNG: dark bars of "writing" placed by the seed, so every seed is another picture. */
function sheet(seed: number): Buffer {
  const [width, height] = [600, 800];
  const raw = Buffer.alloc((width + 1) * height, 0xff);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    const line = Math.floor(y / 40);
    if (y % 40 < 14 && line > 0) raw.fill(0x20, y * (width + 1) + 1 + 40, y * (width + 1) + 1 + 100 + ((seed * 131 + line * 71) % 420));
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.writeUInt8(8, 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function sendSheet(t: TestBot, thread: string, who: string, seed: number, text: string): Promise<void> {
  const ref = `t6-${seed}`;
  t.channel.addMedia(ref, sheet(seed), "image/png");
  const photo: AttachmentRef = { kind: "photo", refId: ref, url: `https://photo.example.test/${ref}.png` };
  await t.say(thread, who, text, { msgId: `m-${ref}`, attachments: [photo] });
  await settle(t);
}

/** Reading and drawing take real time while the simulated clock stands still: waits until they are over. */
async function settle(t: TestBot): Promise<void> {
  const busy = packOf(t).busy;
  for (let quiet = 0, i = 0; quiet < 3 && i < 1500; i++) {
    await new Promise((r) => setTimeout(r, 20));
    quiet = busy.has("grading:tick") || busy.has("answer-keys:files") ? 0 : quiet + 1;
  }
  await t.flush();
}

const ITEMS = ["went", "saw", "ate", "ran"];
const isKey = (i: AiInput): boolean => (i.images?.length ?? 0) > 0 && (i.system ?? "").includes("teacher's book");
const isWork = (i: AiInput): boolean => (i.images?.length ?? 0) > 0 && (i.system ?? "").includes("student's workbook page");
/** Marked pages Vinh sent to a thread; the statistics tables (T7) go to the same groups and are not counted. */
const pictures = (t: TestBot, thread: string) =>
  t.channel.sentLog.filter((l) => l.message.threadId === thread && (l.message.images?.length ?? 0) > 0 && !/thống kê/iu.test(l.message.text ?? ""));

/**
 * T6, marking: the Workbook is set on Wednesday with no key, the teacher sends it in the teacher group; on Thursday evening two
 * students hand in, one page is passed on at once and the other after the reminder.
 */
export const t6: PilotPart = {
  task: "T6",
  modes: { submissions: "auto", "answer-keys": "auto", grading: "auto" },
  steps: [
    {
      at: "Mon 10:05",
      do({ t }) {
        const p = packOf(t);
        p.books.set(CLASS, BOOK, GV);
        // Page 40, which the week's first report sets, has its key already; the level's trial set has passed.
        p.keys.approve(p.keys.draft({ bookId: BOOK, page: 40, items: [{ exercise: "1", item: "1", answers: ["is"] }], by: GV }).id, GV);
        p.accuracy.evals.record([{ level: "B1", pages: 30, items: 300, itemsAgreed: 297, runAt: t.clock.now() }]);
        t.ai.reply(isKey, { page: 41, unit: "6", exercises: [{ exercise: "1", items: ITEMS.map((a, i) => ({ item: String(i + 1), answers: [a] })) }] });
        t.ai.reply(isWork, { page: 41, exercises: [{ exercise: "1", items: ITEMS.map((a, i) => ({ item: String(i + 1), answer: i === 3 ? "runned" : a, confidence: 0.95, box: { x: 0.2, y: 0.15 * (i + 1), w: 0.3, h: 0.04 } })) }] });
      },
    },
    {
      at: "Wed 09:00",
      async do({ t }) {
        const { weeks } = packOf(t);
        if (!weeks.assignments(CLASS, WEEK).some((a) => a.kind === "workbook")) weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook", dueAt: vnDate(2026, 12, 24, 23, 59) });
        await t.say(MAIN, GV, "Các em làm Workbook trang 41 bài 1 nhé");
      },
    },
    {
      at: "Wed 09:10",
      async do({ t, check, sentTo }) {
        const asked = sentTo(TEACHERS).filter((x) => x.includes("Workbook trang 41"));
        check("Giao bài chưa có đáp án: hỏi ngay trong nhóm giáo viên, một lần", asked.length === 1, asked.join(" | "));
        await sendSheet(t, TEACHERS, GV, 1, "đáp án đây em");
      },
    },
    { at: "Wed 09:20", do: ({ t }) => settle(t) },
    {
      at: "Wed 09:25",
      async do({ t, check, sentTo }) {
        check("Ảnh đáp án gửi vào nhóm giáo viên: đọc lại đúng trang, đúng Unit, chờ “duyệt”", sentTo(TEACHERS).some((x) => x.includes("Đáp án trang 41 (Unit 6)") && x.includes("4. ran") && x.includes("“duyệt”")), sentTo(TEACHERS).at(-1));
        await t.say(TEACHERS, GV, "duyệt");
        await t.flush();
        check("Đáp án được lưu", packOf(t).keys.forPage(BOOK, 41)?.items.length === ITEMS.length);
      },
    },
    {
      at: "Thu 19:00",
      async do({ t }) {
        await sendSheet(t, KHOI.threadId, KHOI.studentZaloId, 2, "Workbook ạ");
        await sendSheet(t, HAN.threadId, HAN.parentZaloId, 3, "Workbook của con ạ");
      },
    },
    ...["19:05", "19:10", "19:15"].map((at) => ({ at: `Thu ${at}`, do: ({ t }: { t: TestBot }) => settle(t) })),
    {
      at: "Thu 19:25",
      do({ t, check }) {
        check("Chưa đủ 30 phút: chưa gửi bài đã chấm", pictures(t, TEACHERS).length === 0);
      },
    },
    ...["19:35", "19:40"].map((at) => ({ at: `Thu ${at}`, do: ({ t }: { t: TestBot }) => settle(t) })),
    {
      at: "Thu 19:45",
      async do({ t, check }) {
        const marked = pictures(t, TEACHERS).map((l) => l.message.text ?? "");
        check("30 phút sau ảnh cuối: ảnh bài đã chấm vào nhóm giáo viên, kèm điểm", marked.length === 2 && marked.every((x) => x.includes("7,5 điểm")) && [KHOI, HAN].every((s) => marked.some((x) => x.includes(s.name))), marked.join(" | "));
        check("Điểm được ghi ngay", packOf(t).scores.forWeek(CLASS, WEEK).filter((s) => s.kind === "workbook" && s.value === 7.5).length === 2);
        await sendSheet(t, HAN.threadId, GV, 4, "Cô gửi bài nhé");
      },
    },
    {
      at: "Thu 21:50",
      async do({ t, check, sentTo }) {
        const reminder = sentTo(TEACHERS, vnDate(2026, 12, 24, 19, 45)).filter((x) => x.includes("chưa thấy chuyển cho các em"));
        check("2 giờ chưa chuyển bài: nhắc một lần, chỉ nêu em chưa được trả", reminder.length === 1 && reminder[0]?.includes(KHOI.name) === true && !reminder[0].includes(HAN.name), reminder.join(" | "));
        await sendSheet(t, KHOI.threadId, GV, 5, "Cô gửi bài nhé");
      },
    },
    {
      at: "Fri 12:00",
      do({ t, check }) {
        check("Chuyển đủ bài thì không còn việc chờ", !packOf(t).teacherTasks.openTasks(CLASS).some((x) => x.key.startsWith("grading:")) && packOf(t).gradings.waiting(CLASS).length === 0);
        check("Không ảnh bài chấm nào vào nhóm riêng hay nhóm chính", [MAIN, ...STUDENTS.map((s) => s.threadId)].every((id) => pictures(t, id).length === 0));
      },
    },
  ],
};
