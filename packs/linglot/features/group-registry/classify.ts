import { foldVi, type GroupKind, type GroupRecord, type MemberInfo } from "@linglot/core";
import { matchStudent } from "../../src/matching.js";
import { plainName, recognizeGroup, type Recognition } from "../../src/recognition.js";
import { STAFF_TYPE_ROLES } from "../../src/staff-person.js";
import { settingsOf, storeOf, thresholdsOf, type Ctx } from "./engine.js";

/*
 * What a Zalo group is, from its name. A plain name settles it at once, with nobody asked, when
 * - it is the first time the group is recognised: a group renamed to another class, child or kind later does not move over;
 * - for a family's own group (and the staff group, which vouches for people), somebody of the centre is in it: anyone can make a
 *   group with a child's name and add the account, and would get that child's marks. A person's yes does as well;
 * - no other group says it is the same thing.
 * Whatever is left is doubtful: nothing is sent there, and he asks about it, with his guess (`askGuesses`). A person's word always wins.
 */

type ClassifyOutcome = "kept" | "pinned" | "rule" | "matched" | "kept-student" | "asked" | "no-roster";

/** What a name says a group is. `who`: the child or the 1-1 learner as written there. */
type Reading = { kind: GroupKind; classId?: string; subjectId?: string; who?: string; score: number; detail: string };
/** `sure`: the name says it plainly. `ask`: it names something, and which child or learner is not certain. Neither: it says nothing. */
type Read = { rec: Recognition; sure?: Reading; /** What the model takes it for without being sure. */ guess?: Reading; ask?: { classId: string; studentId?: string; score: number; learner?: string } };

const wordsOf = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");
/** One name holds every word of the other: a note was added to it, or taken away. */
const sameWords = (a: string, b: string): boolean => {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  return x.length > 0 && y.length > 0 && (x.every((w) => y.includes(w)) || y.every((w) => x.includes(w)));
};
// --- somebody of the centre is in the group -----------------------------------------------------------------------------------------

/** Keeps who is in a group, from a list Zalo gave anyway. The account itself never counts. */
export function keepMembers(ctx: Ctx, groupId: string, members: readonly { id: string; name?: string }[]): void {
  const self = ctx.pack.channel.status().account?.id;
  // Without knowing which one is the account, it could vouch for every group it was added to.
  if (self === undefined) return;
  ctx.pack.people.keepMembers(groupId, members.filter((m) => m.id !== self));
}

/** The same with the names shown in the group, read from Zalo: two calls to its unofficial API, so only for one group at a time. */
export async function readMembers(ctx: Ctx, groupId: string): Promise<MemberInfo[]> {
  const members = (await ctx.pack.channel.groupMembers(groupId)).filter((m) => !m.isSelf);
  // An empty answer is a glitch: he is in the group with somebody.
  if (members.length > 0) keepMembers(ctx, groupId, members.map((m) => ({ id: m.id, name: m.displayName })));
  return members;
}

const membersOf = (ctx: Ctx, groupId: string): string[] => ctx.pack.people.membersOf(groupId).map((m) => m.id);

export function changeMembers(ctx: Ctx, groupId: string, ids: readonly string[], joined: boolean): void {
  const now = ctx.pack.people.membersOf(groupId);
  if (now.length === 0 && !joined) return;
  const others = now.filter((m) => !ids.includes(m.id));
  keepMembers(ctx, groupId, joined ? [...others, ...ids.map((id) => now.find((m) => m.id === id) ?? { id })] : others);
}

const hasStaffRole = (ctx: Ctx, id: string): boolean => ctx.directory.rolesOf(id).some((r) => STAFF_TYPE_ROLES.includes(r.role));

/**
 * Who works with the class, by the groups they are in: somebody in its confirmed teacher group, or in the confirmed private groups of
 * two different children. A parent is in one family's group and the main group, so being there proves nothing.
 */
