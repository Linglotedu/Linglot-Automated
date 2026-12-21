import { compactVi, foldVi, type Bi, type GroupRecord, type IncomingEvent } from "@linglot/core";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import { inferMemberRole, looksLikeStaffName, staffNameOf } from "../../src/member-roles.js";
import { recognizeGroup, type Recognition } from "../../src/recognition.js";
import { studentAmong } from "../../src/student-person.js";
import type { StudentRecord } from "../../src/students.js";
import { classifyOne, storeOf, syncGroups, type Ctx } from "./engine.js";
import type { RegistrySettings } from "./settings.js";
import { codeOf } from "./store.js";

/**
 * What cô Hà and cô Hiền say about groups and families in the operations group (requirements §2, §14): "thêm nhóm lớp B1.9",
 * "bỏ nhóm B1.9 Nguyễn A", "nhóm … là nhóm giáo viên lớp B1.9", "đã trao đổi với nhà Minh lớp B1.9". Each is answered in a
 * sentence or two, without codes unless a name still has to be picked.
 */

const namesOf = (ctx: Ctx): RegistrySettings["names"] => ctx.settings.get<RegistrySettings>().names;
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

/** The account's groups are read again when the class has none yet: it may have been added to them a minute ago. */
async function freshCandidates(ctx: Ctx, classId: string): Promise<Candidate[]> {
  const found = candidates(ctx, classId);
  if (found.length > 0 || ctx.pack.busy.has("sync")) return found;
  ctx.pack.busy.add("sync");
  try {
    await syncGroups(ctx);
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, "groups could not be read again");
  } finally {
    ctx.pack.busy.delete("sync");
  }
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
    if (!group.confirmed || group.kind !== kind) {
      ctx.directory.classifyGroup(group.zaloId, { kind, classId, confidence: 1, evidence: person(by, at, "xác nhận nhóm") });
      storeOf(ctx).close(group.zaloId, "confirmed", at, by);
      ctx.pack.groupClassified({ groupId: group.zaloId, kind, classId });
    }
    (kind === "main" ? out.main : out.teachers).push(group.name);
    return;
  }
  if (kind !== "private") return;
  let g = group;
  if (g.confirmed && g.kind === "unknown") {
    // Taken out by a person before and asked for again: its name is read afresh.
    const hit = matchStudent(rec.studentName ?? g.name, ctx.pack.students.list(classId).map((s) => ({ id: s.id, name: s.name })));
    const sure = hit.id !== undefined && hit.score >= DEFAULT_THRESHOLDS.apply;
    ctx.directory.classifyGroup(g.zaloId, { kind: "private", classId, ...(sure ? { subjectId: hit.id as string } : {}), confidence: 1, evidence: person(by, at, "thêm lại nhóm") });
  } else if (!g.confirmed) classifyOne(ctx, g);
  g = ctx.directory.group(g.zaloId) as GroupRecord;
  const student = g.subjectId === undefined ? undefined : ctx.pack.students.get(g.subjectId);
  if (student) {
    if (!g.confirmed) ctx.directory.confirmGroup(g.zaloId, by);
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

/** "thêm nhóm lớp B1.9" (every group of the class), or one group by its name. */
export async function addGroups(ctx: Ctx, o: { classId?: string; name?: string }, by: string): Promise<Said> {
  const out: Added = { main: [], teachers: [], families: [], twice: [], ask: [] };
  let classId = o.classId;
  if (o.name !== undefined) {
    const hits = groupByName(ctx, o.name);
    const only = hits[0];
    if (!only) return noGroup(ctx, o.name);
    if (hits.length > 1) {
      return undone({ vi: `Có ${hits.length} nhóm cùng tên “${o.name}” nên {{me}} chưa biết thêm nhóm nào ạ. {{You}} đổi tên một nhóm cho khác đi giúp {{me}} nhé.`, en: `${hits.length} groups are called “${o.name}”, so I do not know which to add. Please rename one of them.` }, "nhiều nhóm cùng tên", "tên nhóm khác nhau");
    }
    const rec = recognizeGroup(only.name, namesOf(ctx));
    // The centre-wide staff group (GV LINGLOT ONLINE) belongs to no class: a person's word is what lets Vinh read it. The send gate
    // never lets anything be written there, confirmed or not.
    if (rec.kind === "staff" || (only.kind === "staff" && only.classId === undefined)) {
      if (!(only.confirmed && only.kind === "staff")) {
        ctx.directory.classifyGroup(only.zaloId, { kind: "staff", confidence: 1, evidence: person(by, ctx.clock.now(), "xác nhận nhóm giáo viên chung") });
        ctx.pack.groupClassified({ groupId: only.zaloId, kind: "staff" });
      }
      return {
        vi: `Dạ {{me}} ghi nhận nhóm “${only.name}” là nhóm giáo viên chung của trung tâm ạ. {{Me}} chỉ đọc tin báo học sinh vắng, vào muộn trong đó, không bao giờ nhắn vào nhóm.`,
        en: `Done: “${only.name}” is the centre-wide staff group. I only read the absence and lateness lines in it and never write there.`,
      };
    }
    classId = rec.classId ?? only.classId;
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

/** "bỏ nhóm B1.9 Nguyễn A": Vinh neither reads the group as the class's nor writes there any more. */
export function dropGroup(ctx: Ctx, name: string, by: string): Said {
  const hits = groupByName(ctx, name);
  const g = hits[0];
  if (!g) return noGroup(ctx, name);
  if (hits.length > 1) return undone({ vi: `Có ${hits.length} nhóm cùng tên “${name}” ạ. {{You}} đổi tên nhóm cần bỏ cho khác đi giúp {{me}} nhé.`, en: `${hits.length} groups are called “${name}”. Please rename the one to remove.` }, "nhiều nhóm cùng tên", "tên nhóm khác nhau");
  const at = ctx.clock.now();
  if (g.kind === "private" || g.kind === "one_to_one") ctx.directory.setVoice(g.zaloId, false, by);
  ctx.directory.classifyGroup(g.zaloId, { kind: "unknown", confidence: 1, evidence: person(by, at, "bỏ nhóm") });
  storeOf(ctx).close(g.zaloId, "closed", at, by);
  // Nothing queued for it goes out any more; the outbox refuses the group from now on.
  ctx.pack.cancelForGroup(g.zaloId, "the group was taken out by the management");
  ctx.pack.groupClassified({ groupId: g.zaloId, kind: "unknown" });
  return { vi: `Dạ {{me}} không làm gì trong nhóm “${g.name}” nữa ạ. Cần lại thì {{you}} bảo {{me}} một câu.`, en: `I do nothing in “${g.name}” any more. Tell me when you want it back.` };
}

/** "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9": a group whose name says nothing. */
export function setGroup(ctx: Ctx, o: { name: string; kind: "main" | "teachers"; classId: string }, by: string): Said {
  const hits = groupByName(ctx, o.name);
  const g = hits[0];
  if (!g) return noGroup(ctx, o.name);
  if (hits.length > 1) return undone({ vi: `Có ${hits.length} nhóm cùng tên “${o.name}” ạ. {{You}} đổi tên một nhóm cho khác đi giúp {{me}} nhé.`, en: `${hits.length} groups are called “${o.name}”. Please rename one of them.` }, "nhiều nhóm cùng tên", "tên nhóm khác nhau");
  const pins = ctx.pack.pinned();
  if (g.zaloId === pins.controlGroupId || g.zaloId === pins.testGroupId || g.kind === "staff") {
    return undone({ vi: `Nhóm “${g.name}” là nhóm chung của trung tâm nên {{me}} không gắn vào lớp được ạ.`, en: `“${g.name}” is a centre-wide group, so it cannot belong to one class.` }, "đây là nhóm chung của trung tâm");
  }
  const at = ctx.clock.now();
  ctx.directory.classifyGroup(g.zaloId, { kind: o.kind, classId: o.classId, confidence: 1, evidence: person(by, at, "gắn nhóm") });
  storeOf(ctx).close(g.zaloId, "confirmed", at, by);
  ctx.pack.groupClassified({ groupId: g.zaloId, kind: o.kind, classId: o.classId });
  return { vi: `Dạ {{me}} ghi nhận “${g.name}” là ${o.kind === "main" ? "nhóm chính" : "nhóm giáo viên"} lớp ${o.classId} ạ.`, en: `Noted: “${g.name}” is the ${o.kind === "main" ? "main" : "teacher"} group of ${o.classId}.` };
}

// --- families told about Vinh ---------------------------------------------------------------------------------------------------

/** "đã trao đổi với nhà Minh lớp B1.9", "… cả lớp B1.9": Vinh may write in those private groups from now on (or, `on: false`, no longer). */
export function familiesTold(ctx: Ctx, o: { classId: string; students?: string[]; on: boolean }, by: string): Said {
  const roster = ctx.pack.students.list(o.classId);
  if (roster.length === 0) {
    return undone({ vi: `Lớp ${o.classId} {{me}} chưa có danh sách học viên nên chưa biết nhóm riêng nào của nhà nào ạ.`, en: `I have no student list for ${o.classId} yet, so I do not know which private group is whose.` }, `lớp ${o.classId} chưa có danh sách học viên`, "danh sách học viên hoặc bảng tính của lớp");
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
    vi.push(o.on ? `Dạ vâng ạ, từ giờ {{me}} nhắn trong nhóm riêng của ${who.vi}.` : `Dạ vâng ạ, {{me}} không nhắn trong nhóm riêng của ${who.vi} nữa.`);
    en.push(o.on ? `Thank you, from now on I write in the private group of ${who.en}.` : `I no longer write in the private group of ${who.en}.`);
  }
  if (missing.length > 0) {
    vi.push(`${list(missing)} chưa có nhóm riêng được xác nhận ạ. {{You}} muốn {{me}} nhận các nhóm của lớp ${o.classId} luôn không?`);
    en.push(`${list(missing)}: no confirmed private group yet. Shall I take in the groups of ${o.classId}?`);
  }
  if (unclear.length > 0) {
    vi.push(`${quoted(unclear)} là bạn nào trong lớp ${o.classId} ạ?`);
    en.push(`Who is ${quoted(unclear)} in ${o.classId}?`);
  }
  const text: Bi = { vi: vi.join(" "), en: en.join(" ") };
  if (missing.length === 0 && unclear.length === 0) return text;
  return undone(text, missing.length > 0 ? "có nhà chưa có nhóm riêng được xác nhận" : "chưa rõ bạn nào", missing.length > 0 ? "nhận các nhóm của lớp (registry.addGroups)" : "họ tên đầy đủ", { done, withoutGroup: missing, unclear });
}

// --- someone nobody knows in a family's group --------------------------------------------------------------------------------------

/**
 * A member of a family's group whom nobody has placed writes there: their name may tell (the student's own name, "Me …"); if
 * not, the operations group is asked once. Until then they hear nothing about the student (the access table).
 */
export function onUnknownWriter(ctx: Ctx, e: IncomingEvent): void {
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "private" || !g.confirmed || g.classId === undefined || g.subjectId === undefined || !ctx.directory.voiceOn(g.zaloId)) return;
  if (e.fromSelf || ctx.directory.rolesOf(e.senderId).length > 0) return;
  const known = ctx.directory.memberRole(g.zaloId, e.senderId);
  if (known !== null && (known.role === "hs" || known.role === "ph")) return;
  const student = ctx.pack.students.get(g.subjectId);
  if (!student) return;
  const act = ctx.pack.archive.memberActivity(g.zaloId, e.senderId, 30);
  const guess = inferMemberRole({ name: e.senderName, messages: act.texts, homeworkPhotos: act.attachments }, student.name);
  if (guess.role !== "unknown") {
    // Vinh recognises people by himself here on purpose (the owner's wish). It is safe because the guess can only say "parent"
    // or "student" (never a staff role, `MemberRole`), only in a private group a person confirmed for this very child, where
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
  const item = store.propose(
    { groupId: key, classId: g.classId, candidateName: name, studentId: student.id, score: 0, kind: "person", detail: { groupId: g.zaloId, personId: e.senderId, studentName: student.name } },
    ctx.clock.now(),
  );
  const code = codeOf(item.id);
  ctx.pack.askOperations({
    key: `person:${key}`,
    feature: ctx.feature,
    classId: g.classId,
    text: {
      vi: `Trong nhóm “${g.name}” có “${name}” vừa nhắn mà {{me}} chưa rõ là ai, nên {{me}} chưa nói gì về bạn ${student.name}. {{You}} cho {{me}} biết nhé: “${code} phụ huynh”, “${code} học sinh” hoặc “${code} người lạ”.`,
      en: `“${name}” just wrote in “${g.name}” and I do not know who they are, so I told them nothing about ${student.name}. Please tell me: “${code} parent”, “${code} student” or “${code} stranger”.`,
    },
  });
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
    return {
      vi: `Dạ, “${p.candidateName}” dạy hay trợ giảng lớp nào ạ?`,
      en: `Which class does “${p.candidateName}” teach or assist?`,
    };
  }
  if (STRANGER.includes(word)) return { vi: `Dạ, {{me}} không nói gì về ${studentName} với “${p.candidateName}” ạ.`, en: `Understood: I tell “${p.candidateName}” nothing about ${studentName}.` };
  return undefined;
}
