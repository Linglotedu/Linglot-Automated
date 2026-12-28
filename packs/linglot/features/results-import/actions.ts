import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult, type AnyActionDef } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { needCtx } from "../../src/common.js";
import { notDone, staffTool, unknownClass } from "../../src/coping.js";
import { dropList, FEATURE_ID, SOURCE_LABEL, takeShown } from "./engine.js";

const dropArgs = z.object({ classId: zSaidClass, source: z.enum(["k12", "web"]), nonce: z.string().min(1).default(() => randomUUID()) });

/** "Bỏ kết quả web lớp B1.9 vừa ghi đi, ảnh đó của tuần trước": the whole list goes, and he says whose he still needs. */
const dropAction = staffTool(defineAction({
  id: "results.drop",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ danh sách kết quả K12 hoặc web LINGLOT của một lớp mà {{me}} ghi nhầm: ảnh của tuần khác, lớp khác, hay không phải bảng kết quả. Mọi điểm lấy từ danh sách đó bị bỏ, điểm thầy cô gõ và ảnh các bạn gửi vẫn còn, {{me}} lại đợi danh sách đúng. Chỉ sai điểm vài bạn thì scores.enter. classId: lớp nào; source: k12 hoặc web.",
    en: "Takes back a class's list of K12 or LINGLOT web results that I recorded by mistake: a picture of another week, of another class, or no list of results. All marks from that list go; what teachers typed and pictures the children sent stay, and I wait for the right list again. Only a few children's marks are wrong: scores.enter. classId: which class; source: k12 or web.",
  },
  examples: [
    { vi: "bỏ kết quả web lớp B1.9 vừa ghi đi, ảnh đó là bảng của tuần trước", en: "take back the web results of B1.9 you just recorded, that picture was last week's table" },
    { vi: "K12 lớp B2.2 em ghi nhầm rồi, xoá đi để cô gửi lại", en: "you recorded the wrong K12 list for B2.2, delete it and I will send it again" },
  ],
  reach: "class",
  args: dropArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Bỏ kết quả ${SOURCE_LABEL[a.source].vi} đã ghi của lớp ${a.classId}`,
  describeEn: (a) => `Take back the recorded ${SOURCE_LABEL[a.source].en} results of ${a.classId}`,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const label = SOURCE_LABEL[a.source];
    if (!ctx.pack.classes.possible(a.classId)) return Promise.resolve(unknownClass(ctx, a.classId));
    const got = dropList(ctx, a.classId, a.source);
    if (got === undefined) {
      return Promise.resolve(notDone(
        { vi: `Gần đây {{me}} không ghi danh sách ${label.vi} nào của lớp ${a.classId} ạ.`, en: `I have recorded no ${label.en} list of ${a.classId} lately.` },
        { why: `hai tuần nay không có danh sách ${label.vi} nào của lớp ${a.classId}`, keep: false },
      ));
    }
    const { from, to, children, missing } = got;
    return Promise.resolve({
      ...biMessage({
        vi: `{{Me}} bỏ kết quả ${label.vi} tuần ${from}–${to} của lớp ${a.classId} rồi ạ (${children} bạn).${missing.length === 0 ? "" : ` {{Me}} còn chờ ${label.vi} tuần đó của lớp ${missing.join(", ")} ạ.`}`,
        en: `I took back the ${label.en} results of ${a.classId} for ${from}–${to} (${children} ${children === 1 ? "child" : "children"}).${missing.length === 0 ? "" : ` I am still waiting for the ${label.en} list of ${missing.join(", ")} for that week.`}`,
      }),
      data: { ok: true, classId: a.classId, source: label.vi, week: `${from}–${to}`, children, stillMissing: missing },
    });
  },
}));

const takeArgs = z.object({
  classId: zClassId,
  source: z.enum(["k12", "web"]),
  week: z.string().regex(/^\d{4}-W\d{2}$/u).optional(),
  read: z.array(z.object({ studentId: z.string(), value: z.number().optional(), correct: z.number().optional() })).max(60).default([]),
  nonce: z.string().min(1),
});

/** The list in the pictures or files a colleague gives him as the class's results: a step of `scores.enter`. `ok: false`: no such list in them. */
const takeAction = defineAction({
  id: "results.take",
  feature: FEATURE_ID,
  internal: true,
  args: takeArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Ghi kết quả ${SOURCE_LABEL[a.source].vi} của lớp ${a.classId} từ ảnh`,
  describeEn: (a) => `Record the ${SOURCE_LABEL[a.source].en} results of ${a.classId} from a picture`,
  async run(actx, { classId, source, week, read }: z.infer<typeof takeArgs>): Promise<ActionResult> {
    const taken = actx.requester.kind === "person" ? await takeShown(needCtx(actx), { classId, source, week, items: actx.attachments ?? [], words: actx.words ?? "", by: actx.requester.zaloId, read }) : undefined;
    if (taken === undefined) return { data: { ok: false } };
    return { ...biMessage({ vi: taken.said.map((x) => x.vi).join("\n"), en: taken.said.map((x) => x.en).join("\n") }), data: { ok: true, ...(taken.week === undefined ? {} : { week: taken.week }) } };
  },
});

export const resultsImportActions: AnyActionDef[] = [dropAction, takeAction];