function worksWith(ctx: Ctx, id: string, classId: string, except: string): boolean {
  const { people } = ctx.pack;
  const groups = ctx.directory.groupsOfClass(classId).filter((g) => g.active && g.confirmed && g.zaloId !== except && people.membersOf(g.zaloId).some((m) => m.id === id));
  return !people.isFamily(id) && (groups.some((g) => people.provesStaff(g)) || new Set(groups.flatMap((g) => (g.kind === "private" && g.subjectId !== undefined ? [g.subjectId] : []))).size > 1);
}

/**
 * True when somebody of the centre is known to be in the group: a person with a staff role, a member of the control group or of
 * the centre's staff group, or one who works with the class it names. The staff group itself needs somebody with a role: its name
 * alone vouches for nobody.
 */
function vouched(ctx: Ctx, groupId: string, { kind, classId }: Pick<Reading, "kind" | "classId">): boolean {
  const members = membersOf(ctx, groupId);
  if (members.some((id) => hasStaffRole(ctx, id))) return true;
  if (kind === "staff" || members.length === 0) return false;
  const control = ctx.pack.pinned().controlGroupId;
  const known = new Set([
    ...(control === undefined ? [] : membersOf(ctx, control)),
    ...ctx.directory.activeGroups().filter((g) => g.kind === "staff" && g.confirmed).flatMap((g) => membersOf(ctx, g.zaloId)),
  ]);
  return members.some((id) => known.has(id) || (classId !== undefined && worksWith(ctx, id, classId, groupId)));
}

/** A class's main and teacher groups need nobody he knows in them: such a teacher group makes nobody staff until it has (`People.provesStaff`). */
const mayStand = (ctx: Ctx, groupId: string, r: Reading): boolean => r.kind === "main" || r.kind === "teachers" || vouched(ctx, groupId, r);

// --- what the name says -----------------------------------------------------------------------------------------------------------------

/** The one child of the centre a 1-1 learner's name means; undefined when none or more than one fits. */
function childOfLearner(ctx: Ctx, learner: string): { id: string; classId: string; name: string; score: number } | undefined {
  const all = ctx.pack.students.classes().flatMap((c) => ctx.pack.students.list(c));
  const th = thresholdsOf(ctx);
  const m = matchStudent(learner, all, th);
  const hit = m.id !== undefined && m.score >= th.apply ? all.find((s) => s.id === m.id) : undefined;
  return hit && { id: hit.id, classId: hit.classId, name: hit.name, score: m.score };
}

/** The 1-1 chat of a learner, by the name in both groups' names (accents and case aside); undefined when there is none or more than one. */
function chatOf(ctx: Ctx, learner: string): GroupRecord | undefined {
  const { names } = settingsOf(ctx);
  const want = foldVi(learner);
  const chats = ctx.directory.activeGroups().filter((g) => {
    const rec = recognizeGroup(g.name, names);
    return rec.kind === "one_to_one" && foldVi(rec.learnerName ?? "") === want;
  });
  return want !== "" && chats.length === 1 ? chats[0] : undefined;
}

// --- a name the model read ----------------------------------------------------------------------------------------------------------------

type Understood = { kind: "private" | "main" | "teachers"; classId: string; subjectId?: string; doubt?: true };
const readingKey = (groupId: string): string => `reading:${groupId}`;

/** What the model understood from the group's name; it holds as long as the group is called that. */
export const keepReading = (ctx: Ctx, g: GroupRecord, r: Understood): void => storeOf(ctx).setState(readingKey(g.zaloId), JSON.stringify({ name: g.name, ...r }));

function understood(ctx: Ctx, g: GroupRecord, who: string | undefined): { reading: Reading; doubt: boolean } | undefined {
  const raw = storeOf(ctx).getState(readingKey(g.zaloId));
  const r = raw === undefined ? undefined : (JSON.parse(raw) as Understood & { name: string });
  if (r === undefined || r.name !== g.name) return undefined;
  const child = r.subjectId === undefined ? undefined : ctx.pack.students.list(r.classId).find((s) => s.id === r.subjectId);
  if (r.kind === "private" && (child === undefined || storeOf(ctx).rejectedFor(g.zaloId).includes(child.id))) return undefined;
  return { reading: { kind: r.kind, classId: r.classId, ...(child ? { subjectId: child.id, who: who ?? child.name } : {}), score: 1, detail: `đọc tên nhóm “${g.name}”${child ? `: ${child.name}` : ""}` }, doubt: r.doubt === true };
}

