import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionResult, type Bi, type Requester } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { decides, notDone, saidBy, staffTool } from "../../src/coping.js";
import { addGroups, dropGroup, familiesTold, setGroup, type Said } from "./groups.js";
import { applyRosterRows, controlRoom, FEATURE_ID, importRoster, listUnmatched, rosterGeneration, rowsDigest, syncGroups, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zBi = z.object({ vi: z.string().min(1), en: z.string().min(1) });

const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

const saidOf = (b: Said): ActionResult => (b.not === undefined ? biMessage(b) : notDone({ vi: b.vi, en: b.en }, b.not));

/** Guards the sync so the job and a command never run it together. */
async function exclusive<T>(ctx: Ctx, name: string, busy: Bi, fn: () => Promise<T>): Promise<T | { busy: Bi }> {
  if (ctx.pack.busy.has(name)) return { busy };
  ctx.pack.busy.add(name);
  try {
    return await fn();
  } finally {
    ctx.pack.busy.delete(name);
  }
}

export const syncAction = staffTool(defineAction({
  id: "registry.sync",
  feature: FEATURE_ID,
  description: { vi: "Xem lại các nhóm Zalo {{me}} đang ở trong, để nhận ra nhóm mới hoặc nhóm vừa đổi tên. Dùng khi vừa thêm {{me}} vào nhóm, vừa đổi tên nhóm.", en: "Looks through the Zalo groups I am in, to recognise new or renamed ones. For when I was just added to a group or a group was renamed." },
  examples: [{ vi: "chị vừa thêm em vào mấy nhóm, em xem lại đi", en: "I just added you to some groups, have a look" }, { vi: "nhóm đổi tên rồi đó em", en: "the group was renamed" }],
  args: z.object({ nonce }),
  permission: ["scheduler", "role:bql", "role:staff"],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "Đồng bộ danh sách nhóm Zalo",
  describeEn: () => "Sync the list of Zalo groups",
  async run(actx) {
    const ctx = needCtx(actx);
    const out = await exclusive(ctx, "sync", { vi: "{{Me}} đang xem lại các nhóm rồi ạ, chờ {{me}} một chút nhé.", en: "I am already looking through the groups; one moment." }, () => syncGroups(ctx));
    if ("busy" in out) return notDone(out.busy, { why: "đang đồng bộ rồi", keep: false });
    if ("skipped" in out) return notDone({ vi: `{{Me}} chưa xem lại được các nhóm ạ: ${out.skipped.vi}.`, en: `I could not look through the groups yet: ${out.skipped.en}.` }, { why: out.skipped.vi, keep: false });
    return { ...biMessage(ctx.templates.both("registry-sync", out)), data: out };
  },
}));

export const listUnmatchedAction = staffTool(defineAction({
  id: "registry.listUnmatched",
  feature: FEATURE_ID,
  description: { vi: "Các nhóm Zalo {{me}} chưa biết là của lớp nào hay của bạn nào. Chỉ đọc.", en: "The Zalo groups I cannot place with a class or a student yet. Read-only." },
  examples: [{ vi: "còn nhóm nào em chưa biết của lớp nào không", en: "which groups can you not place?" }, { vi: "nhóm nào chưa khớp", en: "unmatched groups" }],
  readOnly: true,
  args: z.object({ nonce }),
  permission: ["role:bql", "role:staff"],
  // Read-only: no approval in confirm mode, and it may run on a confident guess of a mistyped "nhóm chưa khớp".
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx) => Promise.resolve(biMessage(listUnmatched(needCtx(actx)))),
}));

