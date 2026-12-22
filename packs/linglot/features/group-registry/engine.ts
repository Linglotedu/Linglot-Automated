import { createHash } from "node:crypto";
import { foldVi, normalizeVi, type Bi, type FeatureCtx, type GroupRecord, type IncomingEvent, type Mode, vnParts } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { vnDay } from "../../src/domain/calendar.js";
import { inferMemberRole } from "../../src/member-roles.js";
import { matchStudent, type MatchThresholds } from "../../src/matching.js";
import { recognizeGroup } from "../../src/recognition.js";
import type { LinglotServices } from "../../src/services.js";
import type { RosterEntry } from "../../src/roster/danh-sach.js";
import { RosterNotConfigured } from "../../src/roster/sheet-source.js";
import { diffRoster, rosterChanged, type RosterDiff } from "../../src/students.js";
import type { RegistrySettings } from "./settings.js";
import { classifyAll, dropAnchor, keepMembers, readMembers, rereadClass, settleTwins } from "./classify.js";
import { placePerson } from "./groups.js";
import { readUnplaced } from "./read-names.js";
import { studentsOnly } from "./read-people.js";
import { codeOf, RegistryStore, type Pending } from "./store.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "group-registry";
/** The rules the groups were last read with: after an update that changes them, every group is read again at the first look. */
const RULES = "names-settle-2";
const NO_CONTROL_ROOM_KEY = "registry-no-control-room";
/** A sync that would deactivate more than this share of the active groups (and at least MIN_MASS) waits for the next sync to agree. */
const MASS_SHARE = 0.3;
const MIN_MASS = 3;

export const storeOf = (ctx: Ctx): RegistryStore => new RegistryStore(ctx.db);
export const settingsOf = (ctx: Ctx): RegistrySettings => ctx.settings.get<RegistrySettings>();
export const thresholdsOf = (ctx: Ctx): MatchThresholds => {
  const { apply, confirm } = settingsOf(ctx);
  return { apply, confirm };
};
export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);

/** The group an item is about; an item about a person keeps it in its detail. */
const groupOf = (p: Pending): string => p.detail.groupId ?? p.groupId;

/** Open items of groups the bot is still in. */
function activeItems(ctx: Ctx): Pending[] {
  return storeOf(ctx).openItems().filter((p) => ctx.directory.group(groupOf(p))?.active === true);
}

/** Warns that no control group is chosen (one alert per key), and logs it. */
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

// --- members of private groups -----------------------------------------------------------------------------------

