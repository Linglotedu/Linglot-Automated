import { createHash } from "node:crypto";
import { foldVi, vnParts, type Bi, type FeatureCtx, type GroupRecord, type IncomingEvent, type Mode } from "@linglot/core";
import { inferMemberRole } from "../../src/member-roles.js";
import { matchStudent, type MatchThresholds } from "../../src/matching.js";
import { recognizeGroup } from "../../src/recognition.js";
import type { LinglotServices } from "../../src/services.js";
import type { RosterEntry } from "../../src/roster/danh-sach.js";
import { RosterNotConfigured } from "../../src/roster/sheet-source.js";
import { diffRoster, rosterChanged, type RosterDiff } from "../../src/students.js";
import type { RegistrySettings } from "./settings.js";
import { placePerson } from "./groups.js";
import { codeOf, RegistryStore, type Pending } from "./store.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "group-registry";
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

/** Open items of groups the bot is still in. */
export function activeItems(ctx: Ctx): Pending[] {
  return storeOf(ctx).openItems().filter((p) => ctx.directory.group(p.groupId)?.active === true);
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

/** A confirmed private group whose new name says another class: nothing changes, one question is raised (and not again for the same name once answered "sai"). */
function raiseMoved(ctx: Ctx, group: GroupRecord, newClassId: string): void {
  const store = storeOf(ctx);
  if (store.getState(`moved-ignored:${group.zaloId}`) === group.name || store.openFor(group.zaloId)) return;
  const student = group.subjectId ? ctx.pack.students.get(group.subjectId) : null;
  store.propose(
    { groupId: group.zaloId, classId: group.classId ?? "", candidateName: group.name, studentId: group.subjectId ?? null, score: 1, kind: "moved", detail: { newClassId, studentName: student?.name ?? "" } },
    ctx.clock.now(),
  );
}

/**
 * Reads the group's name and records its classification. A classification a person confirmed is never replaced (the
 * directory refuses it). The control and test groups are the pinned ids, whatever their names say.
 */
export function classifyOne(ctx: Ctx, group: GroupRecord): ClassifyOutcome {
  const s = settingsOf(ctx);
  const th = thresholds(s);
  const store = storeOf(ctx);
  const at = ctx.clock.now();
  const pinned = ctx.pack.pinned();
  const before = `${group.kind}|${group.classId ?? ""}|${group.subjectId ?? ""}`;
  const done = (outcome: ClassifyOutcome): ClassifyOutcome => {
    const now = ctx.directory.group(group.zaloId);
    if (now && `${now.kind}|${now.classId ?? ""}|${now.subjectId ?? ""}` !== before) {
      ctx.pack.groupClassified({ groupId: group.zaloId, kind: now.kind, ...(now.classId ? { classId: now.classId } : {}) });
    }
    return outcome;
  };

  const pin = group.zaloId === pinned.controlGroupId ? "control" : group.zaloId === pinned.testGroupId ? "test" : undefined;
  if (pin) {
    store.close(group.zaloId, "closed", at);
    if (!(group.kind === pin && group.confirmed)) {
      ctx.directory.classifyGroup(group.zaloId, {
        kind: pin, confidence: 1, evidence: { source: "person", detail: `nhóm ${pin === "control" ? "điều hành" : "thử nghiệm"} được chọn trên Bảng điều khiển`, at },
      });
    }
    return done("pinned");
  }

  const rec = recognizeGroup(group.name, s.names);
  if (group.confirmed) {
    const movedAway = group.kind === "private" && group.subjectId && rec.kind === "private" && rec.classId !== undefined && rec.classId !== group.classId;
    // A "moved" question goes stale when the name reads as the original class again.
    const open = store.openFor(group.zaloId);
    if (open?.kind === "moved" && !movedAway) store.close(group.zaloId, "closed", at);
    if (group.kind === "private" && group.subjectId && rec.kind === "private" && rec.classId !== undefined && rec.classId !== group.classId) raiseMoved(ctx, group, rec.classId);
    return "kept";
  }

  if (rec.kind !== "private" || rec.classId === undefined || rec.studentName === undefined) {
    const classKind = rec.classId !== undefined && (rec.kind === "main" || rec.kind === "teachers") ? rec.kind : undefined;
    // A rename that drops the class prefix ("Minh Hiền") keeps the student while the name still reads as theirs.
    if (rec.kind === "unknown" && rec.classId === undefined && group.kind === "private" && group.subjectId) {
      const student = ctx.pack.students.get(group.subjectId);
      if (student && matchStudent(group.name, [{ id: student.id, name: student.name }], th).score >= s.apply) return "kept-student";
    }
    if (classKind === undefined) store.close(group.zaloId, "closed", at);
    ctx.directory.classifyGroup(group.zaloId, {
      kind: rec.kind, ...(rec.classId ? { classId: rec.classId } : {}), confidence: rec.confidence, evidence: { source: "rule", detail: rec.reason, at },
    });
    // A class's main and teacher groups wait for a person's word too: until then nothing is written there.
    if (classKind !== undefined) store.propose({ groupId: group.zaloId, classId: rec.classId as string, candidateName: group.name, studentId: null, score: rec.confidence, kind: classKind }, at);
    return done("rule");
  }

  // A private group: which student of the class is it?
  const classId = rec.classId;
  const roster = ctx.pack.students.list(classId);
  const base = { kind: "private" as const, classId };
  const prev = group.kind === "private" && group.classId === classId && group.subjectId !== undefined ? group.subjectId : undefined;
  if (roster.length === 0) {
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, ...(prev ? { subjectId: prev } : {}), confidence: 0.5, evidence: { source: "rule", detail: `${rec.reason}; lớp ${classId} chưa có danh sách để đối chiếu`, at },
    });
    return done("no-roster");
  }
  const rejected = store.rejectedFor(group.zaloId);
  const m = matchStudent(rec.studentName, roster.filter((r) => !rejected.includes(r.id)).map((r) => ({ id: r.id, name: r.name })), th);
  if (m.id !== undefined && m.score >= s.apply) {
    const student = roster.find((r) => r.id === m.id);
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, subjectId: m.id, confidence: m.score, evidence: { source: "sheet", detail: `khớp danh sách lớp ${classId}: ${student?.name ?? m.id} (${Math.round(m.score * 100)}%)`, at },
    });
    // The match stands, but M23 blocks family sends until a person confirms it: it goes into the daily batch as a one-tap item.
    store.propose({ groupId: group.zaloId, classId, candidateName: rec.studentName, studentId: m.id, score: m.score, kind: "auto" }, at);
    return done("matched");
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
  if (last === undefined) return true;
  return ctx.clock.now().getTime() - new Date(last).getTime() >= settingsOf(ctx).syncEveryHours * 3_600_000;
}

