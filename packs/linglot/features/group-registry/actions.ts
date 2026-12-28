import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, normalizeVi, type ActionCtx, type ActionResult, type Bi } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { decides, notDone, saidBy, staffTool } from "../../src/coping.js";
import { findStudent, studentAmong } from "../../src/student-person.js";
import type { StudentRecord } from "../../src/students.js";
import { seesAllClasses } from "../../src/visible-classes.js";
import { changeStudents } from "./change-students.js";
import { addGroups, classGroups, dropGroup, familyVoice, setGroup, type Said } from "./groups.js";
import { readUnplaced } from "./read-names.js";
import { agreeGuesses, applyRosterRows, controlRoom, exclusive, FEATURE_ID, importRoster, listUnmatched, noteRosterAsk, rosterGeneration, rowsDigest, syncGroups, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zBi = z.object({ vi: z.string().min(1), en: z.string().min(1) });

const saidOf = (b: Said): ActionResult => (b.not === undefined ? biMessage(b) : notDone({ vi: b.vi, en: b.en }, b.not));

const syncAction = staffTool(defineAction({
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
    const busy = { busy: { vi: "{{Me}} đang xem lại các nhóm rồi ạ, chờ {{me}} một chút nhé.", en: "I am already looking through the groups; one moment." } };
    const out = await exclusive(ctx, "sync", busy, () => syncGroups(ctx));
    if ("busy" in out) return notDone(out.busy, { why: "đang đồng bộ rồi", keep: false });
    if ("skipped" in out) return notDone({ vi: `{{Me}} chưa xem lại được các nhóm ạ: ${out.skipped.vi}.`, en: `I could not look through the groups yet: ${out.skipped.en}.` }, { why: out.skipped.vi, keep: false });
    return { ...biMessage(ctx.templates.both("registry-sync", out)), data: out };
  },
}));

