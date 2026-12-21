import { createHash } from "node:crypto";
import { foldVi, vnParts, type Bi, type FeatureCtx, type GroupRecord, type IncomingEvent, type Mode } from "@linglot/core";
import { inferMemberRole } from "../../src/member-roles.js";
import { matchStudent, type MatchThresholds } from "../../src/matching.js";
import { nameInOneToOne, plainName, recognizeGroup } from "../../src/recognition.js";
import type { LinglotServices } from "../../src/services.js";
import type { RosterEntry } from "../../src/roster/danh-sach.js";
import { RosterNotConfigured } from "../../src/roster/sheet-source.js";
import { diffRoster, rosterChanged, type RosterDiff } from "../../src/students.js";
import type { RegistrySettings } from "./settings.js";
import { placePerson } from "./groups.js";
import { codeOf, RegistryStore, type Pending } from "./store.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "group-registry";
/** The rules the groups were last read with: after an update that changes them, every group is read again at the first look. */
const RULES = "names-confirm-1";
const NO_CONTROL_ROOM_KEY = "registry-no-control-room";
/** A sync that would deactivate more than this share of the active groups (and at least MIN_MASS) waits for the next sync to agree. */
const MASS_SHARE = 0.3;
const MIN_MASS = 3;

export const storeOf = (ctx: Ctx): RegistryStore => new RegistryStore(ctx.db);
const settingsOf = (ctx: Ctx): RegistrySettings => ctx.settings.get<RegistrySettings>();
const thresholds = (s: RegistrySettings): MatchThresholds => ({ apply: s.apply, confirm: s.confirm });
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** "2026-12-21" on the Vietnam calendar. */
export function vnDay(d: Date): string {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);

/** The group an item is about; an item about a person keeps it in its detail. */
const groupOf = (p: Pending): string => p.detail.groupId ?? p.groupId;

/** Open items of groups the bot is still in. */
export function activeItems(ctx: Ctx): Pending[] {
  return storeOf(ctx).openItems().filter((p) => ctx.directory.group(groupOf(p))?.active === true);
}

/** Raises the doctor/admin warning for a missing control room (deduped by key) and says so in the log. */
function warnNoControlRoom(ctx: Ctx, what: Bi): void {
  ctx.log.warn({}, "control room is not pinned; held");
  ctx.pack.alert({
    level: "warn",
    key: NO_CONTROL_ROOM_KEY,
    titleVi: "Chưa chọn nhóm điều hành",
    detailVi: `Chưa chọn nhóm điều hành nên Linglot giữ lại việc này: ${what.vi}. Hãy chọn nhóm này ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”, rồi bấm “Lưu hai nhóm”.`,
    titleEn: "No control group chosen",
    detailEn: `No control group is chosen, so Linglot holds this: ${what.en}. Choose it on the dashboard, Settings, “Control group”, then press “Save both groups”.`,
  });
}

// --- classifying one group ---------------------------------------------------------------------------------------

export type ClassifyOutcome = "kept" | "pinned" | "rule" | "matched" | "kept-student" | "asked" | "no-roster";

/** A confirmed group whose new name says another class: nothing is guessed, one question is raised (and not again for the same name once answered "sai"). */
function raiseMoved(ctx: Ctx, group: GroupRecord, newClassId: string): void {
  const store = storeOf(ctx);
  if (store.openFor(group.zaloId)) return;
  const student = group.subjectId ? ctx.pack.students.get(group.subjectId) : null;
  store.propose(
    { groupId: group.zaloId, classId: group.classId ?? "", candidateName: group.name, studentId: group.subjectId ?? null, score: 1, kind: "moved", detail: { newClassId, studentName: student?.name ?? "", was: group.kind } },
    ctx.clock.now(),
  );
}

/** The other active groups that say they are the same thing: a class's second main group, a child's second private group. */
function twinsOf(ctx: Ctx, group: GroupRecord, as: { kind: GroupRecord["kind"]; classId?: string; subjectId?: string }): GroupRecord[] {
  const near = as.subjectId !== undefined ? ctx.directory.groupsOfSubject(as.subjectId) : as.classId !== undefined ? ctx.directory.groupsOfClass(as.classId) : [];
  return near.filter((g) => g.zaloId !== group.zaloId && g.kind === as.kind);
}

/**
 * Two groups say the same thing: a name proves nothing then, so neither counts until a person picks (a person's earlier word
 * for one of them stands).
 */
function doubt(ctx: Ctx, twins: GroupRecord[], raise: (g: GroupRecord) => void): void {
  for (const g of twins) {
    if (!g.confirmed || g.evidence?.source === "person") continue;
    unsettle(ctx, g, "hai nhóm cùng một tên");
    raise(g);
  }
}

/** A person said which of two such groups it is: the other ones are none, and are not asked about again. */
export function settleTwins(ctx: Ctx, groupId: string, by: string): void {
  const g = ctx.directory.group(groupId);
  if (!g?.confirmed || (g.kind !== "main" && g.kind !== "teachers" && g.kind !== "private") || (g.kind === "private" && g.subjectId === undefined)) return;
  const at = ctx.clock.now();
  for (const x of twinsOf(ctx, g, { kind: g.kind, ...(g.classId ? { classId: g.classId } : {}), ...(g.kind === "private" && g.subjectId ? { subjectId: g.subjectId } : {}) })) {
    if (x.evidence?.source === "person") continue;
    ctx.directory.classifyGroup(x.zaloId, { kind: "unknown", confidence: 1, evidence: { source: "person", detail: `nhóm thừa: “${g.name}” mới là nhóm đúng, theo ${by}`, at } });
    storeOf(ctx).close(x.zaloId, "closed", at, by);
    ctx.pack.groupClassified({ groupId: x.zaloId, kind: "unknown" });
  }
}

