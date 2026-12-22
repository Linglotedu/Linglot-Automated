import { compactVi, foldVi, type Bi, type GroupRecord, type IncomingEvent } from "@linglot/core";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import { inferMemberRole, looksLikeStaffName, staffNameOf } from "../../src/member-roles.js";
import { recognizeGroup, type Recognition } from "../../src/recognition.js";
import { studentAmong } from "../../src/student-person.js";
import type { StudentRecord } from "../../src/students.js";
import { classifyOne, dropAnchor, recheckDoubtful, settleTwins } from "./classify.js";
import { confirmClaim, lastAsked, settingsOf, settleAs, storeOf, syncQuietly, type Ctx } from "./engine.js";
import type { RegistrySettings } from "./settings.js";
import { codeOf } from "./store.js";

const byPerson = (g: GroupRecord): boolean => g.confirmed && g.evidence?.source === "person";

/**
 * What cô Hà and cô Hiền say about groups and families in the operations group: "thêm nhóm lớp B1.9",
 * "bỏ nhóm B1.9 Nguyễn A", "nhóm … là nhóm giáo viên lớp B1.9", "ngừng nhắn nhà Minh lớp B1.9". Each is answered in a
 * sentence or two, without codes unless a name still has to be picked.
 */

const namesOf = (ctx: Ctx): RegistrySettings["names"] => settingsOf(ctx).names;
const person = (by: string, at: Date, what: string) => ({ source: "person" as const, detail: `${what}, theo ${by}`, at });
const list = (items: string[]): string => items.join(", ");
const quoted = (items: string[]): string => items.map((n) => `“${n}”`).join(", ");

type Candidate = { group: GroupRecord; rec: Recognition };

/** The active groups that are of the class, or whose name says so (also one a person had taken out before). */
function candidates(ctx: Ctx, classId: string): Candidate[] {
  const names = namesOf(ctx);
  return ctx.directory
    .activeGroups()
    .map((group) => ({ group, rec: recognizeGroup(group.name, names) }))
    .filter((x) => (x.group.classId === classId && x.group.kind !== "unknown") || x.rec.classId === classId);
}

/**
 * Whose private group is which in a class, who has none, and the groups that may be the class's but are nobody's yet. `all`: the
 * person sees every class, so groups that name no class are told too; anyone else hears only of this class's.
 */
export function classGroups(ctx: Ctx, classId: string, all: boolean): { privateGroups: Record<string, string[]>; withoutGroup: string[]; unplaced: string[] } {
  const privateGroups: Record<string, string[]> = {};
  const withoutGroup: string[] = [];
  for (const s of ctx.pack.students.list(classId)) {
    const groups = ctx.directory.groupsOfSubject(s.id).filter((g) => g.kind === "private" || g.kind === "one_to_one").map((g) => g.name);
    if (groups.length > 0) privateGroups[s.name] = groups;
    else withoutGroup.push(s.name);
  }
  const ofClass = candidates(ctx, classId).filter((c) => kindOf(c) === "private" && c.group.subjectId === undefined).map((c) => c.group);
  const { controlGroupId, testGroupId } = ctx.pack.pinned();
  const unknown = ctx.directory.activeGroups().filter((g) => g.kind === "unknown" && g.zaloId !== controlGroupId && g.zaloId !== testGroupId && (g.classId === undefined ? all : g.classId === classId));
  return { privateGroups, withoutGroup, unplaced: [...new Set([...ofClass, ...unknown].map((g) => g.name))].slice(0, 15) };
}

/** The account's groups are read again when the class has none yet: it may have been added to them a minute ago. */
async function freshCandidates(ctx: Ctx, classId: string): Promise<Candidate[]> {
  const found = candidates(ctx, classId);
  if (found.length > 0) return found;
  await syncQuietly(ctx, "groups could not be read again");
  return candidates(ctx, classId);
}

/** What a group is taken to be: a person's word first, then its name. */
const kindOf = ({ group, rec }: Candidate): GroupRecord["kind"] => (group.confirmed && group.kind !== "unknown" ? group.kind : rec.kind === "unknown" ? group.kind : rec.kind);