const listUnmatchedAction = staffTool(defineAction({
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

const namesOf = (ctx: Ctx, classId: string): string[] => ctx.pack.students.list(classId).map((s) => s.name);

/** "lớp B2.2 có những bạn nào", "em thấy nhóm của Minh chưa": the names, and which Zalo group is whose. */
const showRosterAction = staffTool(defineAction({
  id: "class.students",
  feature: FEATURE_ID,
  description: {
    vi: "Lớp có những bạn nào, bao nhiêu bạn, và {{me}} đang ở trong nhóm Zalo riêng của bạn nào (privateGroups), bạn nào chưa có nhóm (withoutGroup), nhóm nào chưa rõ của ai (unplaced), nhóm {{me}} đoán là của bạn nào mà chưa ai xác nhận (myGuess). Dùng cả khi hỏi đã thấy, đã vào nhóm của bạn nào chưa. Hỏi có ai, bạn nào thì kể hết tên, đừng chỉ nói số bạn. Chỉ đọc. classId: mã lớp.",
    en: "Who is in a class and how many, whose private Zalo group I am in (privateGroups), who has none (withoutGroup) and which groups I cannot place (unplaced), whose I take a group for with nobody having said so yet (myGuess). Also for whether I see or am in a student's group. Asked who is in it, give all the names, not only the number. Read-only. classId: the class code.",
  },
  examples: [{ vi: "lớp B1.7 có những bạn nào", en: "who is in B1.7?" }, { vi: "B1.7 mấy bạn em", en: "how many students in B1.7?" }, { vi: "em xem được nhóm của Minh với An lớp B1.7 không", en: "can you see the groups of Minh and An in B1.7?" }],
  readOnly: true,
  reach: "read",
  args: z.object({ classId: zSaidClass, nonce }),
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run(actx, a) {
    const ctx = needCtx(actx);
    const names = namesOf(ctx, a.classId);
    const groups = classGroups(ctx, a.classId, seesAllClasses(ctx, actx.requester));
    if (names.length === 0) return Promise.resolve(notDone({ vi: `{{Me}} chưa có danh sách học viên lớp ${a.classId} ạ.`, en: `I have no student list for ${a.classId} yet.` }, { why: "chưa có danh sách của lớp", need: "đọc danh sách từ bảng tính (registry.importRoster), hoặc link bảng tính", facts: groups }));
    const list = names.map((n, i) => `${i + 1}. ${n}`).join("\n");
    return Promise.resolve({ ...biMessage({ vi: `Lớp ${a.classId} có ${names.length} bạn:\n${list}`, en: `${a.classId} has ${names.length} students:\n${list}` }), data: { names, ...groups } });
  },
}));

const importRosterAction = staffTool(defineAction({
  id: "registry.importRoster",
  feature: FEATURE_ID,
  description: {
    vi: "Đọc lại danh sách học viên của một lớp từ bảng tính của lớp, khi người ta đã sửa trong file. Người ta nói ai nghỉ, ai vào thì dùng registry.changeStudents. Lớp chưa có bảng tính thì xin link rồi lưu bằng class.request (op sheet). classId: mã lớp, ví dụ B2.2.",
    en: "Reads a class's student list from its spreadsheet again, when somebody changed it there. Told who left or joined: registry.changeStudents. A class with no spreadsheet: ask for the link and store it with class.request (op sheet). classId: the class code, e.g. B2.2.",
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
    const busy = { busy: { vi: `{{Me}} đang đọc danh sách lớp ${a.classId} rồi ạ.`, en: `I am already reading the list of class ${a.classId}.` } };
    const out = await exclusive(ctx, `roster:${a.classId}`, busy, async (): Promise<ActionResult> => {
      const r = await importRoster(ctx, a.classId);
      if (r.status === "not-configured") {
        return notDone({ vi: `Lớp ${a.classId} chưa có bảng tính nên {{me}} chưa đọc được danh sách ạ. {{You}} gửi {{me}} link bảng tính của lớp nhé.`, en: `Class ${a.classId} has no spreadsheet yet, so I cannot read its list. Please send me its link.` }, { why: r.message.vi, need: "link bảng tính của lớp (class.request, op sheet)" });
      }
      if (r.status !== "needs-approval") return r.status === "empty" ? notDone(r.message, { why: "tab danh sách của lớp chưa có tên nào", need: "danh sách học viên trong bảng tính" }) : { ...biMessage(r.message), data: { names: namesOf(ctx, a.classId) } };
      // A later import changes students: it goes to the control room for approval, never to anywhere else.
      if (controlRoom(ctx, { vi: `duyệt thay đổi danh sách lớp ${a.classId}`, en: `approving the changed list of class ${a.classId}` }) === undefined) {
        return notDone({ vi: `Danh sách lớp ${a.classId} có thay đổi nhưng chưa chọn nhóm điều hành nên {{me}} chưa hỏi duyệt được ạ.`, en: `The list of class ${a.classId} has changed, but no control group is chosen, so I could not ask for approval.` }, { why: "chưa chọn nhóm điều hành", need: "chọn nhóm điều hành trên Bảng điều khiển" });
      }
      const o = await ctx.pack.run({
        action: "registry.applyRoster", args: { classId: a.classId, gen: rosterGeneration(ctx, a.classId), rows: r.rows, summary: r.summary }, requester: actx.requester, agreed: decides(ctx, actx.requester), reason: `roster import ${a.classId}`,
      });
      if (o.askId !== undefined) noteRosterAsk(ctx, a.classId, o.askId);
      return o.messageVi !== undefined ? saidBy(o) : biMessage(r.message);
    });
    return "busy" in out ? notDone(out.busy, { why: "đang đọc rồi", keep: false }) : out;
  },
}));

const FILE_VI: Record<string, string> = {
  failing: "Nhưng Google Sheets đang không phản hồi nên {{me}} chưa sửa được trong file của lớp, lát nữa {{you}} nhắc lại giúp {{me}}.",
  changed: "{{Me}} sửa luôn trong tab danh sách của file lớp rồi.",
  "not-allowed": "File lớp thì {{me}} chưa sửa, vì cài đặt đang chỉ cho {{me}} ghi vào tab riêng của {{me}}.",
  "no-tab": "File lớp {{me}} không thấy tab danh sách nên chưa sửa ở đó.",
};
const FILE_EN: Record<string, string> = { failing: "But Google Sheets is not answering, so the class's file is not changed yet; tell me again later.", changed: "I changed the list in the class's file too.", "not-allowed": "I did not change the class's file: the settings let me write only in my own tab.", "no-tab": "I found no list tab in the class's file, so nothing changed there." };

const changeStudentsAction = staffTool(defineAction({
  id: "registry.changeStudents",
  feature: FEATURE_ID,
  description: {
    vi: "Bạn nào nghỉ hẳn khỏi lớp, bạn nào mới vào lớp: đổi danh sách học viên của lớp, sửa luôn tab DANH SÁCH trong file Google Sheets của lớp. Nói bạn nào quay lại học thì để ở join. Chỉ nghỉ một buổi hay xin hoãn thì không phải việc này. classId: mã lớp; leave: tên các bạn nghỉ hẳn (bạn nghỉ từ trước mà trong file còn nằm giữa danh sách thì cũng gọi để chuyển xuống cuối); join: tên các bạn vào lớp.",
    en: "Who left a class for good and who joined it: changes the class's student list and the DANH SÁCH tab of its Google Sheet with it. Somebody who comes back goes in join. Not for one missed lesson. classId: the class code; leave: who left (also somebody who left before and still stands among the others in the file, to move them to the bottom); join: who joined.",
  },
  examples: [{ vi: "lớp B1.9 bạn An với bạn Minh nghỉ luôn từ hôm nay, thêm mới bạn Gia Hân", en: "An and Minh have left B1.9 for good as of today, add Gia Hân" }, { vi: "Khôi vào lớp B2.2 từ 22/12 nhé", en: "Khôi joins B2.2 from 22/12" }],
  args: z.object({ classId: zSaidClass, leave: z.array(z.string().min(1).max(100)).max(40).default([]), join: z.array(z.string().min(2).max(100)).max(40).default([]), nonce }),
  permission: ["role:bql", "role:admin"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Đổi danh sách lớp ${a.classId}: nghỉ ${a.leave.join(", ") || "không ai"}; vào ${a.join.join(", ") || "không ai"}`,
  describeEn: (a) => `Change the list of ${a.classId}: left ${a.leave.join(", ") || "nobody"}; joined ${a.join.join(", ") || "nobody"}`,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const busy = { busy: { vi: `{{Me}} đang sửa danh sách lớp ${a.classId} rồi ạ.`, en: `I am already changing the list of ${a.classId}.` } };
    const out = await exclusive(ctx, `roster:${a.classId}`, busy, async (): Promise<ActionResult> => {
      const leave: StudentRecord[] = [];
      const absent: string[] = [];
      for (const name of a.leave) {
        const all = ctx.pack.students.list(a.classId, { includeInactive: true });
        const now = findStudent(ctx, a.classId, name);
        // Somebody who left before: their row in the file may still stand among the others.
        const gone = now.ok ? now : studentAmong(ctx, all.filter((s) => !s.active), name);
        const f = gone.ok ? gone : now;
        // Nobody of the class is called that, or nearly: there is nobody to take off the list.
        const near = gone.ok ? undefined : studentAmong(ctx, all, name);
        if (near?.ok === false && near.options.length === 0 && all.some((s) => s.active)) {
          absent.push(name);
          continue;
        }
        // One name that is not clear: nobody is moved, or half of what was said would be done.
        if (!f.ok) return f.result;
        if (!leave.some((s) => s.id === f.student.id)) leave.push(f.student);
      }
      const here = ctx.pack.students.list(a.classId);
      const names = [...new Set(a.join.map((n) => normalizeVi(n)))];
      const already = names.filter((n) => here.some((s) => normalizeVi(s.name).toLowerCase() === n.toLowerCase()));
      const join = names.filter((n) => !already.includes(n));
      const nobody: Bi = { vi: `${absent.join(", ")} vốn không có trong danh sách lớp ${a.classId} nên không phải bỏ gì ạ.`, en: `${absent.join(", ")} was not on the list of ${a.classId}, so there is nothing to remove.` };
      if (leave.length + join.length === 0) {
        if (absent.length > 0) return { ...biMessage(nobody), data: { ok: true, notOnTheList: absent } };
        return already.length > 0
          ? { ...biMessage({ vi: `${already.join(", ")} có trong danh sách lớp ${a.classId} rồi ạ.`, en: `${already.join(", ")} is on the list of ${a.classId} already.` }), data: { already } }
          : notDone({ vi: `Lớp ${a.classId} bạn nào nghỉ, bạn nào vào ạ?`, en: `Who left ${a.classId}, and who joined?` }, { why: "chưa có tên bạn nào", need: "tên các bạn" });
      }
      const r = await changeStudents(ctx, a.classId, leave, join);
      const share = ctx.pack.google.email() ?? "tài khoản Google của {{me}}";
      const fileVi = r.file === undefined ? "Lớp chưa có link file nên {{me}} chỉ sửa trong sổ của {{me}}." : (FILE_VI[r.file] ?? `Nhưng {{me}} chưa sửa được trong file của lớp; file cần chia sẻ cho ${share} với quyền chỉnh sửa.`);
      const fileEn = r.file === undefined ? "The class has no file link, so only my own list changed." : (FILE_EN[r.file] ?? `But I could not change the class's file; it must be shared with ${share} as editor.`);
      const part = (n: string[], vi: string): string[] => (n.length > 0 ? [`${vi} ${n.join(", ")}`] : []);
      return {
        ...biMessage({
          vi: `Lớp ${a.classId}: ${[...part(r.left, "đã cho nghỉ"), ...part(r.joined, "đã thêm")].join("; ")}. Giờ lớp có ${r.count} bạn. ${fileVi}${r.file === "changed" && r.left.length > 0 ? " Bạn nghỉ {{me}} chuyển xuống cuối tab, có ghi ngày nghỉ." : ""}${r.file === "changed" && r.missing.length > 0 ? ` Riêng ${r.missing.join(", ")} {{me}} chưa sửa được trong tab đó, {{you}} xem giúp {{me}}.` : ""}${absent.length > 0 ? ` ${nobody.vi}` : ""}`,
          en: `${a.classId}: ${[...part(r.left, "removed"), ...part(r.joined, "added")].join("; ")}. The class now has ${r.count} students. ${fileEn}${r.file === "changed" && r.left.length > 0 ? " Those who left are at the bottom of the tab, with the date." : ""}${r.file === "changed" && r.missing.length > 0 ? ` In that tab I could not change ${r.missing.join(", ")}; please have a look.` : ""}${absent.length > 0 ? ` ${nobody.en}` : ""}`,
        }),
        data: { ...r, file: fileVi.replaceAll("{{me}}", "em").replaceAll("{{Me}}", "Em"), ...(already.length > 0 ? { already } : {}) },
      };
    });
    return "busy" in out ? notDone(out.busy, { why: "đang sửa rồi", keep: false }) : out;
  },
}));

const applyRosterAction = defineAction({
  id: "registry.applyRoster",
  feature: FEATURE_ID,
  // A step of "nhập danh sách" (its rows come from the import), never a command of its own.
  internal: true,
  args: z.object({ classId: zClassId, gen: z.number().int().min(0), rows: z.array(z.object({ name: z.string().min(1), row: z.number().int().min(1) })).min(1), summary: zBi }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.gen}:${rowsDigest(a.rows)}`,
  // Approval applies in every mode; the control room decides.
  requiresApproval: { role: "bql" },
  describeVi: (a) => `${a.summary.vi}\nDuyệt để cập nhật danh sách lớp ${a.classId}.`,
  describeEn: (a) => `${a.summary.en}\nApprove to update the list of class ${a.classId}.`,
  async run(actx, a) {
    const ctx = needCtx(actx);
    // In shadow the approval is skipped by the bus, so nothing may change: the change is only described.
    if (actx.mode === "shadow") {
      return Promise.resolve(biMessage({ vi: `(Chế độ thử) Chưa áp dụng thay đổi danh sách lớp ${a.classId}:\n${a.summary.vi}`, en: `(Trial mode) The change to the list of class ${a.classId} was not applied:\n${a.summary.en}` }));
    }
    const done = applyRosterRows(ctx, a.classId, a.rows);
    await readUnplaced(ctx);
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

/** Only cô Hà, cô Hiền and Tri change which groups Vinh works in and which families he writes to. */
const MANAGEMENT = ["role:bql", "role:admin"] as const;
const inTrial = (): ActionResult => notDone({ vi: "Sổ nhóm đang ở chế độ thử nên {{me}} chưa làm được ạ.", en: "The group registry is in trial mode, so I cannot do this yet." }, { why: "sổ nhóm đang ở chế độ thử", need: "bật tính năng sổ nhóm trên Bảng điều khiển" });
/** A change to groups or families: nothing happens in trial mode. */
const change = <A>(fn: (ctx: Ctx, a: A, by: string) => Said | Promise<Said>) => async (actx: ActionCtx, a: A): Promise<ActionResult> =>
  actx.mode === "shadow" ? inTrial() : saidOf(await fn(needCtx(actx), a, byOf(actx.requester)));

const addGroupsAction = staffTool(defineAction({
  id: "registry.addGroups",
  feature: FEATURE_ID,
  description: {
    vi: "Nhận lại các nhóm của một lớp, hoặc một nhóm. Nhóm có tên rõ (B1.9 NHÓM CHÍNH, GV B1.9, B1.9. tên bạn) thì {{me}} tự nhận, không cần ai báo; chỉ dùng khi người ta bảo thêm nhóm, hoặc nhóm trước đây đã bỏ. classId: mã lớp, để thêm mọi nhóm của lớp; name: tên một nhóm, nguyên văn (khi chỉ thêm một nhóm).",
    en: "Takes in a class's groups, or one group. A group with a plain name (B1.9 NHÓM CHÍNH, GV B1.9, B1.9. the child) counts by itself and nobody has to say so; for when somebody asks for it, or for a group removed before. classId: the class code, for all its groups; name: one group's name word for word (to add just that one).",
  },
  examples: [{ vi: "thêm nhóm lớp B1.9 giúp cô", en: "add the groups of B1.9" }, { vi: "thêm nhóm B1.9 Nguyễn An", en: "add the group B1.9 Nguyễn An" }],
  reach: "multi",
  args: z.object({ classId: zSaidClass.optional(), name: z.string().min(1).max(200).optional(), nonce }),
  permission: [...MANAGEMENT],
  // The person who may approve is the one who says it, and it is undone by one sentence ("bỏ nhóm …"): nobody else is asked.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: change((ctx, a: { classId?: string | undefined; name?: string | undefined }, by) =>
    addGroups(ctx, { ...(a.classId !== undefined ? { classId: a.classId } : {}), ...(a.name !== undefined ? { name: a.name } : {}) }, by)),
}));

const dropGroupAction = staffTool(defineAction({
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
  run: change((ctx, a: { name: string }, by) => dropGroup(ctx, a.name, by)),
}));

const setGroupAction = staffTool(defineAction({
  id: "registry.setGroup",
  feature: FEATURE_ID,
  description: {
    vi: "Nói một nhóm Zalo là nhóm chính, nhóm giáo viên của lớp nào, hay nhóm riêng của bạn nào, khi tên nhóm không nói rõ hoặc khi trả lời câu {{me}} hỏi về nhóm. name: tên nhóm, nguyên văn; kind: main, teachers hoặc private; classId: mã lớp; student: tên bạn (khi là private).",
    en: "Says that a Zalo group is a class's main or teacher group, or one student's private group, when its name does not or in answer to my question about it. name: the group's name, word for word; kind: main, teachers or private; classId: the class code; student: the student's name (for private).",
  },
  examples: [{ vi: "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", en: "the group Cô Lan và Vinh is the teacher group of B1.9" }, { vi: "nhóm Học vui là nhóm chính của IE8 đó", en: "the group Học vui is the main group of IE8" }],
  reach: "multi",
  args: z.object({ name: z.string().min(1).max(200), kind: z.enum(["main", "teachers", "private"]), classId: zSaidClass, student: z.string().min(1).max(100).optional(), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: change((ctx, a: { name: string; kind: "main" | "teachers" | "private"; classId: string; student?: string | undefined }, by) =>
    setGroup(ctx, { name: a.name, kind: a.kind, classId: a.classId, ...(a.student !== undefined ? { student: a.student } : {}) }, by)),
}));

const agreeGroupsAction = staffTool(defineAction({
  id: "registry.agreeGroups",
  feature: FEATURE_ID,
  description: {
    vi: "Khi người ta đồng ý với danh sách nhóm Zalo {{me}} vừa đoán (“mấy nhóm này chắc là của lớp…”): ghi nhận cả danh sách một lần. except: tên những nhóm họ nói không đúng, nguyên văn; nhóm nào họ nói là của ai thì ghi tiếp bằng registry.setGroup.",
    en: "When they agree with the list of Zalo groups I guessed (“I think these groups belong to…”): registers the whole list at once. except: the names of the groups they say are wrong, word for word; what they say those are goes to registry.setGroup.",
  },
  examples: [{ vi: "ừ đúng rồi em", en: "yes, that is right" }, { vi: "đúng, trừ nhóm Học vui là của bạn Minh", en: "right, except Học vui, that one is Minh's" }],
  reach: "multi",
  args: z.object({ except: z.array(z.string().min(1).max(200)).max(40).default([]), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: change((ctx, a: { except: string[] }, by) => {
    const { names, unknown } = agreeGuesses(ctx, a.except, by);
    if (unknown !== undefined) return { vi: `Nhóm “${unknown}” là nhóm nào trong mấy nhóm {{me}} vừa kể ạ? {{Me}} chưa ghi nhận nhóm nào.`, en: `Which of the groups I listed is “${unknown}”? I have registered none yet.`, not: { why: "không thấy nhóm này trong danh sách vừa hỏi", need: "tên nhóm như trong tin em hỏi" } };
    if (names.length === 0) return { vi: "{{Me}} không còn nhóm nào đang chờ xác nhận ạ.", en: "No group is waiting for a yes.", not: { why: "không có nhóm nào đang chờ lời đồng ý" } };
    const list = names.map((n) => `“${n}”`).join(", ");
    return { vi: `Dạ {{me}} ghi nhận rồi ạ: ${list}.`, en: `Noted: ${list}.` };
  }),
}));

const familyVoiceAction = staffTool(defineAction({
  id: "family.voice",
  feature: FEATURE_ID,
  description: {
    vi: "Thôi nhắn trong nhóm riêng của một nhà (on false), hoặc nhắn lại (on true). Nhóm riêng nào nhận ra là {{me}} nhắn được sẵn, không cần ai báo từng nhà; ai nói đã trao đổi với nhà nào thì cũng là on true. classId: mã lớp; students: tên các học sinh, nguyên văn; bỏ trống students khi nói cả lớp.",
    en: "Stops writing in a family's private group (on false), or writes there again (on true). Every recognised private group is on by itself, nobody has to report family by family; when somebody says a family has been told, that is on true too. classId: the class code; students: the students' names, word for word; leave students out for the whole class.",
  },
  examples: [
    { vi: "ngừng nhắn nhà Minh lớp B1.9", en: "stop writing to the family of Minh in B1.9" },
    { vi: "nhắn lại nhà Minh lớp B1.9 nhé", en: "write to the family of Minh in B1.9 again" },
  ],
  reach: "multi",
  args: z.object({ classId: zSaidClass, students: z.array(z.string().min(1).max(100)).max(40).optional(), on: z.boolean().default(true), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  // Undone by one sentence.
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: change((ctx, a: { classId: string; students?: string[] | undefined; on: boolean }, by) =>
    familyVoice(ctx, { classId: a.classId, on: a.on, ...(a.students !== undefined && a.students.length > 0 ? { students: a.students } : {}) }, by)),
}));

export const registryActions = [syncAction, listUnmatchedAction, showRosterAction, importRosterAction, changeStudentsAction, applyRosterAction, addGroupsAction, dropGroupAction, setGroupAction, agreeGroupsAction, familyVoiceAction];