/** What the group was taken to be stays on record, no longer confirmed: nothing is sent there until a person says. */
function unsettle(ctx: Ctx, g: GroupRecord, why: string): void {
  ctx.directory.classifyGroup(g.zaloId, {
    kind: g.kind, ...(g.classId ? { classId: g.classId } : {}), ...(g.subjectId ? { subjectId: g.subjectId } : {}), confidence: 0.5, evidence: { source: "rule", detail: why, at: ctx.clock.now() },
  });
}

/** The 1-1 chat of a learner, by the name in both groups' names (accents and case aside); undefined when there is none or more than one. */
function chatOfLearner(ctx: Ctx, learner: string): GroupRecord | undefined {
  const { names } = settingsOf(ctx);
  const want = foldVi(learner);
  const chats = want === "" ? [] : ctx.directory.activeGroups().filter((g) => {
    const rec = recognizeGroup(g.name, names);
    return rec.kind === "one_to_one" && foldVi(rec.learnerName ?? "") === want;
  });
  return chats.length === 1 ? chats[0] : undefined;
}

/** The teachers' groups of 1-1 learners are read again: the chat each goes with may have been read, made or renamed after it. */
export function pairOneToOne(ctx: Ctx): void {
  const { names } = settingsOf(ctx);
  for (const g of ctx.directory.activeGroups()) {
    const rec = recognizeGroup(g.name, names);
    if (rec.kind === "teachers" && rec.learnerName !== undefined) classifyOne(ctx, g);
  }
}

/** The one child of the centre a 1-1 group's name means; undefined when none or more than one fits. */
function childOfOneToOne(ctx: Ctx, name: string, th: MatchThresholds): { id: string; classId: string; name: string; score: number } | undefined {
  const said = nameInOneToOne(name);
  if (said === "") return undefined;
  const all = ctx.pack.students.classes().flatMap((c) => ctx.pack.students.list(c));
  const m = matchStudent(said, all.map((s) => ({ id: s.id, name: s.name })), th);
  const hit = m.id !== undefined && m.score >= th.apply ? all.find((s) => s.id === m.id) : undefined;
  return hit && { id: hit.id, classId: hit.classId, name: hit.name, score: m.score };
}

/**
 * Reads the group's name and records its classification. A plain name counts as confirmed at once (evidence "name"): a class's
 * main or teacher group, the centre's staff group, a private group whose child is on the class's list. What is really doubtful
 * becomes an item of the one weekly question. A person's word is never replaced (the directory refuses it), and the control and
 * test groups are the pinned ids, whatever their names say.
 */