export const importRosterAction = staffTool(defineAction({
  id: "registry.importRoster",
  feature: FEATURE_ID,
  grounded: ["classId"],
  description: {
    vi: "Đọc danh sách học viên của một lớp từ bảng tính của lớp (thêm bạn mới, bạn nghỉ). Lớp chưa có bảng tính thì xin link rồi lưu bằng class.request (op sheet). classId: mã lớp, ví dụ B2.2.",
    en: "Reads a class's student list from its spreadsheet (new students, leavers). A class with no spreadsheet: ask for the link and store it with class.request (op sheet). classId: the class code, e.g. B2.2.",
  },
  examples: [{ vi: "lớp B2.2 có thêm bạn mới, em đọc lại danh sách nhé", en: "B2.2 has a new student, read the list again" }, { vi: "nhập danh sách B2.2", en: "import list B2.2" }],
  args: z.object({ classId: zSaidClass, nonce }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Nhập danh sách lớp ${a.classId}`,
  describeEn: (a) => `Import the list of class ${a.classId}`,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const busy: Bi = { vi: `{{Me}} đang đọc danh sách lớp ${a.classId} rồi ạ.`, en: `I am already reading the list of class ${a.classId}.` };
    const out = await exclusive(ctx, `roster:${a.classId}`, busy, async (): Promise<ActionResult> => {
      const r = await importRoster(ctx, a.classId);
      if (r.status === "not-configured") {
        return notDone({ vi: `Lớp ${a.classId} chưa có bảng tính nên {{me}} chưa đọc được danh sách ạ. {{You}} gửi {{me}} link bảng tính của lớp nhé.`, en: `Class ${a.classId} has no spreadsheet yet, so I cannot read its list. Please send me its link.` }, { why: r.message.vi, need: "link bảng tính của lớp (class.request, op sheet)" });
      }
      if (r.status !== "needs-approval") return r.status === "empty" ? notDone(r.message, { why: "tab danh sách của lớp chưa có tên nào", need: "danh sách học viên trong bảng tính" }) : biMessage(r.message);
      // A later import changes students: it goes to the control room for approval, never to anywhere else.
      if (controlRoom(ctx, { vi: `duyệt thay đổi danh sách lớp ${a.classId}`, en: `approving the changed list of class ${a.classId}` }) === undefined) {
        return notDone({ vi: `Danh sách lớp ${a.classId} có thay đổi nhưng chưa chọn nhóm điều hành nên {{me}} chưa hỏi duyệt được ạ.`, en: `The list of class ${a.classId} has changed, but no control group is chosen, so I could not ask for approval.` }, { why: "chưa chọn nhóm điều hành", need: "chọn nhóm điều hành trên Bảng điều khiển" });
      }
      const o = await ctx.pack.run({
        action: "registry.applyRoster", args: { classId: a.classId, gen: rosterGeneration(ctx, a.classId), rows: r.rows, summary: r.summary }, requester: actx.requester, agreed: decides(ctx, actx.requester), reason: `roster import ${a.classId}`,
      });
      return o.messageVi !== undefined ? saidBy(o) : biMessage(r.message);
    });
    return "busy" in out ? notDone(out.busy, { why: "đang đọc rồi", keep: false }) : out;
  },
}));

export const applyRosterAction = defineAction({
  id: "registry.applyRoster",
  feature: FEATURE_ID,
  // A step of "nhập danh sách" (its rows come from the import), never a command of its own.
  internal: true,
  args: z.object({ classId: zClassId, gen: z.number().int().min(0), rows: z.array(z.object({ name: z.string().min(1), row: z.number().int().min(1) })).min(1), summary: zBi }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.gen}:${rowsDigest(a.rows)}`,
  // Approval applies in every mode (M22); the control room decides.
  requiresApproval: { role: "bql" },
  describeVi: (a) => `${a.summary.vi}\nDuyệt để cập nhật danh sách lớp ${a.classId}.`,
  describeEn: (a) => `${a.summary.en}\nApprove to update the list of class ${a.classId}.`,
  run(actx, a) {
    const ctx = needCtx(actx);
    // In shadow the approval is skipped by the bus, so nothing may change: the change is only described.
    if (actx.mode === "shadow") {
      return Promise.resolve(biMessage({ vi: `(Chế độ thử) Chưa áp dụng thay đổi danh sách lớp ${a.classId}:\n${a.summary.vi}`, en: `(Trial mode) The change to the list of class ${a.classId} was not applied:\n${a.summary.en}` }));
    }
    const done = applyRosterRows(ctx, a.classId, a.rows);
    return Promise.resolve({
      ...biMessage({
        // Nobody read the change beforehand: then the answer says who came and who left.
        vi: `Đã cập nhật danh sách lớp ${a.classId}: thêm ${done.added}, đổi tên ${done.renamed}, bỏ ${done.removed}.${actx.approvedBy === undefined ? `\n${a.summary.vi}` : ""}`,
        en: `Updated the list of class ${a.classId}: ${done.added} added, ${done.renamed} renamed, ${done.removed} removed.${actx.approvedBy === undefined ? `\n${a.summary.en}` : ""}`,
      }),
      data: done,
    });
  },
});

/** Only cô Hà, cô Hiền and Tri say which groups Vinh works in and which families were told. */
const MANAGEMENT = ["role:bql", "role:admin"] as const;
const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);
const inTrial = (): ActionResult => notDone({ vi: "Sổ nhóm đang ở chế độ thử nên {{me}} chưa làm được ạ.", en: "The group registry is in trial mode, so I cannot do this yet." }, { why: "sổ nhóm đang ở chế độ thử", need: "bật tính năng sổ nhóm trên Bảng điều khiển" });

export const addGroupsAction = staffTool(defineAction({
  id: "registry.addGroups",
  feature: FEATURE_ID,
  description: {
    vi: "Cho Vinh làm việc trong các nhóm của một lớp, hoặc trong một nhóm: xác nhận nhóm chính, nhóm giáo viên (GV B1.9) và các nhóm riêng đúng là của lớp đó. classId: mã lớp, để thêm mọi nhóm của lớp; name: tên một nhóm, nguyên văn (khi chỉ thêm một nhóm).",
    en: "Lets Vinh work in a class's groups, or in one group: confirms that the main group, the teacher group (GV B1.9) and the private groups are that class's. classId: the class code, for all its groups; name: one group's name word for word (to add just that one).",
  },
  examples: [{ vi: "thêm nhóm lớp B1.9 giúp cô", en: "add the groups of B1.9" }, { vi: "thêm nhóm B1.9 Nguyễn An", en: "add the group B1.9 Nguyễn An" }],
  grounded: ["classId"],
  reach: "multi",
  args: z.object({ classId: zSaidClass.optional(), name: z.string().min(1).max(200).optional(), nonce }),
  permission: [...MANAGEMENT],
  // The person who may approve is the one who says it, and it is undone by one sentence ("bỏ nhóm …"): nobody else is asked.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    if (actx.mode === "shadow") return inTrial();
    return saidOf(await addGroups(needCtx(actx), { ...(a.classId !== undefined ? { classId: a.classId } : {}), ...(a.name !== undefined ? { name: a.name } : {}) }, byOf(actx.requester)));
  },
}));

