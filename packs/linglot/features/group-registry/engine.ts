import { foldVi, vnParts, type FeatureCtx, type GroupRecord, type IncomingEvent, type Mode } from "@linglot/core";
import { inferMemberRole } from "../../src/member-roles.js";
import { matchStudent, type MatchThresholds } from "../../src/matching.js";
import { recognizeGroup } from "../../src/recognition.js";
import type { LinglotServices } from "../../src/services.js";
import type { RosterEntry } from "../../src/roster/danh-sach.js";
import { RosterNotConfigured } from "../../src/roster/sheet-source.js";
import { diffRoster, rosterChanged, type RosterDiff } from "../../src/students.js";
import type { RegistrySettings } from "./settings.js";
import { codeOf, RegistryStore, type Pending } from "./store.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "group-registry";
const NO_CONTROL_ROOM_KEY = "registry-no-control-room";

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

/** Raises the doctor/admin warning for a missing control room (deduped by key) and says so in the log. */
function warnNoControlRoom(ctx: Ctx, what: string): void {
  ctx.log.warn({ what }, "control room is not pinned; held");
  ctx.pack.alert({
    level: "warn",
    key: NO_CONTROL_ROOM_KEY,
    titleVi: "Chưa chọn nhóm điều hành",
    detailVi: `Chưa chọn nhóm điều hành trên trang quản trị nên Linglot giữ lại việc này: ${what}. Hãy chọn nhóm điều hành ở mục Zalo.`,
  });
}

// --- classifying one group ---------------------------------------------------------------------------------------

export type ClassifyOutcome = "kept" | "pinned" | "rule" | "matched" | "kept-student" | "asked" | "no-roster";

/**
 * Reads the group's name and records its classification. A classification a person confirmed is never replaced (the
 * directory refuses it). The control and test groups are the pinned ids, whatever their names say.
 */
export function classifyOne(ctx: Ctx, group: GroupRecord): ClassifyOutcome {
  const s = settingsOf(ctx);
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
        kind: pin, confidence: 1, evidence: { source: "person", detail: `nhóm ${pin === "control" ? "điều hành" : "thử nghiệm"} được chọn trên trang quản trị`, at },
      });
    }
    return done("pinned");
  }
  if (group.confirmed) return "kept";

  const rec = recognizeGroup(group.name, s.names);
  if (rec.kind !== "private" || rec.classId === undefined || rec.studentName === undefined) {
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
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, ...(prev ? { subjectId: prev } : {}), confidence: 0.5, evidence: { source: "rule", detail: `${rec.reason}; lớp ${classId} chưa có danh sách để đối chiếu`, at },
    });
    return done("no-roster");
  }
  const rejected = store.rejectedFor(group.zaloId);
  const m = matchStudent(rec.studentName, roster.filter((r) => !rejected.includes(r.id)).map((r) => ({ id: r.id, name: r.name })), thresholds(s));
  if (m.id !== undefined && m.score >= s.apply) {
    const student = roster.find((r) => r.id === m.id);
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, subjectId: m.id, confidence: m.score, evidence: { source: "sheet", detail: `khớp danh sách lớp ${classId}: ${student?.name ?? m.id} (${Math.round(m.score * 100)}%)`, at },
    });
    store.close(group.zaloId, "auto", at);
    return done("matched");
  }
  if (prev !== undefined && roster.some((r) => r.id === prev) && !rejected.includes(prev)) {
    // A rename that no longer reads as a name (a note added to the title): the student stays.
    ctx.directory.classifyGroup(group.zaloId, {
      ...base, subjectId: prev, confidence: group.confidence, evidence: { source: group.evidence?.source === "sheet" ? "sheet" : "rule", detail: group.evidence?.detail ?? "giữ học sinh đã khớp trước đó", at },
    });
    store.close(group.zaloId, "auto", at);
    return done("kept-student");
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
    if (m.isSelf || ctx.directory.rolesOf(m.id).length > 0) continue;
    const messages = (
      ctx.db
        .prepare("SELECT text FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in' AND text IS NOT NULL ORDER BY at DESC LIMIT 30")
        .all(group.zaloId, m.id) as { text: string }[]
    ).map((r) => r.text);
    const photos = (
      ctx.db.prepare("SELECT COALESCE(SUM(attachment_count), 0) AS n FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in'").get(group.zaloId, m.id) as { n: number }
    ).n;
    const r = inferMemberRole({ name: m.displayName, messages, homeworkPhotos: photos }, studentName);
    if (r.role === "unknown") continue;
    ctx.directory.setMemberRole(group.zaloId, m.id, {
      role: r.role, ...(group.subjectId ? { subjectId: group.subjectId } : {}), confidence: r.confidence, evidence: { source: "rule", detail: r.evidence, at: ctx.clock.now() },
    });
    set++;
  }
  return set;
}

