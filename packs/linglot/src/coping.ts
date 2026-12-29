import { biMessage, type ActionCtx, type ActionDef, type ActionResult, type Bi, type CommandOutcome, type FeatureCtx, type Requester } from "@linglot/core";
import { isOneToOne, learnerOf, saysEveryClass } from "./class-id.js";
import { isPossibleClass, LEVELS } from "./domain/classes.js";
import type { LinglotServices } from "./services.js";

/**
 * How a tool of the staff copes instead of refusing. The conversation reads every message first and phrases every answer; a
 * tool gives it facts. So, for every tool made with `staffTool`:
 * - a class nobody has set up is no reason to stop: a tool that changes something makes the class (`classes.ensure`), one that
 *   reads says what is known and what is missing. Only a code no class can have is unknown, with the closest classes, and a 1-1
 *   learner none of his groups is named after; a class named another way ("lớp minh anh") is the one meant (`classes.named`);
 * - what could not be done is said as `notDone`: `ok: false`, `why`, `need`; what the person said is then kept in the
 *   notebook for the class, and the result says so. Nothing a person told him is lost.
 */

type Ctx = FeatureCtx<LinglotServices>;

/**
 * A tool did not do it. `reply` is short and human, usable as it is when the AI is down: never a command to retype. `why` and
 * `need` (what is missing) are a few words for the conversation. `facts`: what it found, such as the candidates of an unclear
 * name. `keep: false`: there is nothing to keep of what was said (not theirs to ask, or already so).
 */
export function notDone(reply: Bi, o: { why: string; need?: string; keep?: boolean; facts?: Record<string, unknown> }): ActionResult {
  return { ...biMessage(reply), data: { ok: false, why: o.why, ...(o.need !== undefined ? { need: o.need } : {}), ...o.facts, ...(o.keep === false ? { keep: false } : {}) } };
}

/** Several changes of one sentence as one answer: what each said, the facts, pictures and files of all, not done when any was not. */
export function together(all: ActionResult[]): ActionResult {
  if (all.length === 1) return all[0] as ActionResult;
  const UNDO = /\n(?:Cần đổi lại thì|Tell me to change it back).*$/u;
  const data = all.map((r) => r.data).filter((d): d is Record<string, unknown> => d !== null && typeof d === "object");
  // How to undo it is said once, at the end.
  const text = (l: "messageVi" | "messageEn"): string => {
    const said = all.map((r) => r[l] ?? "").filter((x) => x !== "");
    return `${said.map((x) => x.replace(UNDO, "")).join("\n")}${said.map((x) => UNDO.exec(x)?.[0]).find((x) => x !== undefined) ?? ""}`;
  };
  const [images, files] = [all.flatMap((r) => r.images ?? []), all.flatMap((r) => r.files ?? [])];
  return { messageVi: text("messageVi"), messageEn: text("messageEn"), ...(images.length > 0 ? { images } : {}), ...(files.length > 0 ? { files } : {}), ...(all.every((r) => r.quiet === true) ? { quiet: true } : {}), ...(data.length > 0 ? { data: { ...(Object.assign({}, ...data) as Record<string, unknown>), ...(data.some((d) => d.ok === false) ? { ok: false } : {}) } } : {}) };
}

/** What a command run by a tool said, facts included. */
export function saidBy(out: CommandOutcome): ActionResult {
  return { ...(out.messageVi !== undefined ? { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) } : {}), ...(out.result?.data !== undefined ? { data: out.result.data } : {}) };
}

/** How far two codes are apart: letters changed, added or dropped. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min((next[j - 1] as number) + 1, (row[j] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] as number;
}

/** The classes whose code is closest to one that cannot exist, among those set up and those that have a Zalo group. */
function closestClasses(ctx: Ctx, code: string): string[] {
  const known = [...new Set([...ctx.pack.classes.list().map((c) => c.id), ...ctx.directory.activeGroups().flatMap((g) => (g.classId !== undefined && isPossibleClass(g.classId) ? [g.classId] : []))])];
  return known.map((id) => ({ id, far: distance(code, id) })).filter((x) => x.far <= 2).sort((a, b) => a.far - b.far || a.id.localeCompare(b.id)).slice(0, 3).map((x) => x.id);
}