type Added = { main: string[]; teachers: string[]; families: string[]; twice: { vi: string; en: string; names: string[] }[]; ask: { name: string; code: string }[] };

function confirmOne(ctx: Ctx, c: Candidate, classId: string, by: string, out: Added): void {
  const { group, rec } = c;
  const at = ctx.clock.now();
  const kind = kindOf(c);
  if (kind === "main" || kind === "teachers") {
    if (!byPerson(group) || group.kind !== kind) settleAs(ctx, group.zaloId, { kind, classId }, `xác nhận nhóm, theo ${by}`, by);
    (kind === "main" ? out.main : out.teachers).push(group.name);
    return;
  }
  if (kind !== "private") return;
  let g = group;
  if (g.confirmed && g.kind === "unknown") {
    // Taken out by a person before and asked for again: its name is read afresh.
    const hit = matchStudent(rec.studentName ?? g.name, ctx.pack.students.list(classId));
    const sure = hit.id !== undefined && hit.score >= DEFAULT_THRESHOLDS.apply;
    ctx.directory.classifyGroup(g.zaloId, { kind: "private", classId, ...(sure ? { subjectId: hit.id as string } : {}), confidence: 1, evidence: person(by, at, "thêm lại nhóm") });
    ctx.directory.setVoice(g.zaloId, true, by);
  } else if (!g.confirmed) classifyOne(ctx, g);
  g = ctx.directory.group(g.zaloId) as GroupRecord;
  const student = g.subjectId === undefined ? undefined : ctx.pack.students.get(g.subjectId);
  if (student) {
    if (!byPerson(g)) ctx.directory.confirmGroup(g.zaloId, by);
    storeOf(ctx).close(g.zaloId, "confirmed", at, by);
    ctx.pack.groupClassified({ groupId: g.zaloId, kind: "private", classId });
    out.families.push(student.name);
    return;
  }
  const store = storeOf(ctx);
  const item = store.openFor(g.zaloId) ?? store.propose({ groupId: g.zaloId, classId, candidateName: rec.studentName ?? g.name, studentId: null, score: 0 }, at);
  out.ask.push({ name: g.name, code: codeOf(item.id) });
}

/** The class has no teacher on record: who they are is asked, with the "Gv - …" names seen in its teacher group, never assumed. */
async function teacherHint(ctx: Ctx, classId: string): Promise<Bi | undefined> {
  if (ctx.pack.classes.get(classId)?.gvId !== undefined) return undefined;
  const to = ctx.directory.groupsOfClass(classId).find((g) => g.kind === "teachers" && g.confirmed);
  let seen: string[] = [];
  if (to) {
    try {
      seen = (await ctx.pack.channel.groupMembers(to.zaloId)).filter((m) => !m.isSelf && looksLikeStaffName(m.displayName)).map((m) => staffNameOf(m.displayName));
    } catch {
      // The names only help; the question stands without them.
    }
  }
  return {
    vi: `Lớp ${classId} {{me}} chưa biết ai là giáo viên${seen.length > 0 ? ` (trong nhóm giáo viên có ${list(seen)})` : ""}. Ai dạy chính, ai trợ giảng ạ?`,
    en: `I do not know yet who teaches ${classId}${seen.length > 0 ? ` (its teacher group has ${list(seen)})` : ""}. Who is the main teacher, and who assists?`,
  };
}

/** What to say; `not`: nothing (or not everything) was done, why, and what is missing. */
export type Said = Bi & { not?: { why: string; need?: string; facts?: Record<string, unknown> } };
const undone = (b: Bi, why: string, need?: string, facts?: Record<string, unknown>): Said => ({ ...b, not: { why, ...(need !== undefined ? { need } : {}), ...(facts ? { facts } : {}) } });