/** Is it clear what the group is, from its name or from what the model read in it? */
export const isPlain = (ctx: Ctx, g: GroupRecord): boolean => readName(ctx, g).sure !== undefined;

function readName(ctx: Ctx, group: GroupRecord): Read {
  const read = readByRule(ctx, group);
  if (read.sure !== undefined) return read;
  const said = understood(ctx, group, read.rec.studentName ?? read.rec.learnerName);
  return said === undefined ? read : said.doubt ? { ...read, guess: said.reading } : { rec: read.rec, sure: said.reading };
}

function readByRule(ctx: Ctx, group: GroupRecord): Read {
  const rec = recognizeGroup(group.name, settingsOf(ctx).names);
  const th = thresholdsOf(ctx);
  if (rec.kind === "staff") return { rec, sure: { kind: "staff", score: 1, detail: rec.reason } };
  if (rec.kind === "teachers" && rec.learnerName !== undefined) {
    const chat = chatOf(ctx, rec.learnerName);
    if (chat === undefined) return { rec, ask: { classId: "", score: rec.confidence, learner: rec.learnerName } };
    // A 1-1 class has these as its teachers; a learner who also sits in a group class leaves that class its own.
    const own = chat.classId !== undefined && ctx.pack.classes.get(chat.classId)?.kind === "one_to_one" ? chat.classId : undefined;
    return { rec, sure: { kind: "teachers", ...(own ? { classId: own } : {}), ...(chat.subjectId ? { subjectId: chat.subjectId } : {}), who: rec.learnerName, score: 1, detail: `${rec.reason}, đi cùng nhóm “${chat.name}”` } };
  }
  if ((rec.kind === "main" || rec.kind === "teachers") && rec.classId !== undefined) return { rec, sure: { kind: rec.kind, classId: rec.classId, score: rec.confidence, detail: rec.reason } };
  if (rec.kind === "one_to_one") {
    const learner = rec.learnerName ?? "";
    const child = learner === "" ? undefined : childOfLearner(ctx, learner);
    if (child) return { rec, sure: { kind: "one_to_one", classId: child.classId, subjectId: child.id, who: learner, score: child.score, detail: `${rec.reason}, của ${child.name}` } };
    // On no list: the name alone says it is that learner's chat.
    return plainName(learner) ? { rec, sure: { kind: "one_to_one", who: learner, score: rec.confidence, detail: `${rec.reason}, của ${learner}` } } : { rec };
  }
  if (rec.kind !== "private" || rec.classId === undefined || rec.studentName === undefined) return { rec };

  const { classId, studentName } = rec;
  const roster = ctx.pack.students.list(classId);
  if (roster.length === 0) {
    // No list to compare with yet: a name that plainly is a child's is enough; the list says which child when it comes.
    return plainName(studentName) ? { rec, sure: { kind: "private", classId, who: studentName, score: rec.confidence, detail: `${rec.reason}; lớp ${classId} chưa có danh sách để đối chiếu` } } : { rec };
  }
  const rejected = storeOf(ctx).rejectedFor(group.zaloId);
  const m = matchStudent(studentName, roster.filter((r) => !rejected.includes(r.id)), th);
  if (m.id !== undefined && m.score >= th.apply) {
    const name = roster.find((r) => r.id === m.id)?.name ?? m.id;
    return { rec, sure: { kind: "private", classId, subjectId: m.id, who: studentName, score: m.score, detail: `khớp danh sách lớp ${classId}: ${name} (${Math.round(m.score * 100)}%)` } };
  }
  return { rec, ask: { classId, ...(m.id !== undefined ? { studentId: m.id } : {}), score: m.score } };
}

// --- what a group was settled as by its name -----------------------------------------------------------------------------------------------