export function classifyOne(ctx: Ctx, group: GroupRecord): ClassifyOutcome {
  const s = settingsOf(ctx);
  const th = thresholds(s);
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
  const byName = (c: { kind: GroupRecord["kind"]; classId?: string; subjectId?: string }, detail: string): ClassifyOutcome => {
    ctx.directory.classifyGroup(group.zaloId, { ...c, confidence: 1, evidence: { source: "name", detail, at } });
    store.close(group.zaloId, "confirmed", at, "name");
    return done(c.kind === "private" || c.kind === "one_to_one" ? "matched" : "rule");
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

  const rec = recognizeGroup(group.name, s.names);
  const open = store.openFor(group.zaloId);
  // The class it was settled for, by a person or by its earlier name, and another one now: asked, never guessed.
  const settled = group.confirmed || open?.kind === "moved";
  const placed = group.kind === "private" || group.kind === "main" || group.kind === "teachers";
  const movedTo = settled && placed && rec.learnerName === undefined && group.classId !== undefined && rec.classId !== undefined && rec.classId !== group.classId && rec.kind !== "unknown" ? rec.classId : undefined;
  if (movedTo !== undefined) {
    if (store.getState(`moved-ignored:${group.zaloId}`) === group.name) return "kept";
    raiseMoved(ctx, group, movedTo);
    if (group.evidence?.source === "person") return "kept";
    if (group.confirmed) unsettle(ctx, group, `tên nhóm đổi sang lớp ${movedTo}, đang chờ hỏi`);
    return done("asked");
  }
  // A "moved" question goes stale when the name reads as the original class again.
  if (open?.kind === "moved") store.close(group.zaloId, "closed", at);
  if ((group.confirmed && group.evidence?.source === "person") || open?.kind === "leaver") return "kept";

  if (rec.kind !== "private" || rec.classId === undefined || rec.studentName === undefined) {
    // A rename that drops the class prefix ("Minh Hiền") keeps the student while the name still reads as theirs.
    if (rec.kind === "unknown" && rec.classId === undefined && group.kind === "private" && group.subjectId) {
      const student = ctx.pack.students.get(group.subjectId);
      if (student && matchStudent(group.name, [{ id: student.id, name: student.name }], th).score >= s.apply) return "kept-student";
    }
    if (rec.kind === "staff") return byName({ kind: "staff" }, rec.reason);
    if (rec.classId !== undefined && (rec.kind === "main" || rec.kind === "teachers")) {
      const as = { kind: rec.kind, classId: rec.classId };
      const ask = (g: GroupRecord): void => void store.propose({ groupId: g.zaloId, classId: as.classId, candidateName: g.name, studentId: null, score: rec.confidence, kind: as.kind }, at);
      const twins = twinsOf(ctx, group, as);
      if (twins.length === 0) return byName(as, rec.reason);
      doubt(ctx, twins, ask);
      ctx.directory.classifyGroup(group.zaloId, { ...as, confidence: rec.confidence, evidence: { source: "rule", detail: `${rec.reason}; lớp ${rec.classId} có hơn một nhóm như vậy`, at } });
      ask(ctx.directory.group(group.zaloId) as GroupRecord);
      return done("asked");
    }
    if (rec.kind === "one_to_one") {
      const child = childOfOneToOne(ctx, group.name, th);
      if (child && twinsOf(ctx, group, { kind: "one_to_one", subjectId: child.id }).length === 0) return byName({ kind: "one_to_one", classId: child.classId, subjectId: child.id }, `${rec.reason}, của ${child.name}`);
      // On no list: the name alone says it is that learner's chat.
      if (!child && plainName(rec.learnerName ?? "")) return byName({ kind: "one_to_one" }, `${rec.reason}, của ${rec.learnerName ?? ""}`);
    }
    if (rec.kind === "teachers" && rec.learnerName !== undefined) {
      const chat = chatOfLearner(ctx, rec.learnerName);
      if (chat !== undefined) {
        // A 1-1 class has these as its teachers; the class of a learner who also sits in a group class has its own.
        const own = chat.classId !== undefined && ctx.pack.classes.get(chat.classId)?.kind === "one_to_one" ? chat.classId : undefined;
        return byName({ kind: "teachers", ...(own ? { classId: own } : {}), ...(chat.subjectId ? { subjectId: chat.subjectId } : {}) }, `${rec.reason}, đi cùng nhóm “${chat.name}”`);
      }
      ctx.directory.classifyGroup(group.zaloId, { kind: "teachers", confidence: rec.confidence, evidence: { source: "rule", detail: `${rec.reason}; chưa thấy nhóm 1-1 nào cùng tên`, at } });
      store.propose({ groupId: group.zaloId, classId: "", candidateName: group.name, studentId: null, score: rec.confidence, kind: "teachers", detail: { learner: rec.learnerName } }, at);
      return done("asked");
    }
    store.close(group.zaloId, "closed", at);
    ctx.directory.classifyGroup(group.zaloId, {
      kind: rec.kind, ...(rec.classId ? { classId: rec.classId } : {}), confidence: rec.confidence, evidence: { source: "rule", detail: rec.reason, at },
    });
    return done("rule");
  }

  // A private group: which student of the class is it?
  const classId = rec.classId;
  const roster = ctx.pack.students.list(classId);
  const base = { kind: "private" as const, classId };
  const prev = group.kind === "private" && group.classId === classId && group.subjectId !== undefined ? group.subjectId : undefined;
  if (roster.length === 0) {
    // No list to compare with yet: a name that plainly is a child's is enough; the list settles which child when it comes.
    if (plainName(rec.studentName)) {
      byName({ ...base, ...(prev ? { subjectId: prev } : {}) }, `${rec.reason}; lớp ${classId} chưa có danh sách để đối chiếu`);
      return "no-roster";
    }
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, ...(prev ? { subjectId: prev } : {}), confidence: 0.5, evidence: { source: "rule", detail: `${rec.reason}; lớp ${classId} chưa có danh sách để đối chiếu`, at },
    });
    return done("no-roster");
  }
  const rejected = store.rejectedFor(group.zaloId);
  const m = matchStudent(rec.studentName, roster.filter((r) => !rejected.includes(r.id)).map((r) => ({ id: r.id, name: r.name })), th);
  if (m.id !== undefined && m.score >= s.apply) {
    const student = roster.find((r) => r.id === m.id);
    const as = { ...base, subjectId: m.id };
    const twins = twinsOf(ctx, group, as);
    const why = `khớp danh sách lớp ${classId}: ${student?.name ?? m.id} (${Math.round(m.score * 100)}%)`;
    if (twins.length === 0) return byName(as, why);
    const ask = (g: GroupRecord): void => void store.propose({ groupId: g.zaloId, classId, candidateName: recognizeGroup(g.name, s.names).studentName ?? g.name, studentId: m.id ?? null, score: m.score, kind: "auto" }, at);
    doubt(ctx, twins, ask);
    ctx.directory.classifyGroup(group.zaloId, { ...as, confidence: m.score, evidence: { source: "sheet", detail: `${why}; bạn này có hơn một nhóm riêng`, at } });
    ask(ctx.directory.group(group.zaloId) as GroupRecord);
    return done("asked");
  }
  const otherStudent = m.id !== undefined && m.id !== prev && m.score >= s.confirm;
  if (prev !== undefined && roster.some((r) => r.id === prev) && !rejected.includes(prev) && !otherStudent) {
    // A rename that no longer reads as a name (a note added to the title): the student stays, nothing is re-stamped.
    return "kept-student";
  }
  ctx.directory.classifyGroup(group.zaloId, {
    ...base, confidence: Math.min(0.5, m.score), evidence: { source: "rule", detail: `${rec.reason}; chưa chắc học sinh nào trong lớp ${classId}`, at },
  });
  store.propose({ groupId: group.zaloId, classId, candidateName: rec.studentName, studentId: m.id ?? null, score: m.score }, at);
  return done("asked");
}

/** The class's list came or changed: its private groups are read again at once. */
export function rereadClass(ctx: Ctx, classId: string): void {
  const { names } = settingsOf(ctx);
  for (const g of ctx.directory.activeGroups()) {
    const rec = recognizeGroup(g.name, names);
    if (rec.classId === classId || g.classId === classId || rec.kind === "one_to_one") classifyOne(ctx, g);
  }
}

// --- members of private groups -----------------------------------------------------------------------------------

/** Guesses who is the student and who a parent in a private group. Messages count only where the archive kept their text. */
export async function refreshMembers(ctx: Ctx, group: GroupRecord, studentName: string): Promise<number> {
  const members = await ctx.pack.channel.groupMembers(group.zaloId);
  let set = 0;
  for (const m of members) {
    // A name like "Gv - …" gains nothing here: staff roles come from the management only.
    if (m.isSelf || ctx.directory.rolesOf(m.id).length > 0) continue;
    const act = ctx.pack.archive.memberActivity(group.zaloId, m.id, 30);
    const r = inferMemberRole({ name: m.displayName, messages: act.texts, homeworkPhotos: act.attachments }, studentName);
    if (r.role === "unknown") continue;
    ctx.directory.setMemberRole(group.zaloId, m.id, {
      role: r.role, ...(group.subjectId ? { subjectId: group.subjectId } : {}), confidence: r.confidence, evidence: { source: "rule", detail: r.evidence, at: ctx.clock.now() },
    });
    set++;
  }
  return set;
}

