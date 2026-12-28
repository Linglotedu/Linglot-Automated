import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionResult, type AnyActionDef } from "@linglot/core";
import { needCtx } from "../../src/common.js";
import { notDone, staffTool } from "../../src/coping.js";
import { atTime, vnDay } from "../../src/domain/calendar.js";
import { readWeek } from "../../src/domain/when.js";
import { weekOfPost } from "./check.js";
import { FEATURE_ID } from "./engine.js";
import { tableOf } from "./table.js";

const args = z.object({ what: z.enum(["homework-plan", "stats-reports"]), when: z.string().max(60).optional(), word: z.boolean().default(false), nonce: z.string().min(1).default(() => randomUUID()) });
type Args = z.infer<typeof args>;

const checkAction = staffTool(defineAction({
  id: "posts.check",
  feature: FEATURE_ID,
  description: {
    vi: "Bảng kiểm tra mọi lớp trong một tuần, lớp nào đã đưa, đưa chậm hay chưa đưa lên nhóm chính. Chỉ đọc, chỉ ban quản lý. what: homework-plan (bài tập bổ trợ, kế hoạch tuần) hoặc stats-reports (thống kê bài tập, báo cáo buổi học, record). when: tuần nào, đúng lời họ nói (“tuần trước”, “21/12”); không nói thì để trống. word: true khi họ muốn tệp Word (để tải về, in).",
    en: "The check of all classes for one week: what is in the main group, what came late, what is missing. Read-only, management only. what: homework-plan (extra homework, weekly plan) or stats-reports (homework statistics, lesson reports, recordings). when: which week, in their own words (“last week”, “21/12”); empty when they do not say. word: true when they want a Word file (to download, print).",
  },
  examples: [
    { vi: "Lớp nào chưa đưa kế hoạch tuần?", en: "which classes have not posted their weekly plan?" },
    { vi: "Kiểm tra báo cáo buổi học tuần trước", en: "check last week's lesson reports" },
    { vi: "gửi cô bảng kiểm tra bằng file word", en: "send me the check as a Word file" },
  ],
  readOnly: true,
  verbatim: ["when"],
  reach: "system",
  args,
  permission: ["role:bql", "role:admin"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: Args): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const said = (a.when ?? "").trim();
    // Not said: the week that what is posted today is for.
    const monday = said === "" ? undefined : readWeek(said, vnDay(now));
    if (said !== "" && monday === undefined) {
      return notDone({ vi: `{{Me}} chưa hiểu “${said}” là tuần nào ạ. {{You}} nói “tuần trước”, “tuần này” hoặc một ngày trong tuần đó giúp {{me}} nhé.`, en: `I did not understand which week “${said}” is. Say “last week”, “this week” or a day in that week.` }, { why: "chưa rõ là tuần nào", need: "tuần nào", keep: false });
    }
    const week = monday === undefined ? weekOfPost(a.what === "homework-plan" ? "plan" : "results", now) : isoWeekVn(atTime(monday, "12:00"));
    const table = await tableOf(ctx, { what: a.what, week, asked: true, word: a.word });
    if (!table) return biMessage({ vi: "{{Me}} chưa ở trong nhóm chính của lớp nào nên chưa có gì để kiểm tra ạ.", en: "I am in no class's main group yet, so there is nothing to check." });
    return { ...biMessage(table.text), ...table.sent, data: { week, classes: table.rows.map((r) => [`${r.label}: ${r.cells.map((c) => c.text).join(" | ")}`, ...r.notes].join("; ")) } };
  },
}));

export const postCheckActions: AnyActionDef[] = [checkAction];
