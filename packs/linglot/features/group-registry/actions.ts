import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type Bi, type Requester } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addGroups, dropGroup, familiesTold, setGroup } from "./groups.js";
import { applyRosterRows, controlRoom, FEATURE_ID, importRoster, listUnmatched, rosterGeneration, rowsDigest, syncGroups, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zBi = z.object({ vi: z.string().min(1), en: z.string().min(1) });

const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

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

export const syncAction = defineAction({
  id: "registry.sync",
  feature: FEATURE_ID,
  description: { vi: "Đồng bộ danh sách nhóm Zalo của Linglot với bảng lớp (tìm nhóm mới, nhóm đổi tên).", en: "Syncs Linglot's list of Zalo groups with the class sheet (finds new and renamed groups)." },
  args: z.object({ nonce }),
  permission: ["scheduler", "role:bql", "role:staff"],
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "Đồng bộ danh sách nhóm Zalo",
  describeEn: () => "Sync the list of Zalo groups",
  async run(actx) {
    const ctx = needCtx(actx);
    const out = await exclusive(ctx, "sync", { vi: "Đang đồng bộ nhóm rồi, bạn đợi một chút nhé.", en: "A group sync is already running; please wait a moment." }, () => syncGroups(ctx));
    if ("busy" in out) return biMessage(out.busy);
    if ("skipped" in out) return { ...biMessage({ vi: `Chưa đồng bộ được: ${out.skipped.vi}.`, en: `Could not sync yet: ${out.skipped.en}.` }), data: out };
    return { ...biMessage(ctx.templates.both("registry-sync", out)), data: out };
  },
});

export const listUnmatchedAction = defineAction({
  id: "registry.listUnmatched",
  feature: FEATURE_ID,
  description: { vi: "Liệt kê các nhóm Zalo chưa khớp với lớp nào.", en: "Lists the Zalo groups not matched to any class yet." },
  readOnly: true,
  args: z.object({ nonce }),
  permission: ["role:bql", "role:staff"],
  // Read-only: no approval in confirm mode, and it may run on a confident guess of a mistyped "nhóm chưa khớp".
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx) => Promise.resolve(biMessage(listUnmatched(needCtx(actx)))),
});

