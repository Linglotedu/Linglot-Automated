import { compactVi, foldVi, type Bi, type FeatureCtx } from "@linglot/core";
import { almostNamed, DEFAULT_THRESHOLDS, matchStudent, resolveName } from "./matching.js";
import { staffNameOf } from "./member-roles.js";
import type { LinglotServices } from "./services.js";

/**
 * The one way a command finds a staff member by name (role grants, a class's GV and TA, working hours). A display name
 * proves nothing, so the search is narrow: everyone in the staff group, the control group and the class's confirmed
 * teacher group, plus, in the class's other groups, only people who already hold a staff-type role. A parent or a student who renames themselves after a teacher
 * is never found there. When two people's names read the same, nobody is picked. The approval preview shows the masked
 * Zalo id and the group the person was found in (`whoLine`), so the approver sees which account it is.
 */

type Ctx = FeatureCtx<LinglotServices>;

/** Roles that make someone staff. */
export const STAFF_TYPE_ROLES: readonly string[] = ["admin", "bql", "chuyen_mon", "gv", "ta", "staff"];

type StaffCandidate = { id: string; name: string; foundIn: string };
/** `options`: who it could be, when more than one person (or nobody surely) has the name. */
export type StaffFound = ({ ok: true } & StaffCandidate) | { ok: false; reply: Bi; options: StaffCandidate[] };

const HONORIFIC = /^(?:cô|co|thầy|thay|anh|chị|chi|bạn|ban|ms\.?|mr\.?|mrs\.?|miss|teacher)\s+/iu;
/** A name without its honorific and the "Gv - " teachers put before it on Zalo ("cô Lan", "Gv - Lan" → "Lan"), NFC. */
export const bareName = (name: string): string => staffNameOf(name).replace(HONORIFIC, "").trim();

/** The last four characters of a Zalo id, for previews: enough to tell two accounts apart, not enough to reuse. */
const maskId = (id: string): string => `…${id.slice(-4)}`;

const isStaff = (ctx: Ctx, id: string): boolean => ctx.directory.rolesOf(id).some((r) => STAFF_TYPE_ROLES.includes(r.role));

/** Adds who is in these groups now, under the name Zalo shows, or who was there at the last look while Zalo does not answer; whoever was found before stays as they were found. */
async function addMembers(ctx: Ctx, out: Map<string, StaffCandidate>, groups: { zaloId: string; name: string }[], staffOnly = false): Promise<void> {
  for (const g of groups) {
    let members: { id: string; name: string }[] = [];
    try {
      members = (await ctx.pack.channel.groupMembers(g.zaloId)).flatMap((m) => (m.isSelf ? [] : [{ id: m.id, name: m.displayName.trim() }]));
    } catch (err) {
      ctx.log.warn({ err: err instanceof Error ? err.message : String(err), groupId: g.zaloId }, "members not readable");
    }
    if (members.length === 0) members = ctx.pack.people.membersOf(g.zaloId);
    for (const m of members) if (m.name !== "" && !out.has(m.id) && (!staffOnly || isStaff(ctx, m.id))) out.set(m.id, { ...m, foundIn: g.name });
  }
}

/** The people of one group, for a message that is to tag them there. */
export async function peopleOfGroup(ctx: Ctx, groupId: string): Promise<Map<string, StaffCandidate>> {
  const out = new Map<string, StaffCandidate>();
  await addMembers(ctx, out, [{ zaloId: groupId, name: ctx.directory.group(groupId)?.name ?? "" }]);
  return out;
}

/** Everyone a staff name may stand for, by Zalo id (first group found wins). `classId`: also that class's own groups, staff only. */
export async function staffCandidates(ctx: Ctx, classId?: string): Promise<Map<string, StaffCandidate>> {
  const control = ctx.pack.pinned().controlGroupId;
  // The class's teacher group first: its members are the ones meant. Unconfirmed, it may be any group with that name.
  const open = [
    ...(classId !== undefined ? ctx.directory.groupsOfClass(classId).filter((g) => g.active && g.kind === "teachers" && g.confirmed) : []),
    ...ctx.directory.activeGroups().filter((g) => g.kind === "staff" || g.zaloId === control),
  ];
  const guarded = classId !== undefined ? ctx.directory.groupsOfClass(classId).filter((g) => g.active && (g.kind === "main" || g.kind === "one_to_one")) : [];
  const out = new Map<string, StaffCandidate>();
  await addMembers(ctx, out, open);
  await addMembers(ctx, out, guarded, true);
  return out;
}

const listOf = (people: StaffCandidate[]): string => people.map((p) => `“${p.name}” (${maskId(p.id)}, ${p.foundIn})`).join(", ");