/**
 * Private groups whose members are read per look (each read is two calls to Zalo's unofficial API). After an install
 * every private group needs one: about 100 groups would be some 200 calls in a few seconds on the production account,
 * which risks it being flagged. A few per look (every 10 minutes) spreads them over hours.
 */
export const MEMBER_REFRESHES_PER_LOOK = 2;

/** Re-reads the members of at most `limit` private groups whose size changed since the last look; the rest wait for the next look. */
export async function refreshChangedMembers(ctx: Ctx, limit = MEMBER_REFRESHES_PER_LOOK): Promise<number> {
  if (!ctx.pack.channel.status().connected) return 0;
  const store = storeOf(ctx);
  let done = 0;
  for (const group of ctx.directory.activeGroups()) {
    if (done >= limit) break;
    if (group.kind !== "private" || !group.classId) continue;
    const key = `members:${group.zaloId}`;
    if (store.getState(key) === String(group.memberCount)) continue;
    const studentName = (group.subjectId ? ctx.pack.students.get(group.subjectId)?.name : undefined) ?? recognizeGroup(group.name, settingsOf(ctx).names).studentName;
    if (studentName === undefined) continue;
    done++;
    try {
      await refreshMembers(ctx, group, studentName);
    } catch (err) {
      ctx.log.warn({ groupId: group.zaloId, err: msgOf(err) }, "members could not be read");
    }
    // Recorded even after a failure, so one broken group never blocks the others; its next size change tries again.
    store.setState(key, String(group.memberCount));
  }
  return done;
}

// --- sync ---------------------------------------------------------------------------------------------------------

export type SyncReport =
  | { skipped: Bi }
  | { total: number; created: number; renamed: number; deactivated: number; reactivated: number; byKind: Record<string, number>; open: number };

/** Lists the account's groups, records them, classifies each and deactivates the ones the account is no longer in. */
export async function syncGroups(ctx: Ctx): Promise<SyncReport> {
  const channel = ctx.pack.channel;
  if (!channel.status().connected) return { skipped: { vi: "Zalo chưa kết nối", en: "Zalo is not connected" } };
  const groups = await channel.listGroups();
  const known = ctx.directory.activeGroups().map((g) => g.zaloId);
  // An empty answer while the bot knows groups is a glitch, not a mass removal.
  if (groups.length === 0 && known.length > 0) {
    ctx.log.warn({ known: known.length }, "the channel listed no groups; nothing changed");
    return { skipped: { vi: "Zalo trả về danh sách nhóm trống", en: "Zalo returned an empty group list" } };
  }
  const store = storeOf(ctx);
  const at = ctx.clock.now();
  const report = { total: groups.length, created: 0, renamed: 0, deactivated: 0, reactivated: 0, byKind: {} as Record<string, number>, open: 0 };
  for (const g of groups) {
    const up = ctx.directory.upsertGroup({ zaloId: g.id, name: g.name, memberCount: g.memberCount });
    if (up.created) report.created++;
    else if (up.renamedFrom !== undefined) report.renamed++;
    if (ctx.directory.group(g.id)?.active === false) {
      ctx.directory.setGroupActive(g.id, true);
      report.reactivated++;
    }
    classifyOne(ctx, ctx.directory.group(g.id) as GroupRecord);
    const kind = ctx.directory.group(g.id)?.kind ?? "unknown";
    report.byKind[kind] = (report.byKind[kind] ?? 0) + 1;
  }
  pairOneToOne(ctx);
  await refreshChangedMembers(ctx);

  const listed = new Set(groups.map((g) => g.id));
  const gone = known.filter((id) => !listed.has(id)).sort();
  const held = (store.getState("pending_deactivation") ?? "[]") !== "[]";
  // A pinned control or test group missing from one list is kept: it is switched off only when two syncs in a row miss
  // it (or Zalo says the bot left it, `self_removed`). One partial list must not silence the control room.
  const pin = ctx.pack.pinned();
  const pinnedIds = new Set([pin.controlGroupId, pin.testGroupId].filter((x): x is string => x !== undefined));
  const missedBefore = JSON.parse(store.getState("pinned_missing") ?? "[]") as string[];
  const pinnedGone = gone.filter((id) => pinnedIds.has(id));
  const spared = new Set(pinnedGone.filter((id) => !missedBefore.includes(id)));
  store.setState("pinned_missing", JSON.stringify(pinnedGone));
  let apply = true;
  if (gone.length >= MIN_MASS && gone.length / known.length > MASS_SHARE) {
    // Likely a partial list: wait until the next sync names the same groups.
    apply = store.getState("pending_deactivation") === JSON.stringify(gone);
    if (!apply) {
      store.setState("pending_deactivation", JSON.stringify(gone));
      ctx.pack.alert({
        level: "warn",
        key: "registry-mass-removal",
        titleVi: "Nhiều nhóm biến mất khỏi danh sách",
        detailVi: `${gone.length} trong ${known.length} nhóm không còn trong danh sách Zalo lần này. Linglot chưa tắt các nhóm đó; nếu lần đồng bộ sau vẫn vậy thì sẽ tắt.`,
        titleEn: "Many groups vanished from the list",
        detailEn: `${gone.length} of ${known.length} groups are missing from Zalo's list this time. Linglot has not switched them off; if the next sync says the same, it will.`,
      });
    }
  }
  if (apply) {
    for (const id of gone) {
      if (spared.has(id)) continue;
      ctx.directory.setGroupActive(id, false);
      store.close(id, "closed", at);
      report.deactivated++;
    }
    store.setState("pending_deactivation", "[]");
  }
  if (held && (apply || !(gone.length >= MIN_MASS && gone.length / known.length > MASS_SHARE))) {
    // The alerts have no "resolve": the same key with an info level says it is over.
    ctx.pack.alert({ level: "info", key: "registry-mass-removal-over", titleVi: "Danh sách nhóm đã ổn trở lại", detailVi: "Các nhóm từng biến mất khỏi danh sách Zalo đã được xử lý ở lần đồng bộ này.", titleEn: "The group list is fine again", detailEn: "The groups that vanished from Zalo's list were dealt with in this sync." });
  }
  report.open = activeItems(ctx).length;
  checkPinned(ctx, listed, groups.map((g) => g.name));
  store.setState("last_sync", at.toISOString());
  store.setState("rules", RULES);
  return report;
}