// --- the daily confirmation message ------------------------------------------------------------------------------

type Line = {
  code: string; groupName: string; classId: string; studentName: string; newClassId: string;
  proposed: boolean; unmatched: boolean; auto: boolean; leaver: boolean; moved: boolean; main: boolean; teachers: boolean;
};

function lineOf(ctx: Ctx, p: Pending): Line {
  const student = p.proposedStudentId ? ctx.pack.students.get(p.proposedStudentId) : null;
  const group = ctx.directory.group(p.groupId);
  const name = student?.name ?? p.detail.studentName ?? "";
  return {
    code: codeOf(p.id), groupName: group?.name ?? p.candidateName, classId: p.classId, studentName: name, newClassId: p.detail.newClassId ?? "",
    proposed: p.kind === "student" && student !== null, unmatched: p.kind === "student" && student === null,
    auto: p.kind === "auto", leaver: p.kind === "leaver", moved: p.kind === "moved", main: p.kind === "main", teachers: p.kind === "teachers",
  };
}

/**
 * Sends the one daily message to the control room: up to `maxConfirmPerDay` items, questions before the bot's own matches.
 * The chosen ids are written down before sending, so a resend after a crash marks exactly what went out. In shadow mode the
 * message is only a draft and nothing is marked as asked. Held (and the admin warned) without a control room.
 */
export function sendConfirmBatch(ctx: Ctx): "sent" | "none" | "held" | "already" {
  const store = storeOf(ctx);
  const today = vnDay(ctx.clock.now());
  const saved = store.getState("batch");
  const batch = saved ? (JSON.parse(saved) as { day: string; ids: number[]; done: boolean }) : undefined;
  if (batch?.day === today && batch.done) return "already";
  let ids = batch?.day === today ? batch.ids : [];
  if (ids.length === 0) ids = activeItems(ctx).slice(0, settingsOf(ctx).maxConfirmPerDay).map((p) => p.id);
  if (ids.length === 0) return "none";
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    warnNoControlRoom(ctx, { vi: `${ids.length} nhóm cần xác nhận`, en: `${ids.length} group(s) to confirm` });
    return "held";
  }
  const items = ids.map((id) => store.get(id)).filter((p): p is Pending => p !== null && p.state === "open");
  if (items.length === 0) {
    store.setState("batch", JSON.stringify({ day: today, ids, done: true }));
    return "none";
  }
  store.setState("batch", JSON.stringify({ day: today, ids, done: false }));
  const text = ctx.templates.both("registry-confirm", { count: items.length, items: items.map((p) => lineOf(ctx, p)) });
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
        ctx.directory.classifyGroup(p.groupId, { kind: p.kind, classId: p.classId, confidence: 1, evidence: person(`xác nhận bởi ${e.senderId}`) });
        store.close(p.groupId, "confirmed", at, e.senderId);
        ctx.pack.groupClassified({ groupId: p.groupId, kind: p.kind, classId: p.classId });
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
    code: r.code, groupName: r.groupName ?? "", studentName: r.studentName ?? "", classId: r.classId ?? "", name: r.name ?? "",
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
      if (!g.confirmed || store.openFor(g.zaloId)) continue;
      store.propose({ groupId: g.zaloId, classId, candidateName: g.name, studentId: r.id, score: 1, kind: "leaver", detail: { studentName: r.name } }, ctx.clock.now());
    }
  }
  store.setState(`roster_gen:${classId}`, String(rosterGeneration(ctx, classId) + 1));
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
