import { biMessage, biText, compactVi, foldVi, normalizeVi, vnParts, type ActionCtx, type ActionResult, type AlertEvent, type Bi, type FeatureCtx, type Mode, type Requester } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import { LEVELS, levelOf, type ClassLevel } from "../../src/domain/classes.js";
import type { Unreachable, WorkingHours } from "../../src/domain/people.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import type { LinglotServices } from "../../src/services.js";
import type { StaffSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "staff";

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const settingsOf = (ctx: Ctx): StaffSettings => ctx.settings.get<StaffSettings>();
export const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);

export const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

/** Roles this feature gives and takes back by command. GV and TA of a class are `class.setGv` / `class.setTa`. */
export type StaffRole = "chuyen_mon" | "staff";
export const STAFF_ROLES: readonly StaffRole[] = ["chuyen_mon", "staff"];

// --- scopes: one class, one level, or every class -----------------------------------------------------------------------

export type Scope = { kind: "class"; classId: string } | { kind: "level"; level: ClassLevel } | { kind: "all" };

/** "b2" → level B2, "b2.2" → class B2.2, "ielts" → level IELTS, nothing → every class; anything else is "bad". */
export function readScope(raw: string | undefined): Scope | "bad" {
  const s = (raw ?? "").toUpperCase().replace(/\s+/g, "");
  if (s === "") return { kind: "all" };
  if (CLASS_ID_PATTERN.test(s) && levelOf(s) !== undefined) return { kind: "class", classId: s };
  const level = LEVELS.find((l) => l === s);
  return level !== undefined ? { kind: "level", level } : "bad";
}

/** The scope of a role grant (`dir_roles.class_id`): "" every class, a level ("B2") or a class ("B2.2"). */
export function scopeOfGrant(classId: string): Scope {
  if (classId === "") return { kind: "all" };
  const level = LEVELS.find((l) => l === classId);
  return level !== undefined ? { kind: "level", level } : { kind: "class", classId };
}

export const grantScope = (s: Scope): string => (s.kind === "class" ? s.classId : s.kind === "level" ? s.level : "");

/** The scope as the action arguments carry it. */
export const scopeArgs = (s: Scope): { classId?: string; level?: ClassLevel } =>
  s.kind === "class" ? { classId: s.classId } : s.kind === "level" ? { level: s.level } : {};

export const scopeFromArgs = (a: { classId?: string | undefined; level?: ClassLevel | undefined }): Scope =>
  a.classId !== undefined ? { kind: "class", classId: a.classId } : a.level !== undefined ? { kind: "level", level: a.level } : { kind: "all" };

export function scopeText(s: Scope): Bi {
  switch (s.kind) {
    case "class":
      return { vi: `lớp ${s.classId}`, en: `class ${s.classId}` };
    case "level":
      return { vi: `trình độ ${s.level}`, en: `level ${s.level}` };
    case "all":
      return { vi: "mọi lớp", en: "every class" };
  }
}