/** Guesses who is the student and who a parent in a private group. Messages count only where the archive kept their text. */
export async function refreshMembers(ctx: Ctx, group: GroupRecord, studentName: string): Promise<number> {
  const members = await readMembers(ctx, group.zaloId);
  let set = 0;
  for (const m of members) {
    // A name like "Gv - …" gains nothing here: staff roles come from the management only.
    if (ctx.directory.rolesOf(m.id).length > 0 || (group.classId !== undefined && ctx.pack.people.isStaffOf(m.id, group.classId))) continue;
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
const MEMBER_REFRESHES_PER_LOOK = 2;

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

/** Runs `fn` unless a run of the same name is going on (a job, an observer and a command never overlap); then `busy`. */
export async function exclusive<T, B>(ctx: Ctx, name: string, busy: B, fn: () => Promise<T>): Promise<T | B> {
  if (ctx.pack.busy.has(name)) return busy;
  ctx.pack.busy.add(name);
  try {
    return await fn();
  } finally {
    ctx.pack.busy.delete(name);
  }
}

/** A sync nobody is waiting for: skipped while another runs, a failure is only logged. Undefined when it did not run through. */
export function syncQuietly(ctx: Ctx, failed: string): Promise<SyncReport | undefined> {
  return exclusive(ctx, "sync", undefined, async () => {
    try {
      return await syncGroups(ctx);
    } catch (err) {
      ctx.log.warn({ err: msgOf(err) }, failed);
      return undefined;
    }
  });
}

type SyncReport =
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
    if (g.memberIds !== undefined) keepMembers(ctx, g.id, g.memberIds.map((id) => ({ id })));
  }
  const listedNow = new Set(groups.map((g) => g.id));
  classifyAll(ctx, (g) => listedNow.has(g.zaloId));
  await readUnplaced(ctx);
  for (const id of listedNow) {
    const kind = ctx.directory.group(id)?.kind ?? "unknown";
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
  learner: boolean; twin: string; staff: boolean; was: string; proposed: boolean; unmatched: boolean; leaver: boolean; moved: boolean; person: boolean; who: string; guess: Bi;
};

function lineOf(ctx: Ctx, p: Pending): Line {
  const student = p.proposedStudentId ? ctx.pack.students.get(p.proposedStudentId) : null;
  const group = ctx.directory.group(groupOf(p));
  const name = student?.name ?? p.detail.studentName ?? "";
  return {
    code: codeOf(p.id), groupName: group?.name ?? p.candidateName, classId: p.classId, studentName: name, newClassId: p.detail.newClassId ?? "",
    proposed: p.kind === "student" && student !== null, unmatched: p.kind === "student" && student === null,
    twin: p.detail.twin ?? "", staff: p.detail.staff !== undefined, was: p.detail.wasText ?? "",
    leaver: p.kind === "leaver", moved: p.kind === "moved", learner: p.detail.learner !== undefined, person: p.kind === "person", who: p.kind === "person" ? p.candidateName : "", guess: p.kind === "claim" && isGuess(p) ? guessOf(ctx, p) : { vi: "", en: "" },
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
  const all = activeItems(ctx);
  // Who belongs to the centre is read from its staff group: until that one is settled, it alone is asked about, not every group it would vouch for.
  const staffFirst = all.some((p) => p.detail.staff !== undefined);
  // A group he has a guess for is asked about by `askGuesses`.
  const waiting = all.filter((p) => !isGuess(p)).filter((p) => !staffFirst || p.detail.stranger === undefined || p.detail.staff !== undefined);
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
  const lines = items.map((p) => lineOf(ctx, p));
  const text = ctx.templates.both("registry-confirm", { count: lines.length, items: lines, more: Math.max(0, waiting.length - items.length) });
  ctx.send({ threadId: control, threadKind: "group", text: text.vi, textEn: text.en }, { idempotencyKey: `registry-confirm:${today}` });
  if (modeOf(ctx) === "shadow") return "sent";
  store.markAsked(items.map((p) => p.id), today);
  store.setState("batch", JSON.stringify({ day: today, ids, done: true }));
  return "sent";
}

/** He has a fair idea what the group is and needs a yes: nobody he knows is in it, or the name leaves some doubt. Two groups that claim the same are another question. */
const isGuess = (p: Pending): boolean =>
  (p.kind === "claim" && p.detail.twin === undefined && p.detail.staff === undefined) || (p.kind === "student" && p.proposedStudentId !== null);

const guessKind = (p: Pending): string => p.detail.as ?? "private";
const guessKey = (ctx: Ctx, p: Pending): string => [p.groupId, ctx.directory.group(p.groupId)?.name ?? "", guessKind(p), p.classId, p.proposedStudentId ?? ""].join("|");

/** "“GV Dạy B1.9” (nhóm giáo viên)", in the question about it. */
function guessOf(ctx: Ctx, p: Pending): Bi {
  const as = guessKind(p);
  const child = p.proposedStudentId === null ? p.candidateName : (ctx.pack.students.get(p.proposedStudentId)?.name ?? p.candidateName);
  const name = ctx.directory.group(p.groupId)?.name ?? p.candidateName;
  // A family's group he knows nobody in: said, so the yes is given knowing it.
  const nobody = p.detail.stranger !== undefined;
  const vi = as === "main" ? "nhóm chính" : as === "teachers" ? "nhóm giáo viên" : as === "one_to_one" ? `nhóm 1-1 của ${child}` : `nhóm riêng của ${child}`;
  const en = as === "main" ? "main group" : as === "teachers" ? "teacher group" : as === "one_to_one" ? `1-1 group of ${child}` : `private group of ${child}`;
  return { vi: `“${name}” (${vi}${nobody ? ", {{me}} chưa thấy thầy cô mình trong đó" : ""})`, en: `“${name}” (${en}${nobody ? ", I see none of our teachers in it" : ""})` };
}

const ASKED = "guesses_asked";

/**
 * What he takes the groups for that he is not sure of: all in one short question to the control group, never repeated by itself, and any natural yes
 * registers the list (`agreeGuesses`). By day only, and not while he has just named the group there (the question of a start).
 */
export function askGuesses(ctx: Ctx): number {
  const control = ctx.pack.pinned().controlGroupId;
  const now = ctx.clock.now();
  const hour = vnParts(now).hh;
  if (control === undefined || modeOf(ctx) === "shadow" || hour < 7 || hour >= 21) return 0;
  const said = (ctx.db.prepare("SELECT message_json AS m FROM outbox WHERE thread_id = ? AND created_at > ? AND state <> 'cancelled'").all(control, new Date(now.getTime() - 86_400_000).toISOString()) as { m: string }[])
    .map((r) => (JSON.parse(r.m) as { text?: string }).text ?? "");
  const fresh = activeItems(ctx).filter((p) => isGuess(p) && p.lastAskedOn === null && !said.some((t) => t.includes(`“${ctx.directory.group(p.groupId)?.name ?? p.candidateName}”`)));
  if (fresh.length === 0) return 0;
  // Those still without an answer are named again with the new ones: a yes is for what the latest message shows.
  const open = [...askedGuesses(ctx).filter((p) => !fresh.some((x) => x.id === p.id)), ...fresh];
  storeOf(ctx).markAsked(open.map((p) => p.id), vnDay(now));
  storeOf(ctx).setState(ASKED, JSON.stringify(open.map((p) => guessKey(ctx, p))));
  const classes = [...new Set(open.map((p) => p.classId))].sort();
  const list = (lang: "vi" | "en"): string => classes.map((c) => `${c === "" ? (lang === "vi" ? "bạn học 1-1" : "1-1 learners") : `${lang === "vi" ? "lớp " : ""}${c}`}: ${open.filter((p) => p.classId === c).map((p) => guessOf(ctx, p)[lang]).join(", ")}`).join("; ");
  ctx.send(
    { threadId: control, threadKind: "group", text: `{{You}} ơi, {{me}} thấy mấy nhóm này chắc là của ${list("vi")}. Đúng không ạ?`, textEn: `I think these groups belong to ${list("en")}. Is that right?` },
    { idempotencyKey: `registry-guess:${createHash("sha256").update(open.map((p) => p.id).join("-")).digest("hex").slice(0, 16)}` },
  );
  return open.length;
}

/** The guesses he asked about that still stand exactly as he said them: a group renamed or read otherwise since is none of them. */
function askedGuesses(ctx: Ctx): Pending[] {
  const shown = new Set(JSON.parse(storeOf(ctx).getState(ASKED) ?? "[]") as string[]);
  return activeItems(ctx).filter((p) => isGuess(p) && shown.has(guessKey(ctx, p)));
}

/** A yes to the list: every guess he asked about is registered, but the ones named in `except`. One of those he cannot find in the list: nothing is. */
export function agreeGuesses(ctx: Ctx, except: string[], by: string): { names: string[]; unknown?: string } {
  const asked = askedGuesses(ctx).map((p) => ({ p, name: ctx.directory.group(p.groupId)?.name ?? p.candidateName }));
  const left = new Set<number>();
  for (const said of except) {
    const words = foldVi(said).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");
    const exact = asked.filter((x) => foldVi(x.name) === foldVi(said));
    const hits = exact.length > 0 ? exact : asked.filter((x) => words.length > 0 && words.every((w) => foldVi(x.name).split(/[^\p{L}\p{N}]+/u).includes(w)));
    if (hits.length === 0) return { names: [], unknown: said };
    for (const x of hits) left.add(x.p.id);
  }
  const done = asked.filter((x) => !left.has(x.p.id));
  for (const x of done) confirmClaim(ctx, x.p, by);
  return { names: done.map((x) => x.name) };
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

/** Applies one answer about a group (`rest`: the words after its code) and says what came of it. */
function answerGroup(ctx: Ctx, p: Pending, rest: string, by: string): Pick<Reply, "kind" | "studentName" | "name"> {
  const store = storeOf(ctx);
  const s = settingsOf(ctx);
  const at = ctx.clock.now();
  const word = foldVi(rest);
  const group = ctx.directory.group(p.groupId);
  const studentName = p.detail.studentName ?? "";
  const byPerson = (detail: string) => ({ confidence: 1, evidence: { source: "person" as const, detail, at } });
  const close = (): void => store.close(p.groupId, "closed", at, by);
  /** The group is no class's and no child's any more. */
  const dismiss = (detail: string): void => {
    ctx.directory.classifyGroup(p.groupId, { kind: "unknown", ...byPerson(detail) });
    close();
  };
  const confirmStudent = (studentId: string): Pick<Reply, "kind" | "studentName"> => {
    const name = ctx.pack.students.get(studentId)?.name ?? "";
    settleAs(ctx, p.groupId, { kind: "private", classId: p.classId, subjectId: studentId }, `xác nhận bởi ${by}`, by);
    settleTwins(ctx, p.groupId, by);
    return { kind: "confirmed", studentName: name };
  };

  if (p.kind === "claim" || p.kind === "main" || p.kind === "teachers") {
    if (YES.includes(word)) {
      confirmClaim(ctx, p, by);
      return { kind: "classGroup" };
    }
    if (!NO.includes(word)) return { kind: "unclear" };
    dismiss(`không phải nhóm của lớp, theo ${by}`);
    return { kind: "notClassGroup" };
  }
  if (NOT_PRIVATE.includes(word)) {
    dismiss(`không phải nhóm riêng, theo ${by}`);
    return { kind: "notPrivate" };
  }
  if (p.kind === "leaver") {
    if (KEEP.includes(word)) {
      close();
      if (group?.confirmed) ctx.directory.confirmGroup(p.groupId, by);
      return { kind: "kept", studentName };
    }
    if (!CLOSE.includes(word)) return { kind: "unclear" };
    dismiss(`đóng vì ${p.detail.studentName ?? "học sinh"} rời lớp, theo ${by}`);
    return { kind: "closedGroup", studentName };
  }
  if (p.kind === "moved") {
    if (NO.includes(word)) {
      store.setState(`moved-ignored:${p.groupId}`, group?.name ?? p.candidateName);
      if (group && !group.confirmed) ctx.directory.confirmGroup(p.groupId, by);
      close();
      return { kind: "keptClass", studentName };
    }
    if (!YES.includes(word)) return { kind: "unclear" };
    const newClass = p.detail.newClassId ?? "";
    const rec = recognizeGroup(group?.name ?? "", s.names);
    dropAnchor(ctx, p.groupId);
    if (rec.kind !== "private") {
      // What the new name says, now a person's word.
      ctx.directory.classifyGroup(p.groupId, { kind: rec.kind, ...(rec.classId !== undefined && rec.kind !== "unknown" ? { classId: rec.classId } : {}), ...byPerson(`đổi tên nhóm, theo ${by}`) });
      store.close(p.groupId, "confirmed", at, by);
      ctx.pack.groupClassified({ groupId: p.groupId, kind: rec.kind, ...(rec.classId !== undefined ? { classId: rec.classId } : {}) });
      return { kind: rec.kind === "unknown" ? "notClassGroup" : "movedClass", name: rec.classId ?? "" };
    }
    const hit = rec.studentName ? matchStudent(rec.studentName, ctx.pack.students.list(newClass), thresholdsOf(ctx)) : undefined;
    const found = hit?.id !== undefined && hit.score >= s.confirm ? hit.id : undefined;
    // No such student in the new class (yet): the subject stays and a normal question is opened for the new class.
    const subject = found ?? (newClass !== p.classId ? (p.proposedStudentId ?? undefined) : undefined);
    ctx.directory.classifyGroup(p.groupId, { kind: "private", classId: newClass, ...(subject ? { subjectId: subject } : {}), ...byPerson(`chuyển lớp ${p.classId} → ${newClass}, theo ${by}`) });
    store.close(p.groupId, "confirmed", at, by);
    if (found === undefined) store.propose({ groupId: p.groupId, classId: newClass, candidateName: rec.studentName ?? group?.name ?? p.candidateName, studentId: null, score: 0 }, at);
    ctx.pack.groupClassified({ groupId: p.groupId, kind: "private", classId: newClass });
    return { kind: "movedClass", studentName, name: newClass };
  }

  if (YES.includes(word)) return p.proposedStudentId === null ? { kind: "noProposal" } : confirmStudent(p.proposedStudentId);
  if (NO.includes(word)) {
    dropAnchor(ctx, p.groupId);
    if (group && !group.confirmed) {
      ctx.directory.classifyGroup(p.groupId, { kind: "private", classId: p.classId, confidence: 0.3, evidence: { source: "rule", detail: `người xác nhận ${codeOf(p.id)} nói sai, đang chờ chọn lại`, at } });
    }
    store.reject(p.id);
    return { kind: "rejected" };
  }
  if (!/^(?:la|is)(?:\s*:\s*|\s+)\S.*$/u.test(word)) return { kind: "unclear" };
  const name = rest.replace(/^[^\s:]+\s*:?\s*/u, "").trim();
  const match = matchStudent(name, ctx.pack.students.list(p.classId), thresholdsOf(ctx));
  if (match.id !== undefined && (match.score >= s.apply || (match.score >= s.confirm && match.alternatives.length === 0))) return confirmStudent(match.id);
  return { kind: "notFound", name };
}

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
  const replies: Reply[] = [];
  /** Answers already worded (about a person). */
  const free: Bi[] = [];

  marks.forEach((m, i) => {
    const code = `#G${m[1] as string}`;
    const end = marks[i + 1]?.index ?? text.length;
    const rest = text.slice((m.index ?? 0) + m[0].length, end).trim().replace(/^[:,.\-–—\s]+|[.!\s]+$/gu, "");
    const p = store.get(Number(m[1]));
    if (!p) return void replies.push({ code, kind: "unknown" });
    if (p.state !== "open") return void replies.push({ code, kind: "closed" });
    const info = { code, groupName: ctx.directory.group(p.groupId)?.name ?? p.candidateName, classId: p.classId };
    if (p.kind === "person") {
      const said = placePerson(ctx, p, foldVi(rest), e.senderId);
      if (said === undefined) return void replies.push({ ...info, kind: "unclear" });
      store.close(p.groupId, "confirmed", ctx.clock.now(), e.senderId);
      return void free.push(said);
    }
    replies.push({ ...info, ...answerGroup(ctx, p, rest, e.senderId) });
  });
  const items = replies.map((r) => ({
    code: r.code, groupName: r.groupName ?? "", studentName: r.studentName ?? "", classId: r.classId ?? "", noClass: (r.classId ?? "") === "", name: r.name ?? "",
    ...Object.fromEntries(REPLY_KINDS.map((k) => [k, r.kind === k])),
  }));
  const rest = items.length > 0 ? ctx.templates.both("registry-answer", { items }) : { vi: "", en: "" };
  const join = (lang: "vi" | "en"): string => [...free.map((b) => b[lang]), rest[lang].trim()].filter((x) => x !== "").join("\n");
  return { vi: join("vi"), en: join("en") };
}

/** A person's word on what a group is: recorded, its open question answered, and everyone told. */
export function settleAs(ctx: Ctx, groupId: string, what: { kind: GroupRecord["kind"]; classId?: string; subjectId?: string }, detail: string, by: string): void {
  const at = ctx.clock.now();
  ctx.directory.classifyGroup(groupId, { ...what, confidence: 1, evidence: { source: "person", detail, at } });
  storeOf(ctx).close(groupId, "confirmed", at, by);
  ctx.pack.groupClassified({ groupId, kind: what.kind, ...(what.classId ? { classId: what.classId } : {}) });
}

/** A person says the group is what its name says: it is settled as that, and another group with the same claim is none. */
export function confirmClaim(ctx: Ctx, p: Pending, by: string): void {
  const kind = (p.detail.as ?? (p.kind === "student" ? "private" : p.kind)) as GroupRecord["kind"];
  settleAs(ctx, p.groupId, { kind, ...(p.classId !== "" ? { classId: p.classId } : {}), ...(p.proposedStudentId !== null ? { subjectId: p.proposedStudentId } : {}) }, `xác nhận bởi ${by}`, by);
  settleTwins(ctx, p.groupId, by);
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

type RosterRun =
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
  let left: string[];
  try {
    ({ rows, left } = await studentsOnly(ctx, classId, await ctx.pack.roster.read(classId)));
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
  // A cell taken for a student before: it never was one, so nobody is asked and nobody left.
  const never = ctx.pack.students.list(classId).filter((s) => left.some((cell) => normalizeVi(cell) === normalizeVi(s.name)) && !rows.some((r) => normalizeVi(r.name) === normalizeVi(s.name)));
  if (never.length > 0) {
    ctx.pack.students.forget(never.map((s) => s.id));
    rereadClass(ctx, classId);
  }
  const skipped: Bi = left.length === 0 ? { vi: "", en: "" } : { vi: `\nMấy ô này {{me}} không tính là học viên: ${left.join(", ")}.`, en: `\nI do not count these cells as students: ${left.join(", ")}.` };
  const also = (b: Bi): Bi => ({ vi: `${b.vi.trimEnd()}${skipped.vi}`, en: `${b.en.trimEnd()}${skipped.en}` });
  const existing = ctx.pack.students.list(classId);
  const diff = diffRoster(existing, rows, thresholdsOf(ctx));
  for (const name of diff.duplicates) {
    ctx.pack.alert({ level: "warn", key: `registry-duplicate:${classId}:${foldVi(name)}`, titleVi: `Tên trùng trong lớp ${classId}`, detailVi: `Bảng tính lớp ${classId} có hơn một bạn tên "${name}". Hãy kiểm tra để không nhầm bạn.`, titleEn: `Duplicate name in class ${classId}`, detailEn: `The sheet of class ${classId} has more than one student called "${name}". Please check so they are not mixed up.` });
  }
  setRosterStatus(ctx, { vi: `đã đọc lớp ${classId}`, en: `class ${classId} read` });
  if (existing.length === 0) {
    ctx.pack.students.addMany(classId, rows);
    rereadClass(ctx, classId);
    await readUnplaced(ctx);
    ctx.log.info({ classId, count: rows.length }, "first roster import applied");
    return { status: "first", message: also(ctx.templates.both("registry-roster-first", { classId, count: rows.length, duplicates: diff.duplicates })) };
  }
  if (!rosterChanged(diff)) {
    if (diff.moved.length > 0) ctx.pack.students.apply(classId, { ...diff, added: [], renamed: [], removed: [] });
    return { status: "same", message: also({ vi: `Danh sách lớp ${classId} không có gì thay đổi.`, en: `The list of class ${classId} has not changed.` }) };
  }
  const summary = describeDiff(ctx, classId, diff, new Map(existing.map((e) => [e.id, e.name])));
  return { status: "needs-approval", message: summary, rows, summary };
}

/**
 * Applies a sheet snapshot that was approved: compared again with what the bot has now, so a stale approval changes only what
 * still differs. A leaver whose private group a person confirmed gets a question of its own ("giữ hay đóng?").
 */
export function applyRosterRows(ctx: Ctx, classId: string, rows: RosterEntry[]): { added: number; renamed: number; removed: number } {
  const diff = diffRoster(ctx.pack.students.list(classId), rows, thresholdsOf(ctx));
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