/** The pinned control group must exist; without one the batch is held and the admin is told (a name that looks right is offered). */
function checkPinned(ctx: Ctx, ids: Set<string>, names: string[]): void {
  const pinned = ctx.pack.pinned();
  if (pinned.controlGroupId === undefined) {
    const hint = names.find((n) => recognizeGroup(n, settingsOf(ctx).names).kind === "control");
    ctx.pack.alert({
      level: "warn",
      key: NO_CONTROL_ROOM_KEY,
      titleVi: "Chưa chọn nhóm điều hành",
      detailVi: `Chưa chọn nhóm điều hành (Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”), nên các câu hỏi xác nhận nhóm đang được giữ lại.${hint ? ` Có thể là nhóm "${hint}".` : ""}`,
      titleEn: "No control group chosen",
      detailEn: `No control group is chosen (dashboard, Settings, “Control group”), so the group-confirmation questions are held.${hint ? ` It may be the group "${hint}".` : ""}`,
    });
  } else if (!ids.has(pinned.controlGroupId)) {
    ctx.pack.alert({
      level: "warn",
      key: "registry-control-room-missing",
      titleVi: "Không thấy nhóm điều hành",
      detailVi: "Nhóm điều hành đã chọn không còn trong danh sách nhóm của tài khoản Zalo. Hãy chọn lại ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”.",
      titleEn: "The control group is missing",
      detailEn: "The chosen control group is no longer in the Zalo account's group list. Choose it again on the dashboard, Settings, “Control group”.",
    });
  }
}

/** True when a sync is due: never synced, or `syncEveryHours` have passed. */
export function syncDue(ctx: Ctx): boolean {
  const last = storeOf(ctx).getState("last_sync");
  if (last === undefined || storeOf(ctx).getState("rules") !== RULES) return true;
  return ctx.clock.now().getTime() - new Date(last).getTime() >= settingsOf(ctx).syncEveryHours * 3_600_000;
}

// --- the weekly question ------------------------------------------------------------------------------

type Line = {
  code: string; groupName: string; classId: string; studentName: string; newClassId: string;
  learner: boolean; proposed: boolean; unmatched: boolean; auto: boolean; leaver: boolean; moved: boolean; main: boolean; teachers: boolean; person: boolean; who: string;
};

function lineOf(ctx: Ctx, p: Pending): Line {
  const student = p.proposedStudentId ? ctx.pack.students.get(p.proposedStudentId) : null;
  const group = ctx.directory.group(groupOf(p));
  const name = student?.name ?? p.detail.studentName ?? "";
  return {
    code: codeOf(p.id), groupName: group?.name ?? p.candidateName, classId: p.classId, studentName: name, newClassId: p.detail.newClassId ?? "",
    proposed: p.kind === "student" && student !== null, unmatched: p.kind === "student" && student === null,
    auto: p.kind === "auto", leaver: p.kind === "leaver", moved: p.kind === "moved", main: p.kind === "main", teachers: p.kind === "teachers" && p.detail.learner === undefined, learner: p.detail.learner !== undefined, person: p.kind === "person", who: p.kind === "person" ? p.candidateName : "",
  };
}

/** Days between two such messages: what came up meanwhile waits for the next one. */
const ASK_EVERY_DAYS = 7;

/**
 * Asks the control group about everything really doubtful, all in one short message, and never again within a week. The
 * chosen ids are written down before sending, so a resend after a crash marks exactly what went out. In shadow mode the
 * message is only a draft and nothing is marked as asked. Held (and the admin warned) without a control room.
 */
export function sendConfirmBatch(ctx: Ctx): "sent" | "none" | "held" | "already" {
  const store = storeOf(ctx);
  const today = vnDay(ctx.clock.now());
  const saved = store.getState("batch");
  const batch = saved ? (JSON.parse(saved) as { day: string; ids: number[]; done: boolean }) : undefined;
  if (batch?.done === true && Date.parse(today) - Date.parse(batch.day) < ASK_EVERY_DAYS * 86_400_000) return "already";
  let ids = batch?.day === today ? batch.ids : [];
  const waiting = activeItems(ctx);
  if (ids.length === 0) ids = waiting.slice(0, settingsOf(ctx).maxConfirmPerDay).map((p) => p.id);
  if (ids.length === 0) return "none";
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    warnNoControlRoom(ctx, { vi: `${ids.length} nhóm cần xác nhận`, en: `${ids.length} group(s) to confirm` });
    return "held";
  }
  const items = ids.map((id) => store.get(id)).filter((p): p is Pending => p !== null && p.state === "open");
  if (items.length === 0) return "none";
  store.setState("batch", JSON.stringify({ day: today, ids, done: false }));
  const text = ctx.templates.both("registry-confirm", { count: items.length, items: items.map((p) => lineOf(ctx, p)), more: Math.max(0, waiting.length - items.length) });
  ctx.send({ threadId: control, threadKind: "group", text: text.vi, textEn: text.en }, { idempotencyKey: `registry-confirm:${today}` });
  if (modeOf(ctx) === "shadow") return "sent";
  store.markAsked(items.map((p) => p.id), today);
  store.setState("batch", JSON.stringify({ day: today, ids, done: true }));
  return "sent";
}