/** "chuyên môn trình độ B2" / "head of level B2"; "nhân viên" / "staff" (of a class when scoped). */
export function roleText(role: string, s: Scope): Bi {
  const where = scopeText(s);
  switch (role) {
    case "chuyen_mon":
      return { vi: `chuyên môn ${where.vi}`, en: `head of ${where.en}` };
    case "staff":
      return s.kind === "all" ? { vi: "nhân viên", en: "staff" } : { vi: `nhân viên ${where.vi}`, en: `staff of ${where.en}` };
    case "gv":
      return { vi: `GV ${grantScope(s)}`.trim(), en: `teacher ${grantScope(s)}`.trim() };
    case "ta":
      return { vi: `TA ${grantScope(s)}`.trim(), en: `TA ${grantScope(s)}`.trim() };
    case "bql":
      return { vi: "BQL", en: "management" };
    case "admin":
      return { vi: "quản trị", en: "admin" };
    default:
      return { vi: role, en: role };
  }
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// --- words in both languages ----------------------------------------------------------------------------------------------

/** The exact command to type for each kind of request. */
export const EXAMPLES = {
  assign: { vi: "chuyên môn B2 là cô Hạnh", en: "head of B2 is Ms Hanh" },
  unassign: { vi: "bỏ chuyên môn B2 cô Hạnh", en: "remove head of B2 Ms Hanh" },
  addStaff: { vi: "thêm nhân viên cô Lan", en: "add staff Ms Lan" },
  removeStaff: { vi: "bỏ nhân viên cô Lan", en: "remove staff Ms Lan" },
  hours: { vi: "giờ làm cô Lan 8h-21h", en: "working hours of Ms Lan 8:00-21:00" },
  list: { vi: "danh sách nhân viên lớp B2.2", en: "staff list class B2.2" },
} as const satisfies Record<string, Bi>;

export type Op = "assign" | "unassign" | "hours";
export const OPS: readonly Op[] = ["assign", "unassign", "hours"];

const exampleOf = (op: Op, role: StaffRole | undefined): Bi =>
  op === "hours" ? EXAMPLES.hours : op === "assign" ? (role === "staff" ? EXAMPLES.addStaff : EXAMPLES.assign) : role === "staff" ? EXAMPLES.removeStaff : EXAMPLES.unassign;

/** "… Bạn gõ đúng theo mẫu này nhé: …" */
export function typeThis(example: Bi, why: Bi): Bi {
  return { vi: `${why.vi} Bạn gõ đúng theo mẫu này nhé: “${example.vi}”.`, en: `${why.en} Please type it like this: “${example.en}”.` };
}

export const REFUSAL: Bi = {
  vi: "Việc giao chuyên môn, vai trò nhân viên hay giờ làm chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.",
  en: "Only the management can assign a head of level, the staff role or working hours. Please ask someone in the management team.",
};

// --- times -----------------------------------------------------------------------------------------------------------------

/** "8h", "21h30", "8:00", "9am", "6pm", "7h tối" (folded) → "HH:mm"; undefined when it is not a time of day. */
export function readTime(folded: string): string | undefined {
  const m = /^(\d{1,2})(?:\s*(?:h|g|:)\s*(\d{2})?)?\s*(am|pm|sang|chieu|toi)?$/.exec(folded.trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  if (h > 23 || min > 59) return undefined;
  if ((m[3] === "pm" || m[3] === "chieu" || m[3] === "toi") && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// --- finding a person by name --------------------------------------------------------------------------------------------

const HONORIFIC = /^(?:cô|co|thầy|thay|anh|chị|chi|bạn|ban|ms\.?|mr\.?|mrs\.?|miss|teacher)\s+/iu;
const bare = (name: string): string => normalizeVi(name).replace(HONORIFIC, "").trim();

/**
 * Display names of the people in the staff groups, the control group and, for a class, its main group, by Zalo id. A
 * group whose members cannot be read is left out (and logged).
 */
export async function memberNames(ctx: Ctx, classId?: string): Promise<Map<string, string>> {
  const control = ctx.pack.pinned().controlGroupId;
  const groups = [
    ...ctx.directory.activeGroups().filter((g) => g.kind === "staff" || g.zaloId === control),
    ...(classId !== undefined ? ctx.directory.groupsOfClass(classId).filter((g) => g.active && (g.kind === "main" || g.kind === "one_to_one")) : []),
  ];
  const names = new Map<string, string>();
  for (const g of groups) {
    try {
      for (const m of await ctx.pack.channel.groupMembers(g.zaloId)) if (!m.isSelf && m.displayName.trim() !== "" && !names.has(m.id)) names.set(m.id, m.displayName.trim());
    } catch (err) {
      ctx.log.warn({ err: err instanceof Error ? err.message : String(err), groupId: g.zaloId }, "members not readable");
    }
  }
  return names;
}

type Found = { ok: true; id: string; name: string } | { ok: false; reply: Bi };

/**
 * A person by name among `names`. Honorifics ("cô", "thầy", "Ms") are left out on both sides. A sure match is taken; so is
 * the only person whose name reads the same without diacritics ("Son" for "Thầy Sơn"), since the preview shows the full
 * name to the approver. Otherwise the reply lists the candidates, or says the name was not found, and asks for the exact
 * name.
 */
export function findPerson(names: Map<string, string>, typed: string, where: Bi): Found {
  const wanted = bare(typed);
  const roster = [...names].map(([id, n]) => ({ id, name: bare(n) || n }));
  const match = matchStudent(wanted, roster, DEFAULT_THRESHOLDS);
  if (match.id !== undefined && match.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, id: match.id, name: names.get(match.id) ?? typed };
  const same = roster.filter((r) => compactVi(r.name) === compactVi(wanted));
  const only = same[0];
  if (same.length === 1 && only) return { ok: true, id: only.id, name: names.get(only.id) ?? typed };
  const candidates = [...new Set([...same.map((r) => r.id), ...(match.id !== undefined ? [match.id] : []), ...match.alternatives.map((a) => a.id)])].map((id) => names.get(id) ?? id);
  if (candidates.length > 0) {
    const list = candidates.map((n) => `“${n}”`).join(", ");
    return {
      ok: false,
      reply: {
        vi: `{{Me}} chưa chắc “${typed}” là ai. Có thể là: ${list}. Bạn gõ lại lệnh với đúng tên trong nhóm nhé.`,
        en: `I am not sure who “${typed}” is. It may be: ${list}. Please type the command again with the exact name shown in the group.`,
      },
    };
  }
  return {
    ok: false,
    reply: {
      vi: `{{Me}} không tìm thấy “${typed}” trong ${where.vi}. Người đó cần ở trong một nhóm đó; bạn gõ lại với đúng tên trong nhóm nhé.`,
      en: `I could not find “${typed}” in ${where.en}. The person must be in one of those groups; please type the command again with the exact name shown in the group.`,
    },
  };
}

const groupsText = (classId?: string): Bi =>
  classId !== undefined
    ? { vi: `nhóm giáo viên, nhóm điều hành hay nhóm chính của lớp ${classId}`, en: `the staff group, the control group or the main group of class ${classId}` }
    : { vi: "nhóm giáo viên hay nhóm điều hành", en: "the staff group or the control group" };

/** True when the person holds the role with exactly this scope (a grant for every class does not count for a level). */
export function holdsExactly(ctx: Ctx, zaloId: string, role: string, scope: Scope): boolean {
  return ctx.db.prepare("SELECT 1 FROM dir_roles WHERE person_zalo_id = ? AND role = ? AND class_id = ?").get(zaloId, role, grantScope(scope)) !== undefined;
}

function holdersOf(ctx: Ctx, role: string, scope: Scope): string[] {
  return (ctx.db.prepare("SELECT person_zalo_id FROM dir_roles WHERE role = ? AND class_id = ? ORDER BY granted_at, person_zalo_id").all(role, grantScope(scope)) as { person_zalo_id: string }[]).map(
    (r) => r.person_zalo_id,
  );
}

// --- reading a request into an action -----------------------------------------------------------------------------------

/** What `staff.command` received from the intent: the words, not yet checked. */
export type CommandArgs = { op: Op; role?: StaffRole | undefined; scope?: string | undefined; name?: string | undefined; from?: string | undefined; to?: string | undefined };

export type Prepared = { ok: true; action: string; args: Record<string, unknown> } | { ok: false; reply: Bi };

export function mayAsk(ctx: Ctx, r: Requester): Bi | undefined {
  if (r.kind !== "person") return undefined;
  if (ctx.directory.hasRole(r.zaloId, "bql") || ctx.directory.hasRole(r.zaloId, "admin")) return undefined;
  return REFUSAL;
}

/** Checks a request against the data and turns it into the change action and its arguments, or the reason it cannot be. */
export async function prepare(ctx: Ctx, c: CommandArgs): Promise<Prepared> {
  const role: StaffRole = c.role ?? "chuyen_mon";
  if (c.op === "hours") {
    const from = readTime(foldVi(c.from ?? ""));
    const to = readTime(foldVi(c.to ?? ""));
    if (from === undefined || to === undefined) {
      return { ok: false, reply: typeThis(EXAMPLES.hours, { vi: "{{Me}} chưa đọc được giờ bắt đầu và giờ kết thúc.", en: "I could not read the start and end times." }) };
    }
    if (to <= from) {
      return {
        ok: false,
        reply: typeThis(EXAMPLES.hours, {
          vi: `Giờ làm kết thúc trước khi bắt đầu (${from}–${to}); không có gì thay đổi.`,
          en: `The working hours end before they start (${from}–${to}); nothing changed.`,
        }),
      };
    }
    const names = await memberNames(ctx);
    const who = findPerson(names, c.name ?? "", groupsText());
    if (!who.ok) return who;
    const before = ctx.pack.people.hours(who.id);
    return { ok: true, action: "staff.setHours", args: { zaloId: who.id, from, to, name: who.name, before } };
  }

  const scope = role === "staff" ? ({ kind: "all" } as const) : readScope(c.scope);
  if (scope === "bad") {
    const raw = (c.scope ?? "").toUpperCase();
    return {
      ok: false,
      reply: typeThis(exampleOf(c.op, role), {
        vi: `“${raw}” không phải trình độ hay mã lớp (trình độ: ${LEVELS.join(", ")}; mã lớp như B2.2 hay IE9).`,
        en: `“${raw}” is not a level or a class code (levels: ${LEVELS.join(", ")}; class codes like B2.2 or IE9).`,
      }),
    };
  }
  const classId = scope.kind === "class" ? scope.classId : undefined;
  const names = await memberNames(ctx, classId);
  const r = roleText(role, scope);
  let who: Found;
  if ((c.name ?? "").trim() === "") {
    // "bỏ chuyên môn B2" without a name: the one person who holds it.
    const holders = c.op === "unassign" ? holdersOf(ctx, role, scope) : [];
    const only = holders[0];
    if (holders.length === 1 && only) who = { ok: true, id: only, name: names.get(only) ?? only };
    else if (holders.length === 0 && c.op === "unassign") return { ok: false, reply: { vi: `Chưa có ai là ${r.vi}; không có gì thay đổi.`, en: `Nobody is ${r.en}; nothing changed.` } };
    else return { ok: false, reply: typeThis(exampleOf(c.op, role), { vi: "Bạn ghi rõ tên người nhé.", en: "Please name the person." }) };
  } else who = findPerson(names, c.name ?? "", groupsText(classId));
  if (!who.ok) return who;

  const held = holdsExactly(ctx, who.id, role, scope);
  if (c.op === "assign" && held) return { ok: false, reply: { vi: `${who.name} đã là ${r.vi}; không có gì thay đổi.`, en: `${who.name} is already ${r.en}; nothing changed.` } };
  if (c.op === "unassign" && !held) {
    return {
      ok: false,
      reply: {
        vi: `${who.name} không phải ${r.vi}; không có gì thay đổi. Gõ “danh sách nhân viên” để xem ai giữ vai trò nào.`,
        en: `${who.name} is not the ${r.en}; nothing changed. Type “staff list” to see who holds which role.`,
      },
    };
  }
  return { ok: true, action: c.op === "assign" ? "staff.assign" : "staff.unassign", args: { zaloId: who.id, role, ...scopeArgs(scope), name: who.name } };
}

// --- previews and replies -------------------------------------------------------------------------------------------------

export type ChangeAction = "staff.assign" | "staff.unassign" | "staff.setHours";

/** The title and lines of a change, from the action's own arguments (so the approval shows what will run). */
export function describeChange(action: ChangeAction, a: Record<string, unknown>): { title: Bi; lines: Bi[] } {
  const name = String(a.name ?? a.zaloId);
  if (action === "staff.setHours") {
    const before = a.before as WorkingHours | undefined;
    const was: Bi = before ? { vi: ` (trước: ${before.from}–${before.to})`, en: ` (before: ${before.from}–${before.to})` } : { vi: "", en: "" };
    return { title: { vi: `Giờ làm của ${name}: ${String(a.from)}–${String(a.to)}${was.vi}`, en: `Working hours of ${name}: ${String(a.from)}–${String(a.to)}${was.en}` }, lines: [] };
  }
  const scope = scopeFromArgs(a);
  const r = roleText(String(a.role), scope);
  const where = scopeText(scope);
  if (action === "staff.unassign") {
    return {
      title: a.role === "staff" ? { vi: `Bỏ vai trò nhân viên: ${name}`, en: `Remove the staff role: ${name}` } : { vi: `Bỏ ${r.vi}: ${name}`, en: `Remove ${r.en}: ${name}` },
      lines: a.role === "chuyen_mon" ? [{ vi: `Câu hỏi về giảng dạy của ${where.vi} sẽ tới GV rồi tới BQL nếu không còn chuyên môn nào.`, en: `Teaching questions about ${where.en} go to the GV, then to the management when no head is left.` }] : [],
    };
  }
  return {
    title: { vi: `${capital(r.vi)}: ${name}`, en: `${capital(r.en)}: ${name}` },
    lines:
      a.role === "chuyen_mon"
        ? [{ vi: `Câu hỏi về giảng dạy và tiến độ của ${where.vi} tới GV của lớp trước, rồi tới người này.`, en: `Questions about teaching and progress in ${where.en} go to the class's GV first, then to this person.` }]
        : [{ vi: "Người này được tính là nhân viên của Linglot (tin nhắn riêng theo quy định cho nhân viên).", en: "This person counts as Linglot staff (direct messages follow the rules for staff)." }],
  };
}

const trimmed = (b: Bi): Bi => ({ vi: b.vi.trim(), en: b.en.trim() });

/** The preview of a change: for the approval (`ask`), as the trial-mode reply (`trial`), or once done (`applied`). */
export function previewOf(templates: { both(name: string, data: Record<string, unknown>): Bi }, action: ChangeAction, a: Record<string, unknown>, how: "ask" | "trial" | "applied"): Bi {
  const d = describeChange(action, a);
  return trimmed(templates.both("staff-preview", { title: d.title, lines: d.lines, ask: how === "ask", trial: how === "trial", applied: how === "applied" }));
}

/** What a change did, said in the control room and where it was asked. */
export function tellApplied(ctx: Ctx, actx: ActionCtx, action: ChangeAction, a: Record<string, unknown>): ActionResult {
  const text = previewOf(ctx.templates, action, a, "applied");
  const control = ctx.pack.pinned().controlGroupId;
  const r = actx.requester;
  if (control !== undefined) actx.send({ threadId: control, threadKind: "group", ...biText(text) });
  if (r.kind === "person" && r.threadId !== control) actx.send({ threadId: r.threadId, threadKind: r.threadId === r.zaloId ? "user" : "group", ...biText(text) });
  return biMessage(text);
}

/** Runs the change action (it asks BQL for its approval) and says what happened. */
export async function submit(ctx: Ctx, actx: ActionCtx, p: { action: string; args: Record<string, unknown> }, nonce: string): Promise<ActionResult> {
  const out = await ctx.pack.run({ action: p.action, args: { ...p.args, nonce }, requester: actx.requester, reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({ vi: `{{Me}} đã đưa bản xem trước vào nhóm điều hành, chờ ban quản lý duyệt (${code}).`, en: `I have put the preview in the control group, waiting for the management's approval (${code}).` }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa làm được việc này; đã ghi lại để kiểm tra.", en: "I could not do this; it has been logged for checking." });
}

// --- the staff list --------------------------------------------------------------------------------------------------------

const LISTED_ROLES = ["bql", "admin", "staff", "chuyen_mon", "gv", "ta"];
const ROLE_ORDER = new Map(LISTED_ROLES.map((r, i) => [r, i]));

const dayMonth = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}`;
};

/** Whether a role grant concerns the class: its GV, TA or staff role, a chuyên môn of it, its level or every class, any BQL or admin. */
function concerns(role: string, grant: string, classId: string): boolean {
  if (role === "bql" || role === "admin") return grant === "";
  if (role === "chuyen_mon") return grant === "" || grant === classId || grant === levelOf(classId);
  return grant === "" || grant === classId;
}

/** "Nhân viên của Linglot:" (or of one class), one line per person: roles, working hours, and a DM that did not get through. */
export async function listText(ctx: Ctx, classId?: string): Promise<Bi> {
  const names = await memberNames(ctx, classId);
  const rows = ctx.db
    .prepare(`SELECT person_zalo_id AS id, role, class_id FROM dir_roles WHERE role IN (${LISTED_ROLES.map(() => "?").join(", ")}) ORDER BY granted_at`)
    .all(...LISTED_ROLES) as { id: string; role: string; class_id: string }[];
  const byPerson = new Map<string, { role: string; grant: string }[]>();
  for (const r of rows) {
    if (classId !== undefined && !concerns(r.role, r.class_id, classId)) continue;
    const list = byPerson.get(r.id) ?? [];
    if (!list.some((x) => x.role === r.role && x.grant === r.class_id)) list.push({ role: r.role, grant: r.class_id });
    byPerson.set(r.id, list);
  }
  const unreachable = new Map<string, Unreachable>(ctx.pack.people.unreachable().map((u) => [u.personId, u]));
  const lines = [...byPerson]
    .map(([id, grants]) => {
      const name = names.get(id) ?? id;
      const sorted = [...grants].sort((a, b) => (ROLE_ORDER.get(a.role) ?? 9) - (ROLE_ORDER.get(b.role) ?? 9) || a.grant.localeCompare(b.grant));
      const roles = sorted.map((g) => roleText(g.role, scopeOfGrant(g.grant)));
      const h = ctx.pack.people.hours(id);
      const u = unreachable.get(id);
      const line: Bi = {
        vi: `${name}: ${roles.map((r) => r.vi).join(", ")}; giờ làm ${h.from}–${h.to}${u ? `; chưa nhận được tin nhắn riêng của Linglot từ ${dayMonth(u.since)}` : ""}`,
        en: `${name}: ${roles.map((r) => r.en).join(", ")}; working hours ${h.from}–${h.to}${u ? `; has not received Linglot's direct messages since ${dayMonth(u.since)}` : ""}`,
      };
      return { name, line };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "vi"))
    .map((x) => x.line);
  const head: Bi = classId !== undefined ? { vi: `Nhân viên lớp ${classId}:`, en: `Staff of class ${classId}:` } : { vi: "Nhân viên của Linglot:", en: "Linglot staff:" };
  return trimmed(ctx.templates.both("staff-list", { head, lines: lines.length > 0 ? lines : [{ vi: "Chưa có ai.", en: "Nobody yet." }] }));
}

// --- DM reachability -------------------------------------------------------------------------------------------------------

/** The outbox's reason for a message held back by the test allow-list: the bot chose not to send, the person is reachable. */
const ALLOW_LIST_SKIP = "thread not on the test allow-list";
/** The outbox's reason for a send that may have gone out: not a sign that the person cannot be reached. */
const UNCERTAIN = "uncertain delivery";
const REACH_DAYS = 7;
const KEEP_DAYS = 30;

const STAFF_ROLE_FALLBACK = ["admin", "bql", "staff", "gv", "ta", "chuyen_mon"];

/** A person with one of the roles the outbox treats as staff (`outbox.staffRoles`). */
export function isStaff(ctx: Ctx, zaloId: string): boolean {
  let roles = STAFF_ROLE_FALLBACK;
  try {
    roles = ctx.pack.settings.effective<{ staffRoles: string[] }>("outbox").staffRoles;
  } catch {
    // The outbox scope is always registered by the bot; the defaults stand in for a partial test wiring.
  }
  return ctx.directory.rolesOf(zaloId).some((r) => roles.includes(r.role));
}

function recordFailure(ctx: Ctx, outboxId: string, personId: string, reason: string): void {
  ctx.db.prepare("INSERT OR IGNORE INTO f_staff_dm_failures (outbox_id, person_id, at, reason) VALUES (?, ?, ?, ?)").run(outboxId, personId, ctx.clock.now().toISOString(), reason);
}

/** A direct message to a staff member that the outbox skipped. */
export function noteSkipped(ctx: Ctx, e: { outboxId: string; reason: string }): void {
  if (e.reason === ALLOW_LIST_SKIP) return;
  const row = ctx.db.prepare("SELECT thread_id, thread_kind FROM outbox WHERE id = ?").get(e.outboxId) as { thread_id: string; thread_kind: string } | undefined;
  if (row?.thread_kind !== "user" || !isStaff(ctx, row.thread_id)) return;
  recordFailure(ctx, e.outboxId, row.thread_id, e.reason);
}

/**
 * A send that failed for good raises the alert `send-failed:<thread id>` (the outbox emits no other event for it): the
 * latest failed message to that thread, when it is a direct message to a staff member, is a DM failure.
 */
export function noteFailed(ctx: Ctx, e: AlertEvent): void {
  if (!e.key.startsWith("send-failed:")) return;
  const threadId = e.key.slice("send-failed:".length);
  const row = ctx.db
    .prepare("SELECT id, thread_kind, reason FROM outbox WHERE thread_id = ? AND state = 'failed' ORDER BY updated_at DESC, seq DESC LIMIT 1")
    .get(threadId) as { id: string; thread_kind: string; reason: string | null } | undefined;
  if (row?.thread_kind !== "user" || row.reason === UNCERTAIN || !isStaff(ctx, threadId)) return;
  recordFailure(ctx, row.id, threadId, row.reason ?? "send failed");
}

/**
 * The daily check: staff with a DM failure in the last 7 days and no DM that went through after it, with the first
 * failure since their last good DM. Replaces the pack's list (`p_linglot_staff_reach`) and forgets failures older than
 * 30 days.
 */
export function checkReach(ctx: Ctx): { unreachable: number } {
  const now = ctx.clock.now();
  const since = new Date(now.getTime() - REACH_DAYS * 86_400_000).toISOString();
  const recent = ctx.db.prepare("SELECT person_id, MAX(at) AS last FROM f_staff_dm_failures WHERE at >= ? GROUP BY person_id ORDER BY person_id").all(since) as { person_id: string; last: string }[];
  const list: Unreachable[] = [];
  for (const r of recent) {
    if (!isStaff(ctx, r.person_id)) continue;
    const ok = (ctx.db.prepare("SELECT MAX(sent_at) AS at FROM outbox WHERE thread_id = ? AND thread_kind = 'user' AND state = 'sent'").get(r.person_id) as { at: string | null }).at;
    if (ok !== null && ok > r.last) continue;
    const from = ok !== null && ok > since ? ok : since;
    const first = (ctx.db.prepare("SELECT MIN(at) AS at FROM f_staff_dm_failures WHERE person_id = ? AND at >= ?").get(r.person_id, from) as { at: string | null }).at ?? r.last;
    list.push({ personId: r.person_id, since: new Date(first) });
  }
  ctx.pack.people.setUnreachable(list);
  ctx.db.prepare("DELETE FROM f_staff_dm_failures WHERE at < ?").run(new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString());
  return { unreachable: list.length };
}