/** No group of that name: those whose name shares its words are given, for the person to pick. */
function noGroup(ctx: Ctx, name: string): Said {
  const words = foldVi(name).split(/[^\p{L}\p{N}.]+/u).filter((w) => w.length > 1 && !["nhom", "lop", "group", "class"].includes(w));
  const near = ctx.directory
    .activeGroups()
    .map((g) => ({ g, hits: words.filter((w) => foldVi(g.name).split(/[^\p{L}\p{N}.]+/u).includes(w)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 4)
    .map((x) => x.g.name);
  return undone(
    near.length > 0
      ? { vi: `Nhóm “${name}” {{me}} chưa thấy ạ, có phải ${quoted(near)} không?`, en: `I see no group called “${name}”. Is it ${quoted(near)}?` }
      : { vi: `Nhóm “${name}” {{me}} chưa thấy ạ, chắc tài khoản Linglot chưa được thêm vào nhóm đó.`, en: `I see no group called “${name}”; the Linglot account may not have been added to it.` },
    "không có nhóm nào tên này mà em đang ở trong",
    "đúng tên nhóm, hoặc thêm tài khoản Linglot vào nhóm",
    { candidates: near },
  );
}

/** One group by its name as typed: the same letters, or the same class and student ("B1.9 Nguyễn A" for "B1.9. Nguyễn A"). */
function groupByName(ctx: Ctx, name: string): GroupRecord[] {
  const same = ctx.directory.activeGroups().filter((g) => compactVi(g.name) === compactVi(name) && g.kind !== "control" && g.kind !== "test");
  if (same.length > 0) return same;
  const rec = recognizeGroup(name, namesOf(ctx));
  if (rec.classId === undefined || rec.studentName === undefined) return [];
  const wanted = foldVi(rec.studentName);
  return candidates(ctx, rec.classId).filter((x) => x.rec.studentName !== undefined && foldVi(x.rec.studentName) === wanted).map((x) => x.group);
}

/** The one group of that name; else what to say: none, or `several` (how many share it). */
function oneGroup(ctx: Ctx, name: string, several: (n: number) => Bi): { group: GroupRecord } | { said: Said } {
  const hits = groupByName(ctx, name);
  const group = hits[0];
  if (!group) return { said: noGroup(ctx, name) };
  return hits.length > 1 ? { said: undone(several(hits.length), "nhiều nhóm cùng tên", "tên nhóm khác nhau") } : { group };
}

/** "thêm nhóm lớp B1.9" (every group of the class), or one group by its name. */
export async function addGroups(ctx: Ctx, o: { classId?: string; name?: string }, by: string): Promise<Said> {
  const out: Added = { main: [], teachers: [], families: [], twice: [], ask: [] };
  let classId = o.classId;
  if (o.name !== undefined) {
    const name = o.name;
    const one = oneGroup(ctx, name, (n) => ({ vi: `Có ${n} nhóm cùng tên “${name}” nên {{me}} chưa biết thêm nhóm nào ạ. {{You}} đổi tên một nhóm cho khác đi giúp {{me}} nhé.`, en: `${n} groups are called “${name}”, so I do not know which to add. Please rename one of them.` }));
    if ("said" in one) return one.said;
    const only = one.group;
    const rec = recognizeGroup(only.name, namesOf(ctx));
    // The centre-wide staff group (GV LINGLOT ONLINE) belongs to no class. Its name is enough for Vinh to read it. The send gate
    // never lets anything be written there, confirmed or not.
    if (rec.kind === "staff" || (only.kind === "staff" && only.classId === undefined)) {
      if (!(byPerson(only) && only.kind === "staff")) {
        settleAs(ctx, only.zaloId, { kind: "staff" }, `xác nhận nhóm giáo viên chung, theo ${by}`, by);
        // Its members are the centre's people: the groups they are in need no question any more.
        recheckDoubtful(ctx);
      }
      return {
        vi: `Dạ {{me}} ghi nhận nhóm “${only.name}” là nhóm giáo viên chung của trung tâm ạ. {{Me}} chỉ đọc tin báo học sinh vắng, vào muộn trong đó, không bao giờ nhắn vào nhóm.`,
        en: `Done: “${only.name}” is the centre-wide staff group. I only read the absence and lateness lines in it and never write there.`,
      };
    }
    classId = rec.classId ?? only.classId;
    if (classId === undefined && (rec.learnerName !== undefined || only.kind === "one_to_one")) {
      const kind = rec.kind === "teachers" ? "teachers" : "one_to_one";
      settleAs(ctx, only.zaloId, { kind, ...(only.kind === kind && only.subjectId ? { subjectId: only.subjectId } : {}) }, `xác nhận nhóm 1-1, theo ${by}`, by);
      return kind === "teachers"
        ? { vi: `Dạ {{me}} ghi nhận “${only.name}” là nhóm giáo viên của bạn học 1-1 ${rec.learnerName ?? ""} ạ.`, en: `Noted: “${only.name}” is the teachers' group of the 1-1 learner ${rec.learnerName ?? ""}.` }
        : { vi: `Dạ {{me}} ghi nhận “${only.name}” là nhóm của bạn học 1-1 ${rec.learnerName ?? ""} ạ.`, en: `Noted: “${only.name}” is the chat of the 1-1 learner ${rec.learnerName ?? ""}.` };
    }
    if (classId === undefined) {
      return undone({ vi: `Nhóm “${only.name}” là nhóm của lớp nào ạ, nhóm chính hay nhóm giáo viên?`, en: `Which class does “${only.name}” belong to, and is it the main group or the teacher group?` }, "tên nhóm không nói rõ là lớp nào", "lớp nào, nhóm chính hay nhóm giáo viên (registry.setGroup)", { group: only.name });
    }
    confirmOne(ctx, { group: only, rec }, classId, by, out);
  } else if (classId !== undefined) {
    const found = await freshCandidates(ctx, classId);
    if (found.length === 0) {
      return undone({ vi: `{{Me}} chưa thấy nhóm nào của lớp ${classId} ạ. {{You}} thêm tài khoản Linglot vào các nhóm của lớp giúp {{me}} nhé, thêm xong {{me}} nhận ra ngay.`, en: `I see no group of class ${classId} yet. Please add the Linglot account to its groups; I will recognise them.` }, "chưa ở trong nhóm nào của lớp này", "thêm tài khoản Linglot vào nhóm của lớp");
    }
    for (const kind of ["main", "teachers"] as const) {
      const same = found.filter((x) => kindOf(x) === kind);
      const settled = same.filter((x) => x.group.confirmed);
      if (same.length > 1 && settled.length !== 1) out.twice.push({ vi: kind === "main" ? "nhóm chính" : "nhóm giáo viên", en: kind === "main" ? "main groups" : "teacher groups", names: same.map((x) => x.group.name) });
      else for (const x of settled.length === 1 ? settled : same) confirmOne(ctx, x, classId, by, out);
    }
    for (const x of found.filter((y) => kindOf(y) === "private")) confirmOne(ctx, x, classId, by, out);
  }
  if (classId === undefined) return undone({ vi: "Nhóm nào, hay các nhóm của lớp nào ạ?", en: "Which group, or the groups of which class?" }, "chưa rõ nhóm nào", "tên nhóm hoặc lớp");

  const vi: string[] = [];
  const en: string[] = [];
  const said: Bi[] = [
    ...(out.main.length > 0 ? [{ vi: "nhóm chính", en: "the main group" }] : []),
    ...(out.teachers.length > 0 ? [{ vi: "nhóm giáo viên", en: "the teacher group" }] : []),
    ...(out.families.length > 0 ? [{ vi: `nhóm riêng của ${list(out.families)}`, en: `the private group${out.families.length > 1 ? "s" : ""} of ${list(out.families)}` }] : []),
  ];
  if (said.length > 0) {
    vi.push(`Dạ {{me}} ghi nhận lớp ${classId}: ${said.map((s) => s.vi).join("; ")} rồi ạ.`);
    en.push(`Done for ${classId}: ${said.map((s) => s.en).join("; ")}.`);
  }
  for (const t of out.twice) {
    vi.push(`Lớp có ${t.names.length} ${t.vi} (${quoted(t.names)}) nên {{me}} chưa nhận nhóm nào. Nhóm nào thừa ạ?`);
    en.push(`It has ${t.names.length} ${t.en} (${quoted(t.names)}), so I took neither. Which one is spare?`);
  }
  const first = out.ask[0];
  if (first) {
    const names = out.ask.map((a) => `“${a.name}” (${a.code})`).join(", ");
    vi.push(`Còn ${out.ask.length} nhóm {{me}} chưa chắc là bạn nào: ${names}. Mỗi nhóm là của bạn nào ạ?`);
    en.push(`${out.ask.length} group(s) I cannot place: ${names}. Whose group is each?`);
  }
  const hint = out.teachers.length + out.main.length > 0 ? await teacherHint(ctx, classId) : undefined;
  if (hint) {
    vi.push(hint.vi);
    en.push(hint.en);
  }
  if (vi.length === 0) return undone({ vi: `Các nhóm của lớp ${classId} {{me}} chưa nhận ra được nhóm nào ạ. Nhóm nào là nhóm chính ạ?`, en: `I could not recognise any group of ${classId}. Which one is its main group?` }, "không nhận ra nhóm nào qua tên", "tên nhóm chính, nhóm giáo viên");
  const text: Bi = { vi: vi.join(" "), en: en.join(" ") };
  return said.length > 0 ? text : undone(text, "chưa nhận được nhóm nào", "nhóm nào đúng, của bạn nào");
}

/**
 * "mấy nhóm đó đúng hết rồi": the groups he knew nobody in, as named in the latest question that was really sent. Never one found
 * since, and never the centre's staff group, whose members vouch for others: that one a person names.
 */
export function confirmStrangers(ctx: Ctx, by: string): Said {
  const last = lastAsked(ctx);
  const items = last.filter((p) => p.detail.stranger !== undefined && p.detail.staff === undefined);
  const staff = last.find((p) => p.detail.staff !== undefined);
  if (items.length === 0 && staff) {
    const name = ctx.directory.group(staff.groupId)?.name ?? staff.candidateName;
    return undone({ vi: `Riêng nhóm giáo viên chung thì {{you}} nói rõ tên giúp {{me}} ạ: “thêm nhóm ${name}”.`, en: `For the centre's staff group please say its name: “add the group ${name}”.` }, "nhóm giáo viên chung phải được gọi đúng tên", `thêm nhóm ${name} (registry.addGroups, name)`);
  }
  if (items.length === 0) return undone({ vi: "Không còn nhóm nào {{me}} đang hỏi ạ.", en: "I am not asking about any group at the moment." }, "không có nhóm nào đang hỏi");
  const names = items.map((p) => ctx.directory.group(p.groupId)?.name ?? p.candidateName);
  for (const p of items) confirmClaim(ctx, p, by);
  recheckDoubtful(ctx);
  return { vi: `Dạ {{me}} nhận ${names.length} nhóm rồi ạ: ${quoted(names)}.`, en: `Done, I took in ${names.length} group(s): ${quoted(names)}.` };
}

/** "bỏ nhóm B1.9 Nguyễn A": Vinh neither reads the group as the class's nor writes there any more. */
export function dropGroup(ctx: Ctx, name: string, by: string): Said {
  const one = oneGroup(ctx, name, (n) => ({ vi: `Có ${n} nhóm cùng tên “${name}” ạ. {{You}} đổi tên nhóm cần bỏ cho khác đi giúp {{me}} nhé.`, en: `${n} groups are called “${name}”. Please rename the one to remove.` }));
  if ("said" in one) return one.said;
  const g = one.group;
  const at = ctx.clock.now();
  ctx.directory.classifyGroup(g.zaloId, { kind: "unknown", confidence: 1, evidence: person(by, at, "bỏ nhóm") });
  storeOf(ctx).close(g.zaloId, "closed", at, by);
  dropAnchor(ctx, g.zaloId);
  // Nothing queued for it goes out any more; the outbox refuses the group from now on.
  ctx.pack.cancelForGroup(g.zaloId, "the group was taken out by the management");
  ctx.pack.groupClassified({ groupId: g.zaloId, kind: "unknown" });
  return { vi: `Dạ {{me}} không làm gì trong nhóm “${g.name}” nữa ạ. Cần lại thì {{you}} bảo {{me}} một câu.`, en: `I do nothing in “${g.name}” any more. Tell me when you want it back.` };
}

/** "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", "nhóm Tôm là của bạn Minh lớp B1.9": a group whose name does not say it. */
export function setGroup(ctx: Ctx, o: { name: string; kind: "main" | "teachers" | "private"; classId: string; student?: string }, by: string): Said {
  const one = oneGroup(ctx, o.name, (n) => ({ vi: `Có ${n} nhóm cùng tên “${o.name}” ạ. {{You}} đổi tên một nhóm cho khác đi giúp {{me}} nhé.`, en: `${n} groups are called “${o.name}”. Please rename one of them.` }));
  if ("said" in one) return one.said;
  const g = one.group;
  const pins = ctx.pack.pinned();
  if (g.zaloId === pins.controlGroupId || g.zaloId === pins.testGroupId || g.kind === "staff") {
    return undone({ vi: `Nhóm “${g.name}” là nhóm chung của trung tâm nên {{me}} không gắn vào lớp được ạ.`, en: `“${g.name}” is a centre-wide group, so it cannot belong to one class.` }, "đây là nhóm chung của trung tâm");
  }
  let student: StudentRecord | undefined;
  if (o.kind === "private") {
    if (o.student === undefined) return undone({ vi: `Nhóm “${g.name}” là của bạn nào lớp ${o.classId} ạ?`, en: `Whose group is “${g.name}” in ${o.classId}?` }, "chưa rõ của bạn nào", "tên học viên");
    const r = studentAmong(ctx, ctx.pack.students.list(o.classId), o.student);
    if (!r.ok) return undone({ vi: `“${o.student}” là bạn nào trong lớp ${o.classId} ạ? {{Me}} chưa thấy tên này trong danh sách lớp.`, en: `Who is “${o.student}” in ${o.classId}? I do not see the name on the class list.` }, "tên này chưa khớp danh sách lớp", "họ tên đầy đủ, hoặc danh sách lớp");
    student = r.student;
  }
  settleAs(ctx, g.zaloId, { kind: o.kind, classId: o.classId, ...(student ? { subjectId: student.id } : {}) }, `gắn nhóm, theo ${by}`, by);
  settleTwins(ctx, g.zaloId, by);
  if (student) return { vi: `Dạ {{me}} ghi nhận “${g.name}” là nhóm riêng của ${student.name} lớp ${o.classId} ạ.`, en: `Noted: “${g.name}” is the private group of ${student.name} in ${o.classId}.` };
  return { vi: `Dạ {{me}} ghi nhận “${g.name}” là ${o.kind === "main" ? "nhóm chính" : "nhóm giáo viên"} lớp ${o.classId} ạ.`, en: `Noted: “${g.name}” is the ${o.kind === "main" ? "main" : "teacher"} group of ${o.classId}.` };
}

// --- writing to a family, or not ---------------------------------------------------------------------------------------------------

/** A class with no list yet: its private groups by the child's name in their own names. */
function groupsByName(ctx: Ctx, classId: string, students: string[] | undefined): { name: string; groups: GroupRecord[] }[] {
  const all = candidates(ctx, classId).filter((x) => x.rec.kind === "private" && x.rec.studentName !== undefined);
  if (students === undefined) return all.map((x) => ({ name: x.rec.studentName as string, groups: [x.group] }));
  return students.map((name) => {
    const words = foldVi(name).split(/\s+/u);
    return { name, groups: all.filter((x) => words.every((w) => foldVi(x.rec.studentName as string).split(/\s+/u).includes(w))).map((x) => x.group) };
  });
}

/**
 * "ngừng nhắn nhà Minh lớp B1.9": Vinh writes in that private group no more until a person says otherwise ("nhắn lại nhà Minh
 * lớp B1.9"). Every private group is on from the start; nobody has to say that a family was told.
 */
export function familyVoice(ctx: Ctx, o: { classId: string; students?: string[]; on: boolean }, by: string): Said {
  const roster = ctx.pack.students.list(o.classId);
  if (roster.length === 0) {
    const found = groupsByName(ctx, o.classId, o.students);
    const hit = found.filter((f) => f.groups.length === 1);
    for (const f of hit) ctx.directory.setVoice((f.groups[0] as GroupRecord).zaloId, o.on, by);
    if (hit.length > 0 && hit.length === found.length) {
      const who = list(hit.map((f) => f.name));
      return o.on
        ? { vi: `Dạ vâng ạ, {{me}} nhắn trong nhóm riêng của nhà ${who} lớp ${o.classId} như thường.`, en: `I write in the private group of ${who} in ${o.classId} as usual.` }
        : { vi: `Dạ vâng ạ, {{me}} không nhắn trong nhóm riêng của nhà ${who} lớp ${o.classId} nữa.`, en: `I no longer write in the private group of ${who} in ${o.classId}.` };
    }
    return undone({ vi: `Lớp ${o.classId} {{me}} chưa có danh sách học viên nên chưa rõ nhóm riêng nào của nhà nào ạ. Tên nhóm là gì ạ?`, en: `I have no student list for ${o.classId} yet, so I cannot tell which private group is whose. What is the group called?` }, `lớp ${o.classId} chưa có danh sách học viên`, "tên nhóm, hoặc danh sách học viên của lớp", { done: hit.map((f) => f.name) });
  }
  const unclear: string[] = [];
  const wanted: StudentRecord[] = o.students === undefined ? [...roster] : [];
  for (const name of o.students ?? []) {
    const r = studentAmong(ctx, roster, name);
    const hit = r.ok ? r.student : undefined;
    if (hit) wanted.push(hit);
    else unclear.push(name);
  }
  const done: string[] = [];
  const missing: string[] = [];
  for (const s of wanted) ((o.on ? ctx.pack.families.turnOn(s.id, by) : ctx.pack.families.turnOff(s.id, by)) ? done : missing).push(s.name);
  const vi: string[] = [];
  const en: string[] = [];
  if (done.length > 0) {
    const who: Bi =
      o.students === undefined && missing.length === 0
        ? { vi: `cả lớp ${o.classId}`, en: `the whole class ${o.classId}` }
        : { vi: `nhà ${list(done)} lớp ${o.classId}`, en: `${list(done)} in ${o.classId}` };
    vi.push(o.on ? `Dạ vâng ạ, {{me}} nhắn trong nhóm riêng của ${who.vi} như thường.` : `Dạ vâng ạ, {{me}} không nhắn trong nhóm riêng của ${who.vi} nữa.`);
    en.push(o.on ? `I write in the private group of ${who.en} as usual.` : `I no longer write in the private group of ${who.en}.`);
  }
  if (missing.length > 0) {
    vi.push(`${list(missing)} {{me}} chưa thấy nhóm riêng nào ạ, chắc {{me}} chưa được thêm vào nhóm hoặc tên nhóm khác tên bạn.`);
    en.push(`${list(missing)}: I see no private group; I may not be in it, or it is called something else.`);
  }
  if (unclear.length > 0) {
    vi.push(`${quoted(unclear)} là bạn nào trong lớp ${o.classId} ạ?`);
    en.push(`Who is ${quoted(unclear)} in ${o.classId}?`);
  }
  const text: Bi = { vi: vi.join(" "), en: en.join(" ") };
  if (missing.length === 0 && unclear.length === 0) return text;
  return undone(text, missing.length > 0 ? "có nhà chưa thấy nhóm riêng" : "chưa rõ bạn nào", missing.length > 0 ? "tên nhóm của nhà đó (registry.setGroup, kind private)" : "họ tên đầy đủ", { done, withoutGroup: missing, unclear });
}

// --- someone nobody knows in a family's group --------------------------------------------------------------------------------------

/**
 * A member of a family's group whom nobody has placed writes there: their name may tell (the student's own name, "Me …"); if
 * not, the next weekly question to the operations group names them. Until then they hear nothing about the student (the access table).
 */
export function onUnknownWriter(ctx: Ctx, e: IncomingEvent): void {
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "private" || !g.confirmed || g.classId === undefined || g.subjectId === undefined || !ctx.directory.voiceOn(g.zaloId)) return;
  if (e.fromSelf || ctx.directory.rolesOf(e.senderId).length > 0 || ctx.pack.people.isStaffOf(e.senderId, g.classId)) return;
  const known = ctx.directory.memberRole(g.zaloId, e.senderId);
  if (known !== null && (known.role === "hs" || known.role === "ph")) return;
  const student = ctx.pack.students.get(g.subjectId);
  if (!student) return;
  const act = ctx.pack.archive.memberActivity(g.zaloId, e.senderId, 30);
  const guess = inferMemberRole({ name: e.senderName, messages: act.texts, homeworkPhotos: act.attachments }, student.name);
  if (guess.role !== "unknown") {
    // Vinh recognises people by himself here on purpose (the owner's wish). It is safe because the guess can only say "parent"
    // or "student" (never a staff role, `MemberRole`), only in a private group confirmed for this very child, where
    // everyone is that family; and what a person says later wins (the directory never lets a guess replace it).
    ctx.directory.setMemberRole(g.zaloId, e.senderId, { role: guess.role, subjectId: student.id, confidence: guess.confidence, evidence: { source: "rule", detail: guess.evidence, at: ctx.clock.now() } });
    return;
  }
  const store = storeOf(ctx);
  // One item per person and group, beside the group's own.
  const key = `${g.zaloId}|${e.senderId}`;
  if (store.getState(`person-asked:${key}`) !== undefined) return;
  store.setState(`person-asked:${key}`, ctx.clock.now().toISOString());
  const name = e.senderName.trim() === "" ? "(không có tên)" : e.senderName.trim();
  // Not a question of its own: it goes into the weekly one with whatever else is doubtful.
  store.propose(
    { groupId: key, classId: g.classId, candidateName: name, studentId: student.id, score: 0, kind: "person", detail: { groupId: g.zaloId, personId: e.senderId, studentName: student.name } },
    ctx.clock.now(),
  );
}

const PARENT = ["phu huynh", "me", "bo", "ba me", "bo me", "parent", "mother", "father"];
const STUDENT = ["hoc sinh", "hoc vien", "student"];
const STAFF = ["giao vien", "gv", "tro giang", "ta", "teacher", "staff"];
const STRANGER = ["nguoi la", "khong biet", "khong quen", "stranger", "unknown"];

/** The answer to a question about a person (`word`: folded); undefined when it is none of the words asked for. */
export function placePerson(ctx: Ctx, p: { detail: Record<string, string>; candidateName: string; proposedStudentId: string | null }, word: string, by: string): Bi | undefined {
  const { groupId = "", personId = "", studentName = "" } = p.detail;
  const role = PARENT.includes(word) ? "ph" : STUDENT.includes(word) ? "hs" : undefined;
  if (role !== undefined) {
    ctx.directory.setMemberRole(groupId, personId, {
      role, ...(p.proposedStudentId !== null ? { subjectId: p.proposedStudentId } : {}), confidence: 1, evidence: person(by, ctx.clock.now(), "xác nhận người trong nhóm"),
    });
    return role === "ph"
      ? { vi: `Dạ {{me}} nhớ rồi, “${p.candidateName}” là phụ huynh của ${studentName} ạ.`, en: `Noted: “${p.candidateName}” is a parent of ${studentName}.` }
      : { vi: `Dạ {{me}} nhớ rồi, “${p.candidateName}” là ${studentName} ạ.`, en: `Noted: “${p.candidateName}” is ${studentName}.` };
  }
  if (STAFF.includes(word)) {
    return { vi: `Dạ, “${p.candidateName}” dạy hay trợ giảng lớp nào ạ?`, en: `Which class does “${p.candidateName}” teach or assist?` };
  }
  if (STRANGER.includes(word)) return { vi: `Dạ, {{me}} không nói gì về ${studentName} với “${p.candidateName}” ạ.`, en: `Understood: I tell “${p.candidateName}” nothing about ${studentName}.` };
  return undefined;
}