// --- answers in the control room ---------------------------------------------------------------------------------

const ANSWER_ROLES = ["admin", "bql", "staff"];
const CODE = /#g(\d+)/giu;
/** Answer words in both languages, compared with the folded answer as a whole (never fuzzy). */
const YES = ["dung", "dung roi", "dong y", "ok", "correct", "yes", "right"];
const NO = ["sai", "khong", "khong phai", "wrong", "no", "incorrect"];
const NOT_PRIVATE = ["khong phai nhom rieng", "not a private group", "not private"];
const KEEP = ["giu", "keep"];
const CLOSE = ["dong", "close"];

type ReplyKind = "confirmed" | "rejected" | "notFound" | "closed" | "unknown" | "noProposal" | "unclear" | "notPrivate" | "kept" | "closedGroup" | "movedClass" | "keptClass" | "classGroup" | "notClassGroup";
const REPLY_KINDS: ReplyKind[] = ["confirmed", "rejected", "notFound", "closed", "unknown", "noProposal", "unclear", "notPrivate", "kept", "closedGroup", "movedClass", "keptClass", "classGroup", "notClassGroup"];
type Reply = { code: string; kind: ReplyKind; groupName?: string; studentName?: string; classId?: string; name?: string };

/**
 * Reads "#G7 đúng" / "correct", "#G7 sai" / "wrong", "#G7 là <tên>" / "is <name>", "#G7 không phải nhóm riêng" /
 * "not a private group", "#G7 giữ" / "keep" and "#G7 đóng" / "close" (several per message) and applies them.
 */