/** The one answer to a code no class can have; a level (B2) is all its classes. */
export function unknownClass(ctx: Ctx, code: string): ActionResult {
  if (LEVELS.some((l) => l === code)) {
    return notDone(
      { vi: `${code} là cả khối ạ, {{you}} nói lớp nào ạ?`, en: `${code} is a whole level; which class do you mean?` },
      { why: `${code} là cả khối, không phải một lớp`, need: "điều chung của cả khối thì ghi bằng memory.update; việc của một lớp thì mã lớp", keep: false },
    );
  }
  if (isOneToOne(code) || code === "1-1") {
    const there = ctx.pack.classes.oneToOneIds();
    const who = isOneToOne(code) ? { vi: ` của ${learnerOf(code)}`, en: ` of ${learnerOf(code)}` } : { vi: "", en: "" };
    return notDone(
      there.length > 0
        ? { vi: `{{Me}} chưa ở nhóm kèm 1-1 nào${who.vi} ạ. {{You}} muốn nói lớp ${there.join(", ")} ạ?`, en: `I am in no 1-1 group${who.en}. Do you mean ${there.join(", ")}?` }
        : { vi: `{{Me}} chưa ở nhóm kèm 1-1 nào${who.vi} ạ. {{You}} thêm tài khoản Linglot vào nhóm đó giúp {{me}} nhé.`, en: `I am in no 1-1 group${who.en}. Please add the Linglot account to it.` },
      { why: "không ở nhóm 1-1 nào mang tên này", need: "đúng tên học viên như trong tên nhóm 1-1, hoặc thêm tài khoản Linglot vào nhóm", facts: { unknownClass: code, closest: there } },
    );
  }
  const close = closestClasses(ctx, code);
  const list = close.join(", ");
  return notDone(
    close.length > 0
      ? { vi: `Trung tâm không có lớp ${code}. {{You}} muốn nói lớp ${list} ạ?`, en: `There is no class ${code}. Do you mean ${list}?` }
      : { vi: `Trung tâm không có lớp ${code}. {{You}} nói lớp nào ạ?`, en: `There is no class ${code}. Which class do you mean?` },
    { why: `không có lớp nào mang mã ${code}`, need: "mã lớp đúng", facts: { unknownClass: code, closest: close } },
  );
}

/** Nobody has told him about any class he could answer for: the management is told what to say, anyone else what he does not know. */
export function noClasses(ctx: Ctx, r: Requester, level?: string): ActionResult {
  if (level !== undefined && ctx.pack.classes.list({ status: "active" }).length > 0) return notDone({ vi: `Hiện chưa có lớp ${level} nào ạ.`, en: `There is no ${level} class at the moment.` }, { why: `chưa có lớp ${level} nào`, keep: false });
  const manages = r.kind !== "person" || ctx.directory.rolesOf(r.zaloId).some((x) => x.role === "bql" || x.role === "admin" || x.role === "chuyen_mon");
  return manages
    ? notDone({ vi: "{{Me}} chưa có thông tin lớp nào ạ. {{You}} cho {{me}} biết có những lớp nào, học lúc nào là {{me}} ghi lại.", en: "I have nothing about any class yet. Tell me which classes there are and when they meet, and I will note it." }, { why: "chưa ai nhập lớp nào", need: "các lớp, lịch học", keep: false, facts: { classes: [] } })
    : notDone({ vi: "{{Me}} chưa biết {{you}} dạy lớp nào ạ.", en: "I do not know yet which classes you teach." }, { why: "chưa biết người này dạy lớp nào", need: "lớp của người hỏi", keep: false, facts: { classes: [] } });
}