export const importRosterAction = defineAction({
  id: "registry.importRoster",
  feature: FEATURE_ID,
  grounded: ["classId"],
  description: { vi: "Nhập danh sách học sinh của một lớp từ bảng tính. classId: mã lớp, ví dụ B2.2.", en: "Imports a class's student list from the spreadsheet. classId: the class code, e.g. B2.2." },
  args: z.object({ classId: zClassId, nonce }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Nhập danh sách lớp ${a.classId}`,
  describeEn: (a) => `Import the list of class ${a.classId}`,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const out = await exclusive(ctx, `roster:${a.classId}`, { vi: `Đang nhập danh sách lớp ${a.classId} rồi.`, en: `The list of class ${a.classId} is already being imported.` }, async (): Promise<Bi> => {
      const r = await importRoster(ctx, a.classId);
      if (r.status !== "needs-approval") return r.message;
      // A later import changes students: it goes to the control room for approval, never to anywhere else.
      if (controlRoom(ctx, { vi: `duyệt thay đổi danh sách lớp ${a.classId}`, en: `approving the changed list of class ${a.classId}` }) === undefined) {
        return {
          vi: `Danh sách lớp ${a.classId} có thay đổi nhưng chưa chọn nhóm điều hành nên {{me}} chưa hỏi duyệt được.`,
          en: `The list of class ${a.classId} has changed, but no control group is chosen, so I could not ask for approval.`,
        };
      }
      const o = await ctx.pack.run({
        action: "registry.applyRoster", args: { classId: a.classId, gen: rosterGeneration(ctx, a.classId), rows: r.rows, summary: r.summary }, requester: actx.requester, reason: `roster import ${a.classId}`,
      });
      return o.messageVi !== undefined ? { vi: o.messageVi, en: o.messageEn ?? o.messageVi } : r.message;
    });
    return biMessage("busy" in out ? out.busy : out);
  },
});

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
        vi: `Đã cập nhật danh sách lớp ${a.classId}: thêm ${done.added}, đổi tên ${done.renamed}, bỏ ${done.removed}.`,
        en: `Updated the list of class ${a.classId}: ${done.added} added, ${done.renamed} renamed, ${done.removed} removed.`,
      }),
      data: done,
    });
  },
});

/** Only cô Hà, cô Hiền and Tri say which groups Vinh works in and which families were told. */
const MANAGEMENT = ["role:bql", "role:admin"] as const;
const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);
const IN_TRIAL: Bi = { vi: "Sổ nhóm đang ở chế độ thử nên {{me}} chưa ghi nhận được ạ.", en: "The group registry is in trial mode, so I could not record this." };

export const addGroupsAction = defineAction({
  id: "registry.addGroups",
  feature: FEATURE_ID,
  description: {
    vi: "Cho Vinh làm việc trong các nhóm của một lớp, hoặc trong một nhóm: xác nhận nhóm chính, nhóm giáo viên (GV B1.9) và các nhóm riêng đúng là của lớp đó. classId: mã lớp, để thêm mọi nhóm của lớp; name: tên một nhóm, nguyên văn (khi chỉ thêm một nhóm).",
    en: "Lets Vinh work in a class's groups, or in one group: confirms that the main group, the teacher group (GV B1.9) and the private groups are that class's. classId: the class code, for all its groups; name: one group's name word for word (to add just that one).",
  },
  examples: [{ vi: "thêm nhóm lớp B1.9 giúp cô", en: "add the groups of B1.9" }, { vi: "thêm nhóm B1.9 Nguyễn An", en: "add the group B1.9 Nguyễn An" }],
  grounded: ["classId"],
  verbatim: ["name"],
  reach: "multi",
  args: z.object({ classId: zClassId.optional(), name: z.string().min(1).max(200).optional(), nonce }),
  permission: [...MANAGEMENT],
  // The person who may approve is the one who says it, and it is undone by one sentence ("bỏ nhóm …"): nobody else is asked.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    if (actx.mode === "shadow") return biMessage(IN_TRIAL);
    return biMessage(await addGroups(needCtx(actx), { ...(a.classId !== undefined ? { classId: a.classId } : {}), ...(a.name !== undefined ? { name: a.name } : {}) }, byOf(actx.requester)));
  },
});

export const dropGroupAction = defineAction({
  id: "registry.dropGroup",
  feature: FEATURE_ID,
  description: {
    vi: "Vinh thôi làm việc trong một nhóm Zalo (học sinh nghỉ, nhóm thừa). name: tên nhóm, nguyên văn.",
    en: "Vinh stops working in one Zalo group (a student left, a spare group). name: the group's name, word for word.",
  },
  examples: [{ vi: "bỏ nhóm B1.9 Nguyễn An, em ấy nghỉ rồi", en: "remove the group B1.9 Nguyễn An" }],
  verbatim: ["name"],
  reach: "multi",
  args: z.object({ name: z.string().min(1).max(200), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(biMessage(actx.mode === "shadow" ? IN_TRIAL : dropGroup(needCtx(actx), a.name, byOf(actx.requester)))),
});

export const setGroupAction = defineAction({
  id: "registry.setGroup",
  feature: FEATURE_ID,
  description: {
    vi: "Nói một nhóm Zalo là nhóm chính hay nhóm giáo viên của lớp nào, khi tên nhóm không nói rõ. name: tên nhóm, nguyên văn; kind: main hoặc teachers; classId: mã lớp.",
    en: "Says that a Zalo group is the main group or the teacher group of a class, when its name does not. name: the group's name, word for word; kind: main or teachers; classId: the class code.",
  },
  examples: [{ vi: "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", en: "the group Cô Lan và Vinh is the teacher group of B1.9" }],
  grounded: ["classId"],
  verbatim: ["name"],
  reach: "multi",
  args: z.object({ name: z.string().min(1).max(200), kind: z.enum(["main", "teachers"]), classId: zClassId, nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(biMessage(actx.mode === "shadow" ? IN_TRIAL : setGroup(needCtx(actx), a, byOf(actx.requester)))),
});

export const familyToldAction = defineAction({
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
  args: z.object({ classId: zClassId, students: z.array(z.string().min(1).max(100)).max(40).optional(), on: z.boolean().default(true), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) =>
    Promise.resolve(
      biMessage(actx.mode === "shadow" ? IN_TRIAL : familiesTold(needCtx(actx), { classId: a.classId, on: a.on, ...(a.students !== undefined && a.students.length > 0 ? { students: a.students } : {}) }, byOf(actx.requester))),
    ),
});

export const registryActions = [syncAction, listUnmatchedAction, importRosterAction, applyRosterAction, addGroupsAction, dropGroupAction, setGroupAction, familyToldAction];