export function answerPending(ctx: Ctx, e: IncomingEvent): Bi | undefined {
  const pinned = ctx.pack.pinned();
  if (e.kind !== "message" || !e.text || (e.threadId !== pinned.controlGroupId && e.threadId !== pinned.testGroupId)) return undefined;
  if (!ANSWER_ROLES.some((r) => ctx.directory.hasRole(e.senderId, r))) return undefined;
  const text = e.text.normalize("NFC");
  const marks = [...text.matchAll(CODE)];
  if (marks.length === 0) return undefined;

  const store = storeOf(ctx);
  const s = settingsOf(ctx);
  const th = thresholds(s);
  const at = ctx.clock.now();
  const replies: Reply[] = [];
  /** Answers already worded (about a person). */
  const free: Bi[] = [];
  const person = (detail: string) => ({ source: "person" as const, detail, at });

  marks.forEach((m, i) => {
    const code = `#G${m[1] as string}`;
    const end = marks[i + 1]?.index ?? text.length;
    const rest = text.slice((m.index ?? 0) + m[0].length, end).trim().replace(/^[:,.\-–—\s]+|[.!\s]+$/gu, "");
    const word = foldVi(rest);
    const p = store.get(Number(m[1]));
    if (!p) return void replies.push({ code, kind: "unknown" });
    if (p.state !== "open") return void replies.push({ code, kind: "closed" });
    const group = ctx.directory.group(p.groupId);
    const groupName = group?.name ?? p.candidateName;
    const info = { code, groupName, classId: p.classId };
    const confirmWith = (studentId: string): void => {
      const student = ctx.pack.students.get(studentId);
      ctx.directory.classifyGroup(p.groupId, { kind: "private", classId: p.classId, subjectId: studentId, confidence: 1, evidence: person(`xác nhận bởi ${e.senderId}`) });
      store.close(p.groupId, "confirmed", at, e.senderId);
      ctx.pack.groupClassified({ groupId: p.groupId, kind: "private", classId: p.classId });
      settleTwins(ctx, p.groupId, e.senderId);
      replies.push({ ...info, kind: "confirmed", studentName: student?.name ?? "" });
    };

    if (p.kind === "person") {
      const said = placePerson(ctx, p, word, e.senderId);
      if (said === undefined) return void replies.push({ ...info, kind: "unclear" });
      store.close(p.groupId, "confirmed", at, e.senderId);
      return void free.push(said);
    }
    if (p.kind === "main" || p.kind === "teachers") {
      if (YES.includes(word)) {
        ctx.directory.classifyGroup(p.groupId, { kind: p.kind, ...(p.classId !== "" ? { classId: p.classId } : {}), confidence: 1, evidence: person(`xác nhận bởi ${e.senderId}`) });
        store.close(p.groupId, "confirmed", at, e.senderId);
        ctx.pack.groupClassified({ groupId: p.groupId, kind: p.kind, ...(p.classId !== "" ? { classId: p.classId } : {}) });
        settleTwins(ctx, p.groupId, e.senderId);
        return void replies.push({ ...info, kind: "classGroup" });
      }
      if (NO.includes(word)) {
        ctx.directory.classifyGroup(p.groupId, { kind: "unknown", confidence: 1, evidence: person(`không phải nhóm của lớp, theo ${e.senderId}`) });
        store.close(p.groupId, "closed", at, e.senderId);
        return void replies.push({ ...info, kind: "notClassGroup" });
      }
      return void replies.push({ ...info, kind: "unclear" });
    }
    if (NOT_PRIVATE.includes(word)) {
      ctx.directory.classifyGroup(p.groupId, { kind: "unknown", confidence: 1, evidence: person(`không phải nhóm riêng, theo ${e.senderId}`) });
      store.close(p.groupId, "closed", at, e.senderId);
      return void replies.push({ ...info, kind: "notPrivate" });
    }
    if (p.kind === "leaver") {
      if (KEEP.includes(word)) {
        store.close(p.groupId, "closed", at, e.senderId);
        if (group?.confirmed) ctx.directory.confirmGroup(p.groupId, e.senderId);
        return void replies.push({ ...info, kind: "kept", studentName: p.detail.studentName ?? "" });
      }
      if (CLOSE.includes(word)) {
        ctx.directory.classifyGroup(p.groupId, { kind: "unknown", confidence: 1, evidence: person(`đóng vì ${p.detail.studentName ?? "học sinh"} rời lớp, theo ${e.senderId}`) });
        store.close(p.groupId, "closed", at, e.senderId);
        return void replies.push({ ...info, kind: "closedGroup", studentName: p.detail.studentName ?? "" });
      }
      return void replies.push({ ...info, kind: "unclear" });
    }
    if (p.kind === "moved") {
      const newClass = p.detail.newClassId ?? "";
      if (YES.includes(word)) {
        if (p.detail.was === "main" || p.detail.was === "teachers") {
          ctx.directory.classifyGroup(p.groupId, { kind: p.detail.was, classId: newClass, confidence: 1, evidence: person(`chuyển lớp ${p.classId} → ${newClass}, theo ${e.senderId}`) });
          store.close(p.groupId, "confirmed", at, e.senderId);
          ctx.pack.groupClassified({ groupId: p.groupId, kind: p.detail.was, classId: newClass });
          return void replies.push({ ...info, kind: "movedClass", studentName: "", name: newClass });
        }
        const rec = recognizeGroup(group?.name ?? "", s.names);
        const hit = rec.studentName ? matchStudent(rec.studentName, ctx.pack.students.list(newClass).map((r) => ({ id: r.id, name: r.name })), th) : undefined;
        const found = hit?.id !== undefined && hit.score >= s.confirm ? hit.id : undefined;
        // No such student in the new class (yet): the subject stays and a normal question is opened for the new class.
        const subject = found ?? p.proposedStudentId ?? undefined;
        ctx.directory.classifyGroup(p.groupId, { kind: "private", classId: newClass, ...(subject ? { subjectId: subject } : {}), confidence: 1, evidence: person(`chuyển lớp ${p.classId} → ${newClass}, theo ${e.senderId}`) });
        store.close(p.groupId, "confirmed", at, e.senderId);
        if (found === undefined) store.propose({ groupId: p.groupId, classId: newClass, candidateName: rec.studentName ?? groupName, studentId: null, score: 0 }, at);
        ctx.pack.groupClassified({ groupId: p.groupId, kind: "private", classId: newClass });
        return void replies.push({ ...info, kind: "movedClass", studentName: p.detail.studentName ?? "", name: newClass });
      }
      if (NO.includes(word)) {
        store.setState(`moved-ignored:${p.groupId}`, groupName);
        if (group && !group.confirmed) ctx.directory.confirmGroup(p.groupId, e.senderId);
        store.close(p.groupId, "closed", at, e.senderId);
        return void replies.push({ ...info, kind: "keptClass", studentName: p.detail.studentName ?? "" });
      }
      return void replies.push({ ...info, kind: "unclear" });
    }

    if (YES.includes(word)) {
      if (p.proposedStudentId === null) return void replies.push({ ...info, kind: "noProposal" });
      return confirmWith(p.proposedStudentId);
    }
    if (NO.includes(word)) {
      // A rejected match the bot had applied is taken back.
      if (p.kind === "auto" && group && !group.confirmed) {
        ctx.directory.classifyGroup(p.groupId, { kind: "private", classId: p.classId, confidence: 0.3, evidence: { source: "rule", detail: `người xác nhận ${code} nói sai, đang chờ chọn lại`, at } });
      }
      store.reject(p.id);
      return void replies.push({ ...info, kind: "rejected" });
    }
    const named = /^(?:la|is)(?:\s*:\s*|\s+)(\S.*)$/u.exec(word);
    if (named) {
      const name = rest.replace(/^[^\s:]+\s*:?\s*/u, "").trim();
      const m2 = matchStudent(name, ctx.pack.students.list(p.classId).map((r) => ({ id: r.id, name: r.name })), th);
      if (m2.id !== undefined && (m2.score >= s.apply || (m2.score >= s.confirm && m2.alternatives.length === 0))) return confirmWith(m2.id);
      return void replies.push({ ...info, kind: "notFound", name });
    }
    replies.push({ ...info, kind: "unclear" });
  });
  const items = replies.map((r) => ({
    code: r.code, groupName: r.groupName ?? "", studentName: r.studentName ?? "", classId: r.classId ?? "", noClass: (r.classId ?? "") === "", name: r.name ?? "",
    ...Object.fromEntries(REPLY_KINDS.map((k) => [k, r.kind === k])),
  }));
  const rest = items.length > 0 ? ctx.templates.both("registry-answer", { items }) : { vi: "", en: "" };
  const join = (lang: "vi" | "en"): string => [...free.map((b) => b[lang]), rest[lang].trim()].filter((x) => x !== "").join("\n");
  return { vi: join("vi"), en: join("en") };
}

// --- groups waiting -----------------------------------------------------------------------------------------------

/** Writes down how the last roster read went, in both languages (`roster_status` keeps the Vietnamese). */
export function setRosterStatus(ctx: Ctx, status: Bi): void {
  const store = storeOf(ctx);
  store.setState("roster_status", status.vi);
  store.setState("roster_status_en", status.en);
}

/**
 * What "nhóm chưa khớp" / "unmatched groups" shows: the items with their codes (questions and the bot's own unconfirmed
 * matches), and groups no rule recognized.
 */
export function listUnmatched(ctx: Ctx): Bi {
  const store = storeOf(ctx);
  const items = activeItems(ctx).map((p) => lineOf(ctx, p));
  const unknown = ctx.directory.activeGroups().filter((g) => g.kind === "unknown").map((g) => g.name).sort();
  const status = store.getState("roster_status");
  return ctx.templates.both("registry-unmatched", {
    count: items.length, items, unknownCount: Math.min(unknown.length, 10), unknownMore: unknown.length > 10, unknown: unknown.slice(0, 10),
    ...(status ? { rosterStatus: { vi: status, en: store.getState("roster_status_en") ?? status } } : {}),
  });
}