/**
 * The person `typed` names among `candidates`. Honorifics are left out on both sides. Two people whose names read the
 * same (without diacritics) are never told apart by guessing: the reply lists them and asks for the exact name. A sure
 * fuzzy match is taken only when nobody else reads like it. `where` names the places searched, for the "not found" reply.
 */
export function pickStaff(candidates: Map<string, StaffCandidate>, typed: string, where: Bi): StaffFound {
  const wanted = bareName(typed);
  const all = [...candidates.values()];
  const key = (n: string): string => compactVi(bareName(n) || n);
  const same = all.filter((p) => key(p.name) === key(wanted));
  const ambiguous = (people: StaffCandidate[]): StaffFound => ({
    ok: false,
    options: people,
    reply: { vi: `Có ${people.length} người tên “${typed}”: ${listOf(people)}. {{You}} nói người nào ạ?`, en: `${people.length} people are called “${typed}”: ${listOf(people)}. Which one do you mean?` },
  });
  if (same.length > 1) return ambiguous(same);
  const only = same[0];
  if (only) return { ok: true, ...only };

  const match = matchStudent(wanted, all.map((p) => ({ id: p.id, name: bareName(p.name) || p.name })), DEFAULT_THRESHOLDS);
  const hit = match.id !== undefined ? candidates.get(match.id) : undefined;
  if (hit && match.score >= DEFAULT_THRESHOLDS.apply) {
    const twins = all.filter((p) => key(p.name) === key(hit.name));
    return twins.length > 1 ? ambiguous(twins) : { ok: true, ...hit };
  }
  // "cô Lan": the end of a name only one person has is that person. The answer says which Zalo account was taken.
  const people = all.map((p) => ({ ...p, zalo: p.name, name: bareName(p.name) || p.name }));
  const r = resolveName(wanted, people);
  if (r.ok) return { ok: true, id: r.student.id, name: r.student.zalo, foundIn: r.student.foundIn };
  const ends = r.options.map((o) => candidates.get(o.id)).filter((p): p is StaffCandidate => p !== undefined);
  if (ends.length > 1) return ambiguous(ends);
  const near = ends.length > 0 ? ends : almostNamed(wanted, people).map((o) => candidates.get(o.id)).filter((p): p is StaffCandidate => p !== undefined);
  if (near.length > 0) {
    return { ok: false, options: near, reply: { vi: `{{Me}} chưa chắc “${typed}” là ai, có phải ${listOf(near)} không ạ?`, en: `I am not sure who “${typed}” is. Is it ${listOf(near)}?` } };
  }
  return { ok: false, options: [], reply: { vi: `{{Me}} chưa thấy ai tên “${typed}” trong ${where.vi} ạ. Tên Zalo của người đó là gì ạ?`, en: `I see nobody called “${typed}” in ${where.en}. What is their name on Zalo?` } };
}

/** "cô", "chị", "me", or nobody named: the one who speaks. */
export const namesSpeaker = (typed: string): boolean => /^(?:toi|minh|co|thay|chi|anh|em|me|myself|nguoi noi)?$/u.test(foldVi(typed).trim());

/**
 * The colleague a request names, where the one who speaks is meant when two have the name and they are one of them: that is how people speak of
 * themselves. `room`: the colleagues' group it is asked in, whose people are meant before anybody of that name elsewhere.
 */
export async function staffMeant(ctx: Ctx, speakerId: string, typed: string, room?: string): Promise<StaffFound> {
  const where = { vi: "các nhóm nhân viên", en: "the staff groups" };
  const here = room === undefined ? undefined : pickStaff(await peopleOfGroup(ctx, room), typed, where);
  if (here?.ok === true) return here;
  const everyone = await staffCandidates(ctx);
  const found = pickStaff(everyone, typed, where);
  const speaker = found.ok ? undefined : found.options.find((o) => o.id === speakerId && compactVi(bareName(o.name)).endsWith(compactVi(bareName(typed))));
  return speaker === undefined ? found : { ok: true, ...speaker };
}

/** The approval line that says which account a name stands for. */
export function whoLine(a: { name?: unknown; zaloId?: unknown; foundIn?: unknown }): Bi {
  const name = typeof a.name === "string" ? a.name : "";
  const id = typeof a.zaloId === "string" ? maskId(a.zaloId) : "";
  const where = typeof a.foundIn === "string" && a.foundIn !== "" ? a.foundIn : undefined;
  return {
    vi: `Người: ${name}, Zalo ${id}${where ? `, tìm thấy trong nhóm “${where}”` : ""}`,
    en: `Person: ${name}, Zalo ${id}${where ? `, found in the group “${where}”` : ""}`,
  };
}
