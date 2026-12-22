import { z } from "zod";
import { biMessage, defineAction, type ActionResult, type Bi, type Requester } from "@linglot/core";
import { randomUUID } from "node:crypto";
import { zSaidClass } from "../../src/class-id.js";
import { pictureOf, pictureText } from "../../src/class-picture.js";
import { byOf, msgOf, needCtx } from "../../src/common.js";
import { notDone, staffTool, unknownClass } from "../../src/coping.js";
import { isPossibleClass } from "../../src/domain/classes.js";
import { troubleOf, type SheetTrouble } from "../../src/sheets/errors.js";
import { troubleText } from "../../src/sheets/trouble.js";
import { FEATURE_ID, type Ctx } from "./engine.js";
import { forgetStaffRead, readStaff } from "./staff-read.js";

/** Zalo's list of groups is asked for at most this often, however many classes are read. */
const GROUPS_EVERY_MS = 10 * 60_000;

/**
 * Reads everything about a class that is written somewhere: its Zalo groups (`groups`), then in its file the students, the plan
 * and who teaches. `replaced`: the class has another file than before, so what the old one said goes first. Each step is the
 * owning feature's; one that is switched off or fails leaves the others. Returns why the file could not be opened.
 */
export async function readWholeClass(ctx: Ctx, classId: string, by: Requester, o: { groups?: boolean; replaced?: boolean } = {}): Promise<SheetTrouble | undefined> {
  const step = async (action: string, args: Record<string, unknown>, requester: Requester = { kind: "scheduler" }): Promise<void> => {
    const out = await ctx.pack.run({ action, args, requester, reason: `reading class ${classId}` });
    if (out.status === "error" || out.status === "denied" || out.status === "invalid") ctx.log.warn({ classId, action, status: out.status }, "a step of reading the class failed");
  };
  if (o.groups) await step("registry.sync", { nonce: `class-read:${Math.floor(ctx.clock.now().getTime() / GROUPS_EVERY_MS)}` });
  if (o.replaced) {
    ctx.pack.classes.forgetWorkedOut(classId, FEATURE_ID);
    forgetStaffRead(ctx, classId);
  }
  let tabs: Awaited<ReturnType<Ctx["pack"]["sheets"]["readTabs"]>>;
  let trouble: SheetTrouble | undefined;
  try {
    tabs = await ctx.pack.sheets.readTabs(classId, ["ke hoach", "danh sach"]);
    if (tabs !== undefined && !tabs.has("danh sach")) trouble = "no-tab";
  } catch (err) {
    trouble = troubleOf(err);
    ctx.log.info({ classId, err: msgOf(err) }, "the class's file could not be opened");
  }
  // The management's own word applies a changed list at once; read by himself, a change is approved as before.
  const boss = by.kind === "person" && ctx.directory.hasRole(by.zaloId, "bql");
  if (tabs?.has("danh sach")) await step("registry.importRoster", { classId }, boss ? by : undefined);
  if (tabs !== undefined || o.replaced) await step("plan.readFile", { classId, replaced: o.replaced === true });
  await readStaff(ctx, classId, tabs ?? new Map());
  return trouble;
}

/** What he found in the class's file, or why he could not open it and what would help. */
export async function foundText(ctx: Ctx, classId: string, trouble: SheetTrouble | undefined): Promise<Bi> {
  const seen = pictureText(pictureOf(ctx, classId));
  if (trouble === undefined) return seen;
  const { text } = await troubleText(ctx.pack, classId, trouble);
  return { vi: `${text.vi} ${seen.vi}`.trim(), en: `${text.en} ${seen.en}`.trim() };
}

export const readClassAction = staffTool(defineAction({
  id: "class.read",
  feature: FEATURE_ID,
  description: {
    vi: "Tự đọc lại cả một lớp ngay bây giờ: các nhóm Zalo của lớp, danh sách học viên, kế hoạch học và người dạy trong file lớp; trả về {{me}} đã biết gì và còn thiếu gì. Gọi trước khi bắt đầu với một lớp, khi file lớp vừa sửa hay vừa chia sẻ, và trước khi hỏi ai điều gì về lớp. classId: mã lớp, ví dụ B1.9.",
    en: "Reads a whole class again right now: its Zalo groups, and the student list, the plan and the teachers in its file; says what I know and what is still missing. Call it before starting with a class, when its file was just changed or shared, and before asking anybody about the class. classId: the class code, e.g. B1.9.",
  },
  examples: [
    { vi: "file B1.9 cô chia sẻ rồi đó, em đọc lại đi", en: "I have shared the file of B1.9, read it again" },
    { vi: "em nắm được gì về lớp B1.9 rồi", en: "what do you know about class B1.9 so far?" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: z.object({ classId: zSaidClass, groups: z.boolean().default(false), nonce: z.string().min(1).default(() => randomUUID()) }),
  permission: ["scheduler", "role:bql", "role:admin"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (!isPossibleClass(a.classId)) return unknownClass(ctx, a.classId);
    ctx.pack.classes.ensure(a.classId, byOf(actx.requester));
    const trouble = await readWholeClass(ctx, a.classId, actx.requester, { groups: a.groups || actx.requester.kind !== "scheduler" });
    const text = await foundText(ctx, a.classId, trouble);
    const known = pictureOf(ctx, a.classId);
    if (trouble === undefined) return { ...biMessage(text), data: known };
    return notDone(text, { why: "chưa đọc được file của lớp", need: (await troubleText(ctx.pack, a.classId, trouble)).need, keep: false, facts: { ...known } });
  },
}));