// --- rosters ------------------------------------------------------------------------------------------------------

export type RosterRun =
  | { status: "not-configured"; message: Bi }
  | { status: "empty"; message: Bi }
  | { status: "first"; message: Bi }
  | { status: "same"; message: Bi }
  | { status: "needs-approval"; message: Bi; rows: RosterEntry[]; summary: Bi };

/** How many roster changes of this class have been applied: part of the approval's key, so an old approval never blocks a new one. */
export const rosterGeneration = (ctx: Ctx, classId: string): number => Number(storeOf(ctx).getState(`roster_gen:${classId}`) ?? "0");

function describeDiff(ctx: Ctx, classId: string, diff: RosterDiff, existing: Map<string, string>): Bi {
  return ctx.templates.both("registry-roster", {
    classId,
    added: diff.added.map((r) => ({ vi: `${r.name} (dòng ${r.row})`, en: `${r.name} (row ${r.row})` })),
    renamed: diff.renamed.map((r) => `${r.from} → ${r.to}`),
    removed: diff.removed.map((r) => existing.get(r.id) ?? r.name),
    duplicates: diff.duplicates,
  });
}

/**
 * Reads one class's sheet. The first import (the class has no students) is applied; later ones are compared with what
 * the bot has and, if they differ, come back as `needs-approval` with the diff written out for the approver.
 */
export async function importRoster(ctx: Ctx, classId: string): Promise<RosterRun> {
  let rows: RosterEntry[];
  try {
    rows = await ctx.pack.roster.read(classId);
  } catch (err) {
    if (err instanceof RosterNotConfigured) {
      setRosterStatus(ctx, { vi: `chưa cấu hình: ${err.messageVi}`, en: `not set up: ${err.messageEn}` });
      ctx.pack.alert({ level: "info", key: "registry-roster-not-configured", titleVi: "Chưa nhập được danh sách lớp", detailVi: err.messageVi, titleEn: "A class list could not be imported", detailEn: err.messageEn });
      return { status: "not-configured", message: { vi: `Chưa cấu hình: ${err.messageVi}`, en: `Not set up: ${err.messageEn}` } };
    }
    throw err;
  }
  if (rows.length === 0) {
    return {
      status: "empty",
      message: { vi: `Không thấy học sinh nào trong tab DANH SÁCH của lớp ${classId}. {{Me}} giữ nguyên danh sách cũ.`, en: `No students found in the DANH SÁCH tab of class ${classId}. I am keeping the old list.` },
    };
  }
  const existing = ctx.pack.students.list(classId);
  const diff = diffRoster(existing, rows, thresholds(settingsOf(ctx)));
  for (const name of diff.duplicates) {
    ctx.pack.alert({ level: "warn", key: `registry-duplicate:${classId}:${foldVi(name)}`, titleVi: `Tên trùng trong lớp ${classId}`, detailVi: `Bảng tính lớp ${classId} có hơn một bạn tên "${name}". Hãy kiểm tra để không nhầm bạn.`, titleEn: `Duplicate name in class ${classId}`, detailEn: `The sheet of class ${classId} has more than one student called "${name}". Please check so they are not mixed up.` });
  }
  setRosterStatus(ctx, { vi: `đã đọc lớp ${classId}`, en: `class ${classId} read` });
  if (existing.length === 0) {
    ctx.pack.students.addMany(classId, rows);
    rereadClass(ctx, classId);
    ctx.log.info({ classId, count: rows.length }, "first roster import applied");
    return { status: "first", message: ctx.templates.both("registry-roster-first", { classId, count: rows.length, duplicates: diff.duplicates }) };
  }
  if (!rosterChanged(diff)) {
    if (diff.moved.length > 0) ctx.pack.students.apply(classId, { ...diff, added: [], renamed: [], removed: [] });
    return { status: "same", message: { vi: `Danh sách lớp ${classId} không có gì thay đổi.`, en: `The list of class ${classId} has not changed.` } };
  }
  const summary = describeDiff(ctx, classId, diff, new Map(existing.map((e) => [e.id, e.name])));
  return { status: "needs-approval", message: summary, rows, summary };
}

/**
 * Applies a sheet snapshot that was approved: compared again with what the bot has now, so a stale approval changes only what
 * still differs. A leaver whose private group a person confirmed gets a question of its own ("giữ hay đóng?").
 */
export function applyRosterRows(ctx: Ctx, classId: string, rows: RosterEntry[]): { added: number; renamed: number; removed: number } {
  const diff = diffRoster(ctx.pack.students.list(classId), rows, thresholds(settingsOf(ctx)));
  const done = ctx.pack.students.apply(classId, diff);
  const store = storeOf(ctx);
  for (const r of diff.removed) {
    for (const g of ctx.directory.groupsOfSubject(r.id)) {
      if (!g.confirmed || g.kind === "teachers" || store.openFor(g.zaloId)) continue;
      store.propose({ groupId: g.zaloId, classId, candidateName: g.name, studentId: r.id, score: 1, kind: "leaver", detail: { studentName: r.name } }, ctx.clock.now());
    }
  }
  store.setState(`roster_gen:${classId}`, String(rosterGeneration(ctx, classId) + 1));
  rereadClass(ctx, classId);
  return done;
}

/** A short digest of the sheet rows, for keys. */
export const rowsDigest = (rows: RosterEntry[]): string => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);

/** The control room that approvals go to, or undefined (the caller holds the work and warns). */
export function controlRoom(ctx: Ctx, what: Bi): string | undefined {
  const id = ctx.pack.pinned().controlGroupId;
  if (id === undefined) warnNoControlRoom(ctx, what);
  return id;
}
