import { compactVi, foldVi, type Bi, type GroupRecord, type IncomingEvent } from "@linglot/core";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import { inferMemberRole, looksLikeStaffName, staffNameOf } from "../../src/member-roles.js";
import { recognizeGroup, type Recognition } from "../../src/recognition.js";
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
  const example = `“Lớp ${classId}: GV chính cô ${seen[0] ?? "Lan"}, trợ giảng cô ${seen[1] ?? "Mai"}”`;
  return {
    vi: `Lớp ${classId} {{me}} chưa biết ai là giáo viên${seen.length > 0 ? ` (trong nhóm giáo viên có ${list(seen)})` : ""}. {{You}} nhắn giúp {{me}} nhé, ví dụ ${example}.`,
    en: `I do not know yet who teaches ${classId}${seen.length > 0 ? ` (its teacher group has ${list(seen)})` : ""}. Please tell me, for example ${example}.`,
  };
}

const noGroup = (name: string): Bi => ({
  vi: `{{Me}} không thấy nhóm nào tên “${name}” ạ. {{You}} xem lại tên nhóm trên Zalo, và tài khoản Linglot đã ở trong nhóm chưa nhé.`,
  en: `I cannot find a group called “${name}”. Please check its name on Zalo, and that the Linglot account is in it.`,
});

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
export async function addGroups(ctx: Ctx, o: { classId?: string; name?: string }, by: string): Promise<Bi> {
  const out: Added = { main: [], teachers: [], families: [], twice: [], ask: [] };
  let classId = o.classId;
  if (o.name !== undefined) {
    const hits = groupByName(ctx, o.name);
    const only = hits[0];
    if (!only) return noGroup(o.name);
    if (hits.length > 1) {
      return { vi: `Có ${hits.length} nhóm cùng tên “${o.name}” nên {{me}} chưa dám thêm. {{You}} đổi tên cho khác nhau giúp {{me}} nhé.`, en: `${hits.length} groups are called “${o.name}”, so I added none. Please give them different names.` };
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
      return {
        vi: `Nhóm “${only.name}” {{me}} chưa biết của lớp nào. {{You}} nhắn “nhóm ${only.name} là nhóm giáo viên lớp B1.9” (hoặc “nhóm chính lớp …”) giúp {{me}} nhé.`,
        en: `I do not know which class “${only.name}” belongs to. Please say “the group ${only.name} is the teacher group of B1.9” (or “the main group of …”).`,
      };
    }
    confirmOne(ctx, { group: only, rec }, classId, by, out);
  } else if (classId !== undefined) {
    const found = await freshCandidates(ctx, classId);
    if (found.length === 0) {
      return { vi: `{{Me}} chưa thấy nhóm nào của lớp ${classId} ạ. {{You}} thêm tài khoản Linglot vào các nhóm rồi nhắn lại giúp {{me}} nhé.`, en: `I see no group of class ${classId} yet. Please add the Linglot account to its groups, then tell me again.` };
    }
    for (const kind of ["main", "teachers"] as const) {
      const same = found.filter((x) => kindOf(x) === kind);
      const settled = same.filter((x) => x.group.confirmed);
      if (same.length > 1 && settled.length !== 1) out.twice.push({ vi: kind === "main" ? "nhóm chính" : "nhóm giáo viên", en: kind === "main" ? "main groups" : "teacher groups", names: same.map((x) => x.group.name) });
      else for (const x of settled.length === 1 ? settled : same) confirmOne(ctx, x, classId, by, out);
    }
    for (const x of found.filter((y) => kindOf(y) === "private")) confirmOne(ctx, x, classId, by, out);
  }
  if (classId === undefined) return { vi: "{{You}} cho {{me}} biết lớp hoặc tên nhóm nhé, ví dụ “thêm nhóm lớp B1.9”.", en: "Tell me the class or the group's name, for example “add the groups of B1.9”." };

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
    vi.push(`Lớp có ${t.names.length} ${t.vi} (${quoted(t.names)}) nên {{me}} chưa nhận nhóm nào; {{you}} nhắn “bỏ nhóm <tên>” với nhóm thừa giúp {{me}}.`);
    en.push(`It has ${t.names.length} ${t.en} (${quoted(t.names)}), so I took neither; please say “remove the group <name>” for the extra one.`);
  }
  const first = out.ask[0];
  if (first) {
    const names = out.ask.map((a) => `“${a.name}” (${a.code})`).join(", ");
    vi.push(`Còn ${out.ask.length} nhóm {{me}} chưa chắc là bạn nào: ${names}. {{You}} trả lời giúp {{me}}, ví dụ “${first.code} là <họ tên>”.`);
    en.push(`${out.ask.length} group(s) I cannot place: ${names}. Please answer, for example “${first.code} is <full name>”.`);
  }
  const hint = out.teachers.length + out.main.length > 0 ? await teacherHint(ctx, classId) : undefined;
  if (hint) {
    vi.push(hint.vi);
    en.push(hint.en);
  }
  if (vi.length === 0) return { vi: `Các nhóm của lớp ${classId} {{me}} chưa nhận ra được nhóm nào ạ.`, en: `I could not recognise any group of ${classId}.` };
  return { vi: vi.join(" "), en: en.join(" ") };
}