/** Re-reads the members of a private group when its size changed since the last look. */
async function refreshMembersIfChanged(ctx: Ctx, groupId: string): Promise<void> {
  const group = ctx.directory.group(groupId);
  if (!group || group.kind !== "private" || !group.classId) return;
  const key = `members:${groupId}`;
  const store = storeOf(ctx);
  if (store.getState(key) === String(group.memberCount)) return;
  const studentName = (group.subjectId ? ctx.pack.students.get(group.subjectId)?.name : undefined) ?? recognizeGroup(group.name, settingsOf(ctx).names).studentName;
  if (studentName === undefined) return;
  try {
    await refreshMembers(ctx, group, studentName);
    store.setState(key, String(group.memberCount));
  } catch (err) {
    ctx.log.warn({ groupId, err: msgOf(err) }, "members could not be read");
  }
}

// --- sync ---------------------------------------------------------------------------------------------------------

export type SyncReport =
  | { skipped: string }
  | { total: number; created: number; renamed: number; deactivated: number; reactivated: number; byKind: Record<string, number>; open: number };

/** Lists the account's groups, records them, classifies each and deactivates the ones the account is no longer in. */
export async function syncGroups(ctx: Ctx): Promise<SyncReport> {
  const channel = ctx.pack.channel;
  if (!channel.status().connected) return { skipped: "Zalo chưa kết nối" };
  const groups = await channel.listGroups();
  const known = (ctx.db.prepare("SELECT zalo_id FROM dir_groups WHERE active = 1").all() as { zalo_id: string }[]).map((r) => r.zalo_id);
  // An empty answer while the bot knows groups is a glitch, not a mass removal.
  if (groups.length === 0 && known.length > 0) {
    ctx.log.warn({ known: known.length }, "the channel listed no groups; nothing changed");
    return { skipped: "Zalo trả về danh sách nhóm trống" };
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
    const rec = ctx.directory.group(g.id) as GroupRecord;
    classifyOne(ctx, rec);
    const kind = ctx.directory.group(g.id)?.kind ?? "unknown";
    report.byKind[kind] = (report.byKind[kind] ?? 0) + 1;
    await refreshMembersIfChanged(ctx, g.id);
  }
  const listed = new Set(groups.map((g) => g.id));
  for (const id of known) {
    if (listed.has(id)) continue;
    ctx.directory.setGroupActive(id, false);
    store.close(id, "closed", at);
    report.deactivated++;
  }
  report.open = store.openItems().length;
  checkPinned(ctx, new Set(groups.map((g) => g.id)), groups.map((g) => g.name));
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
      detailVi: `Chưa chọn nhóm điều hành trên trang quản trị, nên các câu hỏi xác nhận nhóm đang được giữ lại.${hint ? ` Có thể là nhóm "${hint}".` : ""}`,
    });
  } else if (!ids.has(pinned.controlGroupId)) {
    ctx.pack.alert({
      level: "warn",
      key: "registry-control-room-missing",
      titleVi: "Không thấy nhóm điều hành",
      detailVi: "Nhóm điều hành đã chọn không còn trong danh sách nhóm của tài khoản Zalo. Hãy kiểm tra lại ở trang quản trị.",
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

type Line = { code: string; groupName: string; classId: string; studentName: string; proposed: boolean; unmatched: boolean };

function lineOf(ctx: Ctx, p: Pending): Line {
  const student = p.proposedStudentId ? ctx.pack.students.get(p.proposedStudentId) : null;
  const group = ctx.directory.group(p.groupId);
  return {
    code: codeOf(p.id), groupName: group?.name ?? p.candidateName, classId: p.classId,
    studentName: student?.name ?? "", proposed: student !== null, unmatched: student === null,
  };
}

/** Sends the one daily message with up to `maxConfirmPerDay` items to the control room. Held (and the admin warned) without one. */
export function sendConfirmBatch(ctx: Ctx): "sent" | "none" | "held" | "already" {
  const store = storeOf(ctx);
  const today = vnDay(ctx.clock.now());
  if (store.getState("last_confirm") === today) return "already";
  const items = store.openItems().slice(0, settingsOf(ctx).maxConfirmPerDay);
  if (items.length === 0) return "none";
  const control = ctx.pack.pinned().controlGroupId;
  if (control === undefined) {
    warnNoControlRoom(ctx, `${items.length} nhóm cần xác nhận`);
    return "held";
  }
  const text = ctx.templates.render("registry-confirm", { count: items.length, items: items.map((p) => lineOf(ctx, p)) });
  ctx.send({ threadId: control, threadKind: "group", text }, { idempotencyKey: `registry-confirm:${today}` });
  store.markAsked(items.map((p) => p.id), today);
  store.setState("last_confirm", today);
  return "sent";
}

// --- answers in the control room ---------------------------------------------------------------------------------

const ANSWER_ROLES = ["admin", "bql", "staff"];
const CODE = /#g(\d+)/giu;

type Reply = { code: string; kind: "confirmed" | "rejected" | "notFound" | "closed" | "unknown" | "noProposal" | "unclear"; groupName?: string; studentName?: string; classId?: string; name?: string };

/** Reads "#G7 đúng", "#G7 sai", "#G7 là <tên>" (several per message) and applies them. Returns the reply text, or undefined if nothing was for us. */
export function answerPending(ctx: Ctx, e: IncomingEvent): string | undefined {
  const pinned = ctx.pack.pinned();
  if (e.kind !== "message" || !e.text || (e.threadId !== pinned.controlGroupId && e.threadId !== pinned.testGroupId)) return undefined;
  if (!ANSWER_ROLES.some((r) => ctx.directory.hasRole(e.senderId, r))) return undefined;
  const text = e.text.normalize("NFC");
  const marks = [...text.matchAll(CODE)];
  if (marks.length === 0) return undefined;

  const store = storeOf(ctx);
  const s = settingsOf(ctx);
  const at = ctx.clock.now();
  const replies: Reply[] = [];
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
    const confirmWith = (studentId: string): void => {
      const student = ctx.pack.students.get(studentId);
      ctx.directory.classifyGroup(p.groupId, {
        kind: "private", classId: p.classId, subjectId: studentId, confidence: 1, evidence: { source: "person", detail: `xác nhận bởi ${e.senderId}`, at },
      });
      store.close(p.groupId, "confirmed", at, e.senderId);
      ctx.pack.groupClassified({ groupId: p.groupId, kind: "private", classId: p.classId });
      replies.push({ code, kind: "confirmed", groupName, studentName: student?.name ?? "", classId: p.classId });
    };
    if (["dung", "dung roi", "dong y", "ok"].includes(word)) {
      if (p.proposedStudentId === null) return void replies.push({ code, kind: "noProposal", groupName, classId: p.classId });
      return confirmWith(p.proposedStudentId);
    }
    if (["sai", "khong", "khong phai"].includes(word)) {
      store.reject(p.id);
      return void replies.push({ code, kind: "rejected", groupName, classId: p.classId });
    }
    const named = /^(la)\s+(\S.*)$/u.exec(word);
    if (named) {
      const name = rest.slice(rest.search(/\s/u)).trim();
      const m2 = matchStudent(name, ctx.pack.students.list(p.classId).map((r) => ({ id: r.id, name: r.name })), thresholds(s));
      if (m2.id !== undefined && (m2.score >= s.apply || (m2.score >= s.confirm && m2.alternatives.length === 0))) return confirmWith(m2.id);
      return void replies.push({ code, kind: "notFound", groupName, classId: p.classId, name });
    }
    replies.push({ code, kind: "unclear" });
  });
  const flags = replies.map((r) => ({
    code: r.code, groupName: r.groupName ?? "", studentName: r.studentName ?? "", classId: r.classId ?? "", name: r.name ?? "",
    confirmed: r.kind === "confirmed", rejected: r.kind === "rejected", notFound: r.kind === "notFound", closed: r.kind === "closed",
    unknown: r.kind === "unknown", noProposal: r.kind === "noProposal", unclear: r.kind === "unclear",
  }));
  return ctx.templates.render("registry-answer", { items: flags });
}

// --- groups waiting -----------------------------------------------------------------------------------------------

/** What "nhóm chưa khớp" shows: the items with their codes, and groups no rule recognized. */
export function listUnmatched(ctx: Ctx): string {
  const store = storeOf(ctx);
  const items = store.openItems().map((p) => lineOf(ctx, p));
  const unknown = (ctx.db.prepare("SELECT name FROM dir_groups WHERE active = 1 AND kind = 'unknown' ORDER BY name LIMIT 11").all() as { name: string }[]).map((r) => r.name);
  const status = store.getState("roster_status");
  return ctx.templates.render("registry-unmatched", {
    count: items.length, items, unknownCount: unknown.length > 10 ? 10 : unknown.length, unknownMore: unknown.length > 10, unknown: unknown.slice(0, 10),
    ...(status ? { rosterStatus: status } : {}),
  });
}

// --- rosters ------------------------------------------------------------------------------------------------------

export type RosterRun =
  | { status: "not-configured"; messageVi: string }
  | { status: "empty"; messageVi: string }
  | { status: "first"; messageVi: string }
  | { status: "same"; messageVi: string }
  | { status: "needs-approval"; messageVi: string; rows: RosterEntry[]; summaryVi: string }
  | { status: "held"; messageVi: string };

function describeDiff(ctx: Ctx, classId: string, diff: RosterDiff, existing: Map<string, string>): string {
  return ctx.templates.render("registry-roster", {
    classId,
    added: diff.added.map((r) => `${r.name} (dòng ${r.row})`),
    renamed: diff.renamed.map((r) => `${r.from} → ${r.to}${r.sure ? "" : " (chưa chắc cùng một bạn)"}`),
    removed: diff.removed.map((r) => existing.get(r.id) ?? r.name),
    duplicates: diff.duplicates,
  });
}

/**
 * Reads one class's sheet. The first import (the class has no students) is applied; later ones are compared with what
 * the bot has and, if they differ, come back as `needs-approval` with the diff written out for the approver.
 */
export async function importRoster(ctx: Ctx, classId: string): Promise<RosterRun> {
  const store = storeOf(ctx);
  let rows: RosterEntry[];
  try {
    rows = await ctx.pack.roster.read(classId);
  } catch (err) {
    if (err instanceof RosterNotConfigured) {
      store.setState("roster_status", `chưa cấu hình: ${err.messageVi}`);
      ctx.pack.alert({ level: "info", key: "registry-roster-not-configured", titleVi: "Chưa nhập được danh sách lớp", detailVi: err.messageVi });
      return { status: "not-configured", messageVi: `Chưa cấu hình: ${err.messageVi}` };
    }
    throw err;
  }
  if (rows.length === 0) return { status: "empty", messageVi: `Không thấy học sinh nào trong tab DANH SÁCH của lớp ${classId}. Mình giữ nguyên danh sách cũ.` };
  const existing = ctx.pack.students.list(classId);
  const th = thresholds(settingsOf(ctx));
  const diff = diffRoster(existing, rows, th);
  for (const name of diff.duplicates) {
    ctx.pack.alert({ level: "warn", key: `registry-duplicate:${classId}:${foldVi(name)}`, titleVi: `Tên trùng trong lớp ${classId}`, detailVi: `Bảng tính lớp ${classId} có hơn một bạn tên "${name}". Hãy kiểm tra để không nhầm bạn.` });
  }
  store.setState("roster_status", `đã đọc lớp ${classId}`);
  if (existing.length === 0) {
    ctx.pack.students.addMany(classId, rows);
    ctx.log.info({ classId, count: rows.length }, "first roster import applied");
    return { status: "first", messageVi: ctx.templates.render("registry-roster-first", { classId, count: rows.length, duplicates: diff.duplicates }) };
  }
  if (!rosterChanged(diff)) {
    if (diff.moved.length > 0) ctx.pack.students.apply(classId, { ...diff, added: [], renamed: [], removed: [] });
    return { status: "same", messageVi: `Danh sách lớp ${classId} không có gì thay đổi.` };
  }
  const summaryVi = describeDiff(ctx, classId, diff, new Map(existing.map((e) => [e.id, e.name])));
  return { status: "needs-approval", messageVi: summaryVi, rows, summaryVi };
}

/** Applies a sheet snapshot that was approved: compared again with what the bot has now, so a stale approval changes only what still differs. */
export function applyRosterRows(ctx: Ctx, classId: string, rows: RosterEntry[]): { added: number; renamed: number; removed: number } {
  const diff = diffRoster(ctx.pack.students.list(classId), rows, thresholds(settingsOf(ctx)));
  return ctx.pack.students.apply(classId, diff);
}

/** The control room that approvals go to, or undefined (the caller holds the work and warns). */
export function controlRoom(ctx: Ctx, what: string): string | undefined {
  const id = ctx.pack.pinned().controlGroupId;
  if (id === undefined) warnNoControlRoom(ctx, what);
  return id;
}