/** What nobody has told him about a class yet, in words; empty when everything a tool reads is there. */
export function missingOf(ctx: Ctx, classId: string): string[] {
  const c = ctx.pack.classes.get(classId);
  const later = c !== undefined && ctx.db.prepare("SELECT 1 FROM p_linglot_class_slots WHERE class_id = ? AND to_date IS NULL LIMIT 1").get(classId) !== undefined;
  const slots = later || ctx.pack.calendar.usual(classId).length > 0;
  return [
    ...(slots ? [] : ["lịch học"]),
    ...(c?.gvId !== undefined ? [] : ["giáo viên chính"]),
    ...(ctx.pack.students.list(classId).length > 0 ? [] : ["danh sách học viên"]),
  ];
}

/** Whose word is enough for a class to exist: the management, or a teacher whose role or group is that class's. */
function speaksFor(ctx: Ctx, r: Requester, classId: string): boolean {
  if (r.kind !== "person") return r.kind === "admin-page";
  const roles = ctx.directory.rolesOf(r.zaloId);
  if (roles.some((x) => x.classId === undefined && (x.role === "bql" || x.role === "admin"))) return true;
  if (roles.some((x) => (x.role === "gv" || x.role === "ta") && x.classId === classId)) return true;
  if (ctx.pack.people.inTeacherGroup(r.zaloId, classId)) return true;
  const g = ctx.directory.group(r.threadId);
  return g?.classId === classId && g.confirmed && g.kind === "teachers" && roles.some((x) => x.role === "gv" || x.role === "ta");
}

/**
 * True when this person's own word settles a change that stays inside, so nobody is asked to approve it: the management. A
 * step run with `agreed` needs no approval only when the person could give it themselves (the command bus checks that).
 */
export const decides = (ctx: Ctx, r: Requester): boolean => r.kind === "person" && ctx.directory.rolesOf(r.zaloId).some((x) => x.classId === undefined && (x.role === "bql" || x.role === "admin"));

/**
 * What was written to him in this chat in the last two hours, newest last; empty when it is not in the archive. In a group of colleagues every one's
 * words count: one gives a list, another settles what was not clear in it.
 */
export function saidLately(ctx: Ctx, r: Requester): string {
  if (r.kind !== "person") return "";
  const since = new Date(ctx.clock.now().getTime() - 2 * 3_600_000).toISOString();
  const together = ["teachers", "control", "staff"].includes(ctx.directory.group(r.threadId)?.kind ?? "");
  return (ctx.db.prepare("SELECT text FROM messages WHERE thread_id = ? AND at >= ? AND text IS NOT NULL AND direction = 'in' AND (? OR sender_id = ?) ORDER BY at").all(r.threadId, since, together ? 1 : 0, r.zaloId) as { text: string }[]).map((x) => x.text).join("\n");
}

/** What he said last in this chat, within the last two hours: what a "đúng rồi" answers. Its parts were sent one right after the other. */
export function saidLast(ctx: Ctx, r: Requester): string {
  if (r.kind !== "person") return "";
  const rows = ctx.db.prepare("SELECT text, at FROM messages WHERE thread_id = ? AND direction = 'out' AND text IS NOT NULL AND at >= ? ORDER BY at DESC LIMIT 6").all(r.threadId, new Date(ctx.clock.now().getTime() - 2 * 3_600_000).toISOString()) as { text: string; at: string }[];
  const last = Date.parse(rows[0]?.at ?? "");
  return rows.filter((x) => last - Date.parse(x.at) <= 60_000).map((x) => x.text).join("\n");
}

/** Makes the class a colleague speaks about when nobody has set it up. In trial mode, or for anyone else, nothing changes. */
export function hearClass(ctx: Ctx, actx: ActionCtx, classId: string): void {
  if (actx.mode === "shadow" || ctx.pack.classes.get(classId) !== undefined || !ctx.pack.classes.possible(classId) || !speaksFor(ctx, actx.requester, classId)) return;
  ctx.pack.classes.ensure(classId, actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);
}

/** The person's own message behind this run, from the archive; undefined when it was only a "đúng" to a question. */
export function messageOf(ctx: Ctx, actx: ActionCtx): string | undefined {
  if (actx.requester.kind !== "person" || actx.reason.startsWith("confirmed")) return undefined;
  const id = /\bmessage ([^\s,]+)/u.exec(actx.reason)?.[1];
  if (id === undefined) return undefined;
  const row = ctx.db.prepare("SELECT text FROM messages WHERE msg_id = ? AND thread_id = ?").get(id, actx.requester.threadId) as { text: string | null } | undefined;
  return row?.text ?? undefined;
}