type Anchor = Pick<Reading, "kind" | "classId" | "subjectId" | "who">;
const anchorKey = (groupId: string): string => `settled:${groupId}`;
const anchorOf = (ctx: Ctx, groupId: string): Anchor | undefined => {
  const raw = storeOf(ctx).getState(anchorKey(groupId));
  return raw === undefined || raw === "" ? undefined : (JSON.parse(raw) as Anchor);
};
/** A person decided about the group: what its name once said no longer matters. */
export const dropAnchor = (ctx: Ctx, groupId: string): void => storeOf(ctx).setState(anchorKey(groupId), "");

/** Does the name still say the group is what it was settled as? Spacing, case and added words change nothing. */
function stillThat(a: Anchor, name: string, r: Read): boolean {
  const s = r.sure;
  if (s !== undefined && s.kind !== a.kind) return false;
  if (s?.subjectId !== undefined && a.subjectId !== undefined) return s.subjectId === a.subjectId && (a.kind !== "private" || s.classId === a.classId);
  // No child in it: a main or teacher group stays what it is while the name, by rule or as the model read it, says the same class.
  if (s !== undefined && s.who === undefined && a.who === undefined) return s.classId === a.classId;
  const who = r.rec.studentName ?? r.rec.learnerName;
  if (r.rec.kind === a.kind) return (a.classId === undefined || r.rec.classId === undefined || r.rec.classId === a.classId) && (a.who === undefined || (who !== undefined && sameWords(who, a.who)));
  // The class code was dropped from a child's group ("Minh Hiền"): the child's name still stands there.
  return r.rec.kind === "unknown" && r.rec.classId === undefined && a.kind === "private" && a.who !== undefined && !/^\s*gv(?![\p{L}\p{N}])/iu.test(foldVi(name)) && wordsOf(a.who).every((w) => wordsOf(name).includes(w));
}

/** What the group was taken to be stays on record, no longer confirmed: nothing is sent there until a person says. */
function unsettle(ctx: Ctx, g: GroupRecord, why: string): void {
  ctx.directory.classifyGroup(g.zaloId, {
    kind: g.kind, ...(g.classId ? { classId: g.classId } : {}), ...(g.subjectId ? { subjectId: g.subjectId } : {}), confidence: 0.5, evidence: { source: "rule", detail: why, at: ctx.clock.now() },
  });
}

/** What a group was, in a few words, for the question about its new name. */
function wasText(ctx: Ctx, g: Pick<GroupRecord, "kind" | "classId" | "subjectId">, who?: string): string {
  const cls = g.classId === undefined ? "" : ` lớp ${g.classId}`;
  const child = (g.subjectId !== undefined ? ctx.pack.students.get(g.subjectId)?.name : undefined) ?? who ?? "";
  return g.kind === "main" ? `nhóm chính${cls}` : g.kind === "teachers" ? `nhóm giáo viên${cls}${child === "" ? "" : ` của ${child}`}` : g.kind === "staff" ? "nhóm giáo viên chung" : `nhóm riêng của ${child}${cls}`;
}

/** A settled group whose new name says something else: nothing is guessed, one question is raised (and not again for the same name once answered "sai"). */
function raiseMoved(ctx: Ctx, group: GroupRecord, newClassId: string | undefined, who?: string): void {
  const store = storeOf(ctx);
  if (store.openFor(group.zaloId)?.kind === "moved") return;
  store.close(group.zaloId, "closed", ctx.clock.now());
  const student = group.subjectId ? ctx.pack.students.get(group.subjectId) : null;
  store.propose(
    {
      groupId: group.zaloId, classId: group.classId ?? "", candidateName: group.name, studentId: group.subjectId ?? null, score: 1, kind: "moved",
      detail: { newClassId: newClassId ?? "", studentName: student?.name ?? who ?? "", was: group.kind, wasText: wasText(ctx, group, who) },
    },
    ctx.clock.now(),
  );
}

// --- two groups that say the same ------------------------------------------------------------------------------------------------------------