/** "bỏ nhóm B1.9 Nguyễn A": Vinh neither reads the group as the class's nor writes there any more. */
export function dropGroup(ctx: Ctx, name: string, by: string): Bi {
  const hits = groupByName(ctx, name);
  const g = hits[0];
  if (!g) return noGroup(name);
  if (hits.length > 1) return { vi: `{{Me}} thấy ${hits.length} nhóm tên “${name}” nên chưa bỏ gì ạ.`, en: `I found ${hits.length} groups called “${name}”, so I removed nothing.` };
  const at = ctx.clock.now();
  if (g.kind === "private" || g.kind === "one_to_one") ctx.directory.setVoice(g.zaloId, false, by);
  ctx.directory.classifyGroup(g.zaloId, { kind: "unknown", confidence: 1, evidence: person(by, at, "bỏ nhóm") });
  storeOf(ctx).close(g.zaloId, "closed", at, by);
  // Nothing queued for it goes out any more; the outbox refuses the group from now on.
  ctx.pack.cancelForGroup(g.zaloId, "the group was taken out by the management");
  ctx.pack.groupClassified({ groupId: g.zaloId, kind: "unknown" });
  return { vi: `Dạ {{me}} không làm gì trong nhóm “${g.name}” nữa ạ. Cần lại thì {{you}} nhắn “thêm nhóm ${g.name}”.`, en: `I do nothing in “${g.name}” any more. To bring it back, say “add the group ${g.name}”.` };
}

/** "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9": a group whose name says nothing. */
export function setGroup(ctx: Ctx, o: { name: string; kind: "main" | "teachers"; classId: string }, by: string): Bi {
  const hits = groupByName(ctx, o.name);
  const g = hits[0];
  if (!g) return noGroup(o.name);
  if (hits.length > 1) return { vi: `{{Me}} thấy ${hits.length} nhóm tên “${o.name}” nên chưa gắn nhóm nào ạ.`, en: `I found ${hits.length} groups called “${o.name}”, so I set none.` };
  const pins = ctx.pack.pinned();
  if (g.zaloId === pins.controlGroupId || g.zaloId === pins.testGroupId || g.kind === "staff") {
    return { vi: `Nhóm “${g.name}” là nhóm chung của trung tâm nên {{me}} không gắn vào lớp được ạ.`, en: `“${g.name}” is a centre-wide group, so it cannot belong to one class.` };
  }
  const at = ctx.clock.now();
  ctx.directory.classifyGroup(g.zaloId, { kind: o.kind, classId: o.classId, confidence: 1, evidence: person(by, at, "gắn nhóm") });
  storeOf(ctx).close(g.zaloId, "confirmed", at, by);
  ctx.pack.groupClassified({ groupId: g.zaloId, kind: o.kind, classId: o.classId });
  return { vi: `Dạ {{me}} ghi nhận “${g.name}” là ${o.kind === "main" ? "nhóm chính" : "nhóm giáo viên"} lớp ${o.classId} ạ.`, en: `Noted: “${g.name}” is the ${o.kind === "main" ? "main" : "teacher"} group of ${o.classId}.` };
}

// --- families told about Vinh ---------------------------------------------------------------------------------------------------

/** The one student with this given name ("Minh" when the class has one Minh), same letters and marks; the answer says the full name back. */
function onlyOneCalled(name: string, roster: StudentRecord[]): StudentRecord | undefined {
  const given = (full: string): string => full.normalize("NFC").trim().toLowerCase().split(/\s+/u).at(-1) ?? "";
  const same = roster.filter((s) => foldVi(given(s.name)) === foldVi(name.trim()));
  return same.length === 1 && given((same[0] as StudentRecord).name) === name.normalize("NFC").trim().toLowerCase() ? same[0] : undefined;
}

/** "đã trao đổi với nhà Minh lớp B1.9", "… cả lớp B1.9": Vinh may write in those private groups from now on (or, `on: false`, no longer). */
export function familiesTold(ctx: Ctx, o: { classId: string; students?: string[]; on: boolean }, by: string): Bi {
  const roster = ctx.pack.students.list(o.classId);
  if (roster.length === 0) {
    return { vi: `{{Me}} chưa có danh sách lớp ${o.classId} nên chưa biết nhà nào ạ. {{You}} nhắn “nhập danh sách ${o.classId}” trước giúp {{me}} nhé.`, en: `I have no class list for ${o.classId} yet. Please say “import list ${o.classId}” first.` };
  }
  const unclear: string[] = [];
  const wanted: StudentRecord[] = o.students === undefined ? [...roster] : [];
  for (const name of o.students ?? []) {
    const m = matchStudent(name, roster.map((s) => ({ id: s.id, name: s.name })));
    const hit = m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply ? roster.find((s) => s.id === m.id) : onlyOneCalled(name, roster);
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
    vi.push(`${list(missing)} chưa có nhóm riêng được xác nhận; {{you}} nhắn “thêm nhóm lớp ${o.classId}” rồi báo lại {{me}} nhé.`);
    en.push(`${list(missing)}: no confirmed private group yet; please say “add the groups of ${o.classId}”, then tell me again.`);
  }
  if (unclear.length > 0) {
    vi.push(`{{Me}} chưa rõ ${quoted(unclear)} là bạn nào trong lớp ${o.classId}, {{you}} ghi đủ họ tên giúp {{me}} nhé.`);
    en.push(`I cannot tell who ${quoted(unclear)} is in ${o.classId}; please give the full name.`);
  }
  return { vi: vi.join(" "), en: en.join(" ") };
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
      vi: `Dạ, “${p.candidateName}” dạy lớp nào thì {{you}} nhắn {{me}} nhé, ví dụ “Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai”.`,
      en: `Please tell me which class “${p.candidateName}” teaches, for example “Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai”.`,
    };
  }
  if (STRANGER.includes(word)) return { vi: `Dạ, {{me}} không nói gì về ${studentName} với “${p.candidateName}” ạ.`, en: `Understood: I tell “${p.candidateName}” nothing about ${studentName}.` };
  return undefined;
}