const plainOf = (d: unknown): Record<string, unknown> | undefined => (d !== null && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : undefined);

/** Keeps what was said for a tool that could not act on it, and says so. */
function kept(ctx: Ctx, actx: ActionCtx, d: Pick<ActionDef<unknown>, "id" | "describeVi">, a: unknown, classId: string | undefined, out: ActionResult): ActionResult {
  const { keep, ...data } = plainOf(out.data) ?? {};
  if (keep === false || data.noted === true) return { ...out, data };
  const own = plainOf(a)?.text;
  const words = messageOf(ctx, actx) ?? (typeof own === "string" ? own : d.describeVi?.(a, undefined as never));
  if (words === undefined) return { ...out, data };
  const note = ctx.pack.notebook.keepSaid(actx.requester, { action: d.id, words, classId: classId !== undefined && ctx.pack.classes.possible(classId) ? classId : undefined, why: typeof data.why === "string" ? data.why : undefined });
  if (!note) return { ...out, data };
  return {
    ...out,
    ...(out.messageVi !== undefined ? { messageVi: `${out.messageVi} {{Me}} ghi lại lời {{you}} rồi ạ.`, messageEn: `${out.messageEn ?? out.messageVi} I have noted what you said.` } : {}),
    data: { ...data, noted: true, kept: note.text },
  };
}

/**
 * An action the staff reach in plain words, made to cope (see the top of this file). `classId` in its arguments is `zSaidClass`.
 * `everyClass`: the tool takes the word for all classes itself (`saysEveryClass`).
 */
export function staffTool<A>(d: ActionDef<A>, o: { everyClass?: true } = {}): ActionDef<A> {
  /** The same with the class that is meant ("minh anh 1-1" is "Minh Ánh 1-1"). */
  const meant = (a: A, ctx: Ctx | undefined): A => {
    const said = plainOf(a)?.classId;
    const named = typeof said === "string" ? ctx?.pack.classes.named(said) : undefined;
    return named === undefined || named === said ? a : { ...a, classId: named };
  };
  const { prepare, readBack } = d;
  return {
    ...d,
    ...(prepare ? { prepare: (a, feature) => prepare(meant(a, feature as Ctx | undefined), feature) } : {}),
    ...(readBack ? { readBack: (a, feature, asker) => readBack(meant(a, feature as Ctx | undefined), feature, asker) } : {}),
    async run(actx, typed): Promise<ActionResult> {
      const ctx = actx.feature as Ctx | undefined;
      if (!ctx) return d.run(actx, typed);
      const a = meant(typed, ctx);
      const said = plainOf(a)?.classId;
      const classId = typeof said === "string" ? said : undefined;
      const all = o.everyClass === true && classId !== undefined && saysEveryClass(classId);
      if (classId !== undefined && !all && !ctx.pack.classes.possible(classId)) {
        const unknown = unknownClass(ctx, classId);
        return d.readOnly === true ? unknown : kept(ctx, actx, d as ActionDef<unknown>, a, undefined, unknown);
      }
      if (classId !== undefined && d.readOnly !== true) hearClass(ctx, actx, classId);
      const out = await d.run(actx, a);
      const data = plainOf(out.data);
      if (d.readOnly === true) {
        const missing = classId === undefined || out.messageVi === undefined ? [] : missingOf(ctx, classId);
        const facts = Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => k !== "keep"));
        return missing.length === 0 ? (data === undefined ? out : { ...out, data: facts }) : { ...out, data: { ...facts, classId, notEnteredYet: missing } };
      }
      if (data?.ok === false) return kept(ctx, actx, d as ActionDef<unknown>, a, classId, out);
      if (out.messageVi !== undefined || data !== undefined) ctx.pack.notebook.settleSaid(actx.requester, d.id);
      return out;
    },
  };
}