/** Another group that says it is the same thing, settled already or as good a claim as this one's. The older one stays as it is. */
function rivalOf(ctx: Ctx, group: GroupRecord, r: Reading): GroupRecord | undefined {
  const { names } = settingsOf(ctx);
  const claims = (g: GroupRecord): boolean => {
    if (g.zaloId === group.zaloId) return false;
    const same = (kind: GroupKind, classId: string | undefined, subjectId: string | undefined, who: string | undefined): boolean =>
      kind === r.kind &&
      (r.subjectId !== undefined && subjectId !== undefined ? subjectId === r.subjectId : r.who !== undefined ? who !== undefined && classId === r.classId && foldVi(who) === foldVi(r.who) : classId === r.classId && who === undefined);
    const rec = recognizeGroup(g.name, names);
    const who = rec.studentName ?? rec.learnerName;
    if (g.confirmed) return same(g.kind, g.classId, g.subjectId, g.kind === "main" ? undefined : who);
    if (g.evidence?.source === "person" || anchorOf(ctx, g.zaloId) !== undefined || rec.kind !== r.kind) return false;
    const read = readName(ctx, g).sure;
    return read !== undefined && same(read.kind, read.classId, read.subjectId, read.who) && mayStand(ctx, g.zaloId, read);
  };
  return r.kind === "staff" ? undefined : ctx.directory.activeGroups().find(claims);
}

/** A person said which of two such groups it is: the others are none, and are not asked about again. */
export function settleTwins(ctx: Ctx, groupId: string, by: string): void {
  const g = ctx.directory.group(groupId);
  dropAnchor(ctx, groupId);
  if (!g?.confirmed) return;
  const { names } = settingsOf(ctx);
  const learner = recognizeGroup(g.name, names).learnerName;
  const at = ctx.clock.now();
  for (const x of ctx.directory.activeGroups()) {
    if (x.zaloId === groupId || x.kind !== g.kind) continue;
    const other = recognizeGroup(x.name, names).learnerName;
    const twin =
      g.kind === "main" ? x.classId === g.classId
      : g.kind === "teachers" ? (g.classId !== undefined ? x.classId === g.classId : learner !== undefined && other !== undefined && foldVi(other) === foldVi(learner))
      : g.kind === "private" || g.kind === "one_to_one" ? g.subjectId !== undefined && x.subjectId === g.subjectId
      : false;
    if (!twin) continue;
    ctx.directory.classifyGroup(x.zaloId, { kind: "unknown", confidence: 1, evidence: { source: "person", detail: `nhóm thừa: “${g.name}” mới là nhóm đúng, theo ${by}`, at } });
    storeOf(ctx).close(x.zaloId, "closed", at, by);
    dropAnchor(ctx, x.zaloId);
    ctx.pack.groupClassified({ groupId: x.zaloId, kind: "unknown" });
  }
}

// --- one group ---------------------------------------------------------------------------------------------------------------------------------

/**
 * Reads the group's name and records what it is (see the top of this file). The control and test groups are the pinned ids,
 * whatever their names say. No Zalo call: only the member lists already kept.
 */