export const dropGroupAction = staffTool(defineAction({
  id: "registry.dropGroup",
  feature: FEATURE_ID,
  description: {
    vi: "Vinh thôi làm việc trong một nhóm Zalo (học sinh nghỉ, nhóm thừa). name: tên nhóm, nguyên văn.",
    en: "Vinh stops working in one Zalo group (a student left, a spare group). name: the group's name, word for word.",
  },
  examples: [{ vi: "bỏ nhóm B1.9 Nguyễn An, em ấy nghỉ rồi", en: "remove the group B1.9 Nguyễn An" }, { vi: "em đừng nhắn gì trong nhóm đó nữa", en: "do not write in that group any more" }],
  reach: "multi",
  args: z.object({ name: z.string().min(1).max(200), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(actx.mode === "shadow" ? inTrial() : saidOf(dropGroup(needCtx(actx), a.name, byOf(actx.requester)))),
}));

export const setGroupAction = staffTool(defineAction({
  id: "registry.setGroup",
  feature: FEATURE_ID,
  description: {
    vi: "Nói một nhóm Zalo là nhóm chính hay nhóm giáo viên của lớp nào, khi tên nhóm không nói rõ. name: tên nhóm, nguyên văn; kind: main hoặc teachers; classId: mã lớp.",
    en: "Says that a Zalo group is the main group or the teacher group of a class, when its name does not. name: the group's name, word for word; kind: main or teachers; classId: the class code.",
  },
  examples: [{ vi: "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", en: "the group Cô Lan và Vinh is the teacher group of B1.9" }, { vi: "nhóm Học vui là nhóm chính của IE8 đó", en: "the group Học vui is the main group of IE8" }],
  grounded: ["classId"],
  reach: "multi",
  args: z.object({ name: z.string().min(1).max(200), kind: z.enum(["main", "teachers"]), classId: zSaidClass, nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(actx.mode === "shadow" ? inTrial() : saidOf(setGroup(needCtx(actx), a, byOf(actx.requester)))),
}));

export const familyToldAction = staffTool(defineAction({
  id: "family.told",
  feature: FEATURE_ID,
  description: {
    vi: "Cô báo đã trao đổi với gia đình về Vinh, nên Vinh bắt đầu nhắn trong nhóm riêng của gia đình đó (on true), hoặc bảo Vinh thôi nhắn (on false). classId: mã lớp; students: tên các học sinh, nguyên văn; bỏ trống students khi nói cả lớp.",
    en: "The management says the family was told about Vinh, so he starts writing in that family's private group (on true), or tells him to stop (on false). classId: the class code; students: the students' names, word for word; leave students out for the whole class.",
  },
  examples: [
    { vi: "đã trao đổi với nhà Minh lớp B1.9", en: "the family of Minh in B1.9 has been told" },
    { vi: "chị nói chuyện với phụ huynh cả lớp B1.9 rồi nhé", en: "all the families of B1.9 have been told" },
  ],
  grounded: ["classId"],
  reach: "multi",
  args: z.object({ classId: zSaidClass, students: z.array(z.string().min(1).max(100)).max(40).optional(), on: z.boolean().default(true), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) =>
    Promise.resolve(
      actx.mode === "shadow" ? inTrial() : saidOf(familiesTold(needCtx(actx), { classId: a.classId, on: a.on, ...(a.students !== undefined && a.students.length > 0 ? { students: a.students } : {}) }, byOf(actx.requester))),
    ),
}));

export const registryActions = [syncAction, listUnmatchedAction, importRosterAction, applyRosterAction, addGroupsAction, dropGroupAction, setGroupAction, familyToldAction];