export function classifyOne(ctx: Ctx, group: GroupRecord): ClassifyOutcome {
  const store = storeOf(ctx);
  const at = ctx.clock.now();
  const pinned = ctx.pack.pinned();
  const mark = (g: GroupRecord | null): string => `${g?.kind ?? ""}|${g?.classId ?? ""}|${g?.subjectId ?? ""}|${g?.confirmed === true ? 1 : 0}`;
  const before = mark(group);
  const done = (outcome: ClassifyOutcome): ClassifyOutcome => {
    const now = ctx.directory.group(group.zaloId);
    if (now && mark(now) !== before) ctx.pack.groupClassified({ groupId: group.zaloId, kind: now.kind, ...(now.classId ? { classId: now.classId } : {}) });
    return outcome;
  };
  const write = (r: Pick<Reading, "kind" | "classId" | "subjectId">, source: "name" | "rule" | "sheet", confidence: number, detail: string): void =>
    ctx.directory.classifyGroup(group.zaloId, { kind: r.kind, ...(r.classId ? { classId: r.classId } : {}), ...(r.subjectId ? { subjectId: r.subjectId } : {}), confidence, evidence: { source, detail, at } });
  const byName = (r: Reading): ClassifyOutcome => {
    write(r, "name", 1, r.detail);
    store.close(group.zaloId, "confirmed", at, "name");
    store.setState(anchorKey(group.zaloId), JSON.stringify({ kind: r.kind, classId: r.classId, subjectId: r.subjectId, who: r.who } satisfies Record<keyof Anchor, unknown>));
    return done(r.kind === "private" && r.subjectId === undefined ? "no-roster" : r.subjectId !== undefined ? "matched" : "rule");
  };
  /** The name is plain and something else is in the way (nobody of the centre in it, another group with the same claim): it is asked about. */
  const asked = (r: Reading, detail: Record<string, string>): ClassifyOutcome => {
    write(r, "rule", Math.min(0.9, r.score), `${r.detail}; ${detail.twin !== undefined ? `trùng với nhóm “${detail.twin}”` : detail.doubt !== undefined ? "đoán theo tên, chưa chắc" : "chưa thấy ai của trung tâm trong nhóm"}`);
    store.propose({ groupId: group.zaloId, classId: r.classId ?? "", candidateName: r.who ?? group.name, studentId: r.subjectId ?? null, score: r.score, kind: "claim", detail: { as: r.kind, ...detail } }, at);
    return done("asked");
  };
  /** Settled by the name, unless another group claims the same. */
  const unlessTwin = (r: Reading): ClassifyOutcome => {
    const rival = rivalOf(ctx, group, r);
    return rival === undefined ? byName(r) : asked(r, { twin: rival.name });
  };

  const pin = group.zaloId === pinned.controlGroupId ? "control" : group.zaloId === pinned.testGroupId ? "test" : undefined;
  if (pin) {
    store.close(group.zaloId, "closed", at);
    if (!(group.kind === pin && group.evidence?.source === "person")) {
      ctx.directory.classifyGroup(group.zaloId, {
        kind: pin, confidence: 1, evidence: { source: "person", detail: `nhóm ${pin === "control" ? "điều hành" : "thử nghiệm"} được chọn trên Bảng điều khiển`, at },
      });
    }
    return done("pinned");
  }

  const open = store.openFor(group.zaloId);
  const read = readName(ctx, group);
  if (open?.kind === "leaver") return "kept";
  if (group.confirmed && group.evidence?.source === "person") {
    // A person's word stands; a name that says another class now is asked about.
    const placed = group.kind === "private" || group.kind === "main" || (group.kind === "teachers" && read.rec.learnerName === undefined);
    const moved = placed && group.classId !== undefined && read.rec.kind !== "unknown" && read.rec.classId !== undefined && read.rec.classId !== group.classId;
    if (moved && store.getState(`moved-ignored:${group.zaloId}`) !== group.name) raiseMoved(ctx, group, read.rec.classId);
    else if (!moved && open?.kind === "moved") store.close(group.zaloId, "closed", at);
    return "kept";
  }

  const anchor = anchorOf(ctx, group.zaloId);
  // The class's list came and has no such child: which child it is was never settled.
  const unlisted = anchor?.kind === "private" && anchor.subjectId === undefined && read.sure === undefined && read.ask !== undefined && read.rec.classId === anchor.classId;
  if (anchor !== undefined && !unlisted) {
    if (stillThat(anchor, group.name, read)) {
      const now: Reading = { kind: anchor.kind, ...(anchor.classId ? { classId: anchor.classId } : {}), ...(anchor.subjectId ? { subjectId: anchor.subjectId } : {}), ...(anchor.who ? { who: anchor.who } : {}), score: 1, detail: group.evidence?.source === "name" ? group.evidence.detail : read.rec.reason };
      // The list says now which child it is.
      if (anchor.subjectId === undefined && read.sure?.subjectId !== undefined) return unlessTwin(read.sure);
      return group.confirmed ? "kept-student" : byName(now);
    }
    if (store.getState(`moved-ignored:${group.zaloId}`) === group.name) return "kept";
    if (group.confirmed) unsettle(ctx, group, "tên nhóm đã đổi khác, đang chờ hỏi");
    raiseMoved(ctx, group, read.rec.classId, anchor.who);
    return done("asked");
  }
  if (unlisted) dropAnchor(ctx, group.zaloId);

  // The first time: what does the name say?
  if (read.sure !== undefined) {
    if (!mayStand(ctx, group.zaloId, read.sure)) return asked(read.sure, { stranger: "1", ...(read.sure.kind === "staff" ? { staff: "1" } : {}) });
    return unlessTwin(read.sure);
  }
  if (read.guess !== undefined) return asked(read.guess, { doubt: "1" });
  if (read.ask !== undefined) {
    const a = read.ask;
    if (a.learner !== undefined) {
      write({ kind: "teachers" }, "rule", a.score, `${read.rec.reason}; chưa thấy nhóm 1-1 nào cùng tên`);
      store.propose({ groupId: group.zaloId, classId: "", candidateName: group.name, studentId: null, score: a.score, kind: "teachers", detail: { learner: a.learner } }, at);
      return done("asked");
    }
    // A name that no longer reads as the child's (a note added to the title) keeps the child it was matched to before.
    const prev = group.kind === "private" && group.classId === a.classId ? group.subjectId : undefined;
    const keep = prev !== undefined && ctx.pack.students.list(a.classId).some((r) => r.id === prev) && !store.rejectedFor(group.zaloId).includes(prev) && !(a.studentId !== undefined && a.studentId !== prev);
    if (keep) return "kept-student";
    write({ kind: "private", classId: a.classId }, "rule", Math.min(0.5, a.score), `${read.rec.reason}; chưa chắc học sinh nào trong lớp ${a.classId}`);
    store.propose({ groupId: group.zaloId, classId: a.classId, candidateName: read.rec.studentName ?? group.name, studentId: a.studentId ?? null, score: a.score }, at);
    return done("asked");
  }
  store.close(group.zaloId, "closed", at);
  write({ kind: read.rec.kind, ...(read.rec.classId ? { classId: read.rec.classId } : {}) }, "rule", read.rec.confidence, read.rec.reason);
  return done(read.rec.kind === "private" ? "no-roster" : "rule");
}

// --- many groups --------------------------------------------------------------------------------------------------------------------------------

/** Every group again, the staff group first, then the classes' main and teacher groups (their members vouch for the rest), the teachers' groups of 1-1 learners last (they go with a chat). */
export function classifyAll(ctx: Ctx, only: (g: GroupRecord) => boolean = () => true): void {
  const { names } = settingsOf(ctx);
  const rank = (g: GroupRecord): number => {
    const rec = recognizeGroup(g.name, names);
    return rec.kind === "staff" ? 0 : rec.kind === "teachers" && rec.learnerName !== undefined ? 3 : rec.kind === "teachers" || rec.kind === "main" ? 1 : 2;
  };
  for (const g of ctx.directory.activeGroups().filter(only).map((x) => ({ x, r: rank(x) })).sort((a, b) => a.r - b.r)) {
    // Read again: an earlier one may have changed it.
    classifyOne(ctx, ctx.directory.group(g.x.zaloId) as GroupRecord);
  }
}

/** The groups nobody is sure of yet, once more: a role was given, a list came, the chat a group goes with was made. No Zalo call. */
export const recheckDoubtful = (ctx: Ctx): void => classifyAll(ctx, (g) => !g.confirmed);

/** The class's list came or changed: its groups are read again at once. */
export function rereadClass(ctx: Ctx, classId: string): void {
  const { names } = settingsOf(ctx);
  classifyAll(ctx, (g) => {
    const rec = recognizeGroup(g.name, names);
    return rec.classId === classId || g.classId === classId || rec.learnerName !== undefined;
  });
}
