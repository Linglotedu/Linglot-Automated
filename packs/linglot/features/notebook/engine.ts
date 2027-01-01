import { foldVi, PERSONA_SCOPE, personaOf, vnParts, type Bi, type NotebookPort, type Requester } from "@linglot/core";
import type { WorkingHours } from "../../src/domain/people.js";
import { levelOf } from "../../src/domain/classes.js";
import { audienceFor, type Note as Fact, type NoteScope } from "../../src/domain/notes.js";
import { onlyMorning } from "../../src/domain/when.js";
import { almostNamed, bareStudentName, matchStudent, resolveName } from "../../src/matching.js";
import { ADJUSTABLE, PAUSE_STUDENT, type Change } from "./adjustable.js";
import { audienceOf, audienceText, classesIn, covers, factLine, placed, scopeText, untilText } from "./facts.js";
import {
  bi, DAY, dayMonth, endOf, lastDay, MIN, no, NOTE_NAMES, RANK, startOfDay, toMemory, toNote, toQuestion,
  type AskInput, type AskState, type AskTo, type Authority, type Facet, type Memory, type MemoryKind, type MemoryQuery, type MemoryRow, type Note, type NotebookDeps, type NoteInput, type NoteRow,
  type OpenQuestion, type Outcome, type Question, type QuestionRow, type QuestionText, type Remembered, type Stored,
} from "./model.js";
import { contentWords, forbiddenIn, isPrivate, likeness, SAME, scrub } from "./text.js";

export * from "./model.js";

/** The most characters `memoryFor` gives: what matters most to a message goes with it, the rest he looks up. */
const MEMORY_BUDGET = 1500;
/** The most lines about what was dropped or decided meanwhile, and the characters of each thing named. */
const OVERTAKEN = { lines: 5, chars: 160 };
/** The most lines and characters of what is kept that the small call reads (told.ts). */
const KEPT_LINES = 40;
const KEPT_CHARS = 4000;
const HOUR = 60 * MIN;
const NOT_BY_HIMSELF: Bi = {
  vi: "{{Me}} ghi lại cho Trí xem rồi ạ. {{Me}} không tự đổi cách làm của mình được, khi nào Trí duyệt thì {{me}} mới làm theo.",
  en: "I have written it down for Tri. I cannot change how I work by myself; I follow it once Tri has approved it.",
};
const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
/** "Gv - Lan", "Me Hien - Thao": what people put before their name. */
const PREFIX = /^\s*(?:gv|ta|me|mẹ)\s*[-–.:]\s*/iu;
/** Words as they are stored: NFC, on one line. */
const tidy = (t: string): string => t.normalize("NFC").replace(/\s+/gu, " ").trim();
/** Who said something and where, as the problem list keeps it. */
const from = (r: Requester): { by: string; threadId?: string } => (r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : { by: r.kind });

/**
 * Vinh's notebook: the questions he asked and waits on, what he remembers (facts of the centre and its classes, approved rules, settings changed
 * on request, people) and the problem list: what he could not do or got wrong and how people want him to work, for a person to decide. One store over the feature's own tables; only the feature's jobs and actions send.
 * Every method answers with nothing, and changes nothing, while the feature is off or not loaded.
 */
export class Notebook {
  constructor(private readonly d: NotebookDeps) {}

  private now(): Date {
    return this.d.clock.now();
  }
  private one<T>(sql: string, ...p: unknown[]): T | undefined {
    return this.d.db.prepare(sql).get(...p) as T | undefined;
  }
  private all<T>(sql: string, ...p: unknown[]): T[] {
    return this.d.db.prepare(sql).all(...p) as T[];
  }
  private set(sql: string, ...p: unknown[]): number {
    return this.d.db.prepare(sql).run(...p).changes;
  }
  private get live(): boolean {
    try {
      return this.d.mode() !== "off" && this.one("SELECT 1 FROM sqlite_master WHERE name = 'f_notebook_questions'") !== undefined;
    } catch {
      return false;
    }
  }

  // --- people and authority ---------------------------------------------------------------------------------------------------

  isManagement(id: string): boolean {
    return this.d.directory.rolesOf(id).some((r) => (r.role === "bql" || r.role === "admin") && r.classId === undefined);
  }

  isStaff(id: string): boolean {
    return this.d.directory.rolesOf(id).some((r) => STAFF_ROLES.has(r.role));
  }

  /** What this person may say about the class (or the whole centre without one): the management, its GV, its TA, else only about themselves. */
  authority(r: Requester, classId?: string): Authority {
    if (r.kind !== "person" || this.isManagement(r.zaloId)) return "management";
    if (classId === undefined) return "self";
    const c = this.d.classes.get(classId);
    if (c?.gvId === r.zaloId || this.d.directory.hasRole(r.zaloId, "gv", classId)) return "gv";
    return c?.ta === r.zaloId || this.d.directory.hasRole(r.zaloId, "ta", classId) ? "ta" : "self";
  }

  /** The classes this person teaches or assists (none for the management). */
  classesOf(id: string): string[] {
    if (this.isManagement(id)) return [];
    const set = this.d.classes.list({ status: "active" }).filter((c) => this.authority({ kind: "person", zaloId: id, threadId: id }, c.id) !== "self").map((c) => c.id);
    // A class a teacher has the role for, though nobody has set it up yet, is theirs too.
    const granted = this.d.directory.rolesOf(id).flatMap((r) => ((r.role === "gv" || r.role === "ta") && r.classId !== undefined && this.d.classes.possible(r.classId) && !this.d.classes.get(r.classId) ? [r.classId] : []));
    return [...new Set([...set, ...granted])];
  }

  /** The name a person last wrote under, without the "Gv - " some put before it; "" when they never wrote. */
  nameOf(id: string): string {
    const r = this.one<{ n: string }>("SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1", id);
    return (r?.n ?? "").replace(PREFIX, "").trim();
  }

  /** How much this person's word on what is so in `scope` weighs: the management's most, then chuyên môn's, then the class's teachers'; 0: none. */
  private weighs(id: string, scope: NoteScope): number {
    if (id === "admin-page" || this.isManagement(id)) return RANK.management;
    if (this.d.directory.rolesOf(id).some((x) => x.role === "chuyen_mon" && (x.classId === undefined || x.classId === scope.classId || x.classId === scope.level || x.classId === levelOf(scope.classId ?? "")))) return 2.5;
    return scope.classId === undefined ? 0 : RANK[this.authority({ kind: "person", zaloId: id, threadId: id }, scope.classId)];
  }

  /** The management named this person with a title ("cô Lan dạy B1.9"): he calls them so, unless somebody said how they want to be called. */
  titled(id: string, title: string, by: string): void {
    if (this.live && personaOf(this.d.settings).titles[id] === undefined) this.callThem(id, title, by);
  }

  /** A colleague is called this from now on; dropped, they are called as before. Throws for words the setting does not take. */
  private callThem(whom: string, value: string, by: string, sourceThread?: string): number {
    const change: Change = { scope: PERSONA_SCOPE, path: `titles.${whom}`, value };
    const before = this.overrideOf(change, undefined);
    this.d.settings.setOverride(change.scope, change.path, value, by, "notebook");
    const old = this.memories("person").filter((m) => m.personId === whom && m.value?.facet === "address");
    return this.keep({ kind: "person", personId: whom, text: `Gọi là: ${value}`, value: { facet: "address", changes: [{ change, ...before }] }, byRole: "self", by, ...(sourceThread !== undefined ? { sourceThread } : {}) }, old);
  }

  /** How Vinh names a person to a third one: their own title ("cô Hoa"), their name, or their job. */
  called(id: string, role: Authority): Bi {
    const title = personaOf(this.d.settings).titles[id];
    if (title?.includes(" ")) return { vi: title, en: title };
    const name = this.nameOf(id);
    if (name !== "") return { vi: title !== undefined ? `${title} ${name}` : name, en: name };
    return role === "management" ? { vi: "ban quản lý", en: "the management" } : role === "gv" ? { vi: "giáo viên chính", en: "the main teacher" } : { vi: "trợ giảng", en: "the assistant" };
  }

  /** Every name the copied text must not hold: students, and everyone who ever wrote. */
  private knownNames(): string[] {
    const senders = this.all<{ n: string }>("SELECT DISTINCT sender_name AS n FROM messages WHERE sender_name <> ''").map((r) => r.n);
    const students = this.all<{ n: string }>("SELECT DISTINCT name AS n FROM p_linglot_students").map((r) => r.n);
    const nicknames = this.all<MemoryRow>("SELECT * FROM f_notebook_memories WHERE kind = 'person'").map(toMemory).filter((m) => m.value?.facet === "nickname").map((m) => m.text.replace(/^[^:]*:\s*/u, ""));
    return [...students, ...senders, ...senders.map((s) => s.replace(PREFIX, "").trim()), ...nicknames];
  }

  /** The hours this person may be written to: their own, never at night. */
  hoursOf(personId: string | undefined, night: { from: string; to: string }): WorkingHours {
    const h = this.d.people.hours(personId ?? "");
    const from = h.from > night.to ? h.from : night.to;
    const to = h.to < night.from ? h.to : night.from;
    return from < to ? { from, to } : { from: night.to, to: night.from };
  }

  /** Is this a place families read? Anything not surely internal is. */
  isFamilyThread(threadId: string): boolean {
    const pin = this.d.pinned();
    if (threadId === pin.controlGroupId || threadId === pin.testGroupId) return false;
    const g = this.d.directory.group(threadId);
    if (g) return !(["staff", "teachers", "control"].includes(g.kind) && g.confirmed);
    return !this.isStaff(threadId);
  }

  // --- asking -----------------------------------------------------------------------------------------------------------------

  /** Where a question goes and who is tagged. */
  private place(to: AskTo): { toKind: Question["toKind"]; threadId: string; threadKind: "user" | "group"; personId?: string; classId?: string } | undefined {
    const ops = this.d.pinned().controlGroupId;
    const operations = ops === undefined ? undefined : { toKind: "operations" as const, threadId: ops, threadKind: "group" as const };
    if (to === "operations") return operations;
    if ("class" in to) {
      const gv = this.d.people.askedOf(to.class);
      const group = this.d.classes.teacherGroupOf(to.class);
      if (group.ok) return { toKind: "class", threadId: group.groupId, threadKind: group.threadKind, classId: to.class, ...(gv !== undefined ? { personId: gv } : {}) };
      return operations && { ...operations, classId: to.class };
    }
    if (this.isManagement(to.person) && operations) return { ...operations, toKind: "person", personId: to.person, ...(to.classId !== undefined ? { classId: to.classId } : {}) };
    const classes = this.classesOf(to.person);
    const own = to.classId ?? (classes.length === 1 ? classes[0] : undefined);
    const found = own !== undefined && classes.includes(own) ? this.d.classes.teacherGroupOf(own) : undefined;
    const group = found?.ok && found.threadKind === "group" ? found.groupId : undefined;
    return { toKind: "person", threadId: group ?? to.person, threadKind: group !== undefined ? "group" : "user", personId: to.person, ...(own !== undefined ? { classId: own } : {}) };
  }

  /**
   * Opens a question. It goes out within a few minutes (several to one person as one message), never at night. The same
   * key, or nearly the same words to the same place while one is open, sends nothing new: the state (and answer) of the
   * first comes back. In trial mode only a draft is made, and the key can be asked again once the trial is over.
   */
  ask(a: AskInput): { state: AskState; id?: number; answer?: string } {
    if (!this.live) return { state: "off" };
    const known = this.one<QuestionRow>('SELECT * FROM f_notebook_questions WHERE "key" = ?', a.key);
    if (known && !(known.state === "draft" && this.d.mode() !== "shadow")) return { state: known.state as AskState, id: known.id, ...(known.answer !== null ? { answer: known.answer } : {}) };
    const at = this.place(a.to);
    if (!at) {
      this.d.log.warn({ key: a.key }, "a question had nowhere to go: no teacher, no operations group");
      return { state: "off" };
    }
    if (known) this.set("DELETE FROM f_notebook_questions WHERE id = ?", known.id);
    const text: QuestionText = {
      question: bi(a.question), ...(a.why !== undefined ? { why: bi(a.why) } : {}), ...(a.options?.length ? { options: a.options } : {}), ...(a.meanwhile !== undefined ? { meanwhile: bi(a.meanwhile) } : {}),
    };
    const waiting = this.all<QuestionRow>("SELECT * FROM f_notebook_questions WHERE state IN ('queued', 'open') AND thread_id = ?", at.threadId);
    const twin = waiting.find((r) => likeness(toQuestion(r).text.question.vi, text.question.vi) >= 0.9);
    if (twin) return { state: twin.state as AskState, id: twin.id };
    const id = Number(
      this.d.db
        .prepare(
          `INSERT INTO f_notebook_questions ("key", to_kind, thread_id, thread_kind, person_id, class_id, text_json, on_answer_json, report_json, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
        )
        .run(
          a.key, at.toKind, at.threadId, at.threadKind, at.personId ?? null, a.classId ?? at.classId ?? null, JSON.stringify(text), a.onAnswer ? JSON.stringify(a.onAnswer) : null,
          a.reportTo ? JSON.stringify(a.reportTo) : null, this.now().toISOString(),
        ).lastInsertRowid,
    );
    return { state: "queued", id };
  }

  /** The question no longer matters (the fact came another way): it is never sent or followed up again. */
  cancel(key: string): boolean {
    return this.live && this.set(`UPDATE f_notebook_questions SET state = 'cancelled' WHERE "key" = ? AND state IN ('queued', 'open', 'draft')`, key) > 0;
  }

  questions(state: "queued" | "open"): Question[] {
    return this.live ? this.all<QuestionRow>("SELECT * FROM f_notebook_questions WHERE state = ? ORDER BY id", state).map(toQuestion) : [];
  }

  /** The class got its teacher group (or lost it) since the question was put: it goes, and is answered, where the teachers are now. */
  follow(q: Question): Question {
    const to = q.toKind === "class" && q.classId !== undefined ? this.d.classes.teacherGroupOf(q.classId) : undefined;
    if (!to?.ok || to.groupId === q.threadId) return q;
    this.set("UPDATE f_notebook_questions SET thread_id = ?, thread_kind = ? WHERE id = ?", to.groupId, to.threadKind, q.id);
    return { ...q, threadId: to.groupId, threadKind: to.threadKind };
  }

  /** The job sent (or drafted) something about these questions. */
  markAsked(ids: number[], state: "open" | "draft"): void {
    const at = this.now().toISOString();
    for (const id of ids) this.set("UPDATE f_notebook_questions SET state = ?, asked_at = ?, last_at = ? WHERE id = ? AND state = 'queued'", state, at, at, id);
  }
  markFollowedUp(ids: number[], step: 1 | 2 | "escalated"): void {
    const at = this.now().toISOString();
    for (const id of ids) {
      if (step === "escalated") this.set("UPDATE f_notebook_questions SET escalated_at = ?, last_at = ? WHERE id = ?", at, at, id);
      else this.set("UPDATE f_notebook_questions SET follow_ups = ?, last_at = ? WHERE id = ?", step, at, id);
    }
  }

  private mayAnswer(q: Question, personId: string): boolean {
    if (q.personId === personId || this.isManagement(personId)) return true;
    return q.toKind === "class" && q.classId !== undefined && this.classesOf(personId).includes(q.classId);
  }

  /**
   * The questions asked in this thread that still wait and that this person may answer, oldest first: the context in which
   * the conversation step recognises an answer without a code or a quote (it then calls `notebook.answer` with the id).
   */
  openQuestionsFor(threadId: string, personId: string): OpenQuestion[] {
    const ops = this.d.pinned().controlGroupId;
    return this.questions("open")
      .filter((q) => (q.threadId === threadId || (q.escalatedAt !== undefined && threadId === ops)) && this.mayAnswer(q, personId))
      .map((q) => ({
        id: q.id, question: q.text.question.vi, ...(q.text.why ? { why: q.text.why.vi } : {}), ...(q.text.options ? { options: q.text.options } : {}),
        ...(q.text.meanwhile ? { meanwhile: q.text.meanwhile.vi } : {}), ...(q.classId !== undefined ? { classId: q.classId } : {}), askedAt: q.askedAt ?? q.createdAt,
      }));
  }

  /**
   * Stores the answer (once), emits `notebook.answered` and runs the question's `onAnswer` as that person. The question
   * comes back, with the action's own reply when it gave one; undefined when it is not open or not this person's.
   */
  async answer(id: number, r: Requester, answer: string): Promise<{ question: Question; reply?: Bi } | undefined> {
    const row = this.live ? this.one<QuestionRow>("SELECT * FROM f_notebook_questions WHERE id = ?", id) : undefined;
    const text = answer.trim();
    if (!row || text === "") return undefined;
    const q = toQuestion(row);
    if (r.kind === "person" && !this.mayAnswer(q, r.zaloId)) return undefined;
    const by = r.kind === "person" ? r.zaloId : r.kind;
    if (this.set("UPDATE f_notebook_questions SET state = 'answered', answer = ?, answered_by = ?, answered_at = ? WHERE id = ? AND state = 'open'", text, by, this.now().toISOString(), id) === 0) return undefined;
    this.d.emit("notebook.answered", { questionId: id, key: q.key, answer: text, by, ...(q.classId !== undefined ? { classId: q.classId } : {}) });
    if (!q.onAnswer) return { question: q };
    const out = await this.d.run({ action: q.onAnswer.action, args: { ...q.onAnswer.args, answer: text }, requester: r, reason: `answer to question ${id}` });
    if (out.status !== "done") this.d.log.warn({ question: id, action: q.onAnswer.action, status: out.status }, "the action of an answered question did not run");
    return { question: q, ...(out.messageVi !== undefined ? { reply: { vi: out.messageVi, en: out.messageEn ?? out.messageVi } } : {}) };
  }

  // --- the store of memories ---------------------------------------------------------------------------------------------------

  /** Everything in force (not ended, not past its end), newest first. */
  memories(kind?: MemoryKind): Memory[] {
    if (!this.live) return [];
    const rows = this.all<MemoryRow>("SELECT * FROM f_notebook_memories WHERE ended_at IS NULL AND (until_at IS NULL OR until_at > ?) ORDER BY at DESC, id DESC", this.now().toISOString());
    return rows.filter((r) => kind === undefined || r.kind === kind).map(toMemory);
  }

  private keep(m: Omit<Memory, "id" | "at" | "familyOk"> & { familyOk?: boolean }, replaces: Memory[] = []): number {
    return this.d.db.transaction((): number => {
      const at = this.now().toISOString();
      const id = Number(
        this.d.db
          .prepare(
            `INSERT INTO f_notebook_memories (kind, class_id, person_id, student_id, thread_id, text, value_json, family_ok, by_id, by_role, at, until_at, source_thread)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            m.kind, m.classId ?? null, m.personId ?? null, m.studentId ?? null, m.threadId ?? null, tidy(m.text), m.value ? JSON.stringify(m.value) : null,
            m.familyOk === true ? 1 : 0, m.by, m.byRole, at, m.until?.toISOString() ?? null, m.sourceThread ?? null,
          ).lastInsertRowid,
      );
      for (const old of replaces) this.set("UPDATE f_notebook_memories SET ended_at = ?, ended_by = 'replaced', replaced_by = ? WHERE id = ?", at, id, old.id);
      return id;
    })();
  }

  private overrideOf(c: Change, classId: string | undefined): { had: boolean; before?: unknown } {
    const o = this.d.settings.overrides(c.scope).find((x) => x.path === c.path && x.classId === (classId ?? ""));
    return o === undefined ? { had: false } : { had: true, before: o.value };
  }

  /** Puts the settings of a memory back as they were, except one somebody changed since. */
  private revert(m: Memory): void {
    for (const s of m.value?.changes ?? []) {
      const present = this.overrideOf(s.change, m.classId);
      if (!present.had || JSON.stringify(present.before) !== JSON.stringify(s.change.value)) continue;
      if (s.had) this.d.settings.setOverride(s.change.scope, s.change.path, s.before, "notebook", `notebook ${m.id} undone`, m.classId);
      else this.d.settings.clearOverride(s.change.scope, s.change.path, m.classId);
    }
  }

  /** Ends a memory: its settings go back, and the rule it had replaced is in force again unless that one ran out meanwhile. */
  private end(m: Memory, by: string): void {
    this.d.db.transaction(() => {
      this.revert(m);
      const now = this.now().toISOString();
      this.set("UPDATE f_notebook_memories SET ended_at = ?, ended_by = ? WHERE id = ?", now, by, m.id);
      if (m.kind !== "rule") return;
      for (const r of this.all<MemoryRow>("SELECT * FROM f_notebook_memories WHERE replaced_by = ?", m.id)) {
        if (r.until_at === null || r.until_at > now) this.set("UPDATE f_notebook_memories SET ended_at = NULL, ended_by = NULL, replaced_by = NULL WHERE id = ?", r.id);
        else this.revert(toMemory(r));
      }
    })();
  }

  /** Ends what ran out, putting settings back. */
  expire(): number {
    if (!this.live) return 0;
    const rows = this.all<MemoryRow>("SELECT * FROM f_notebook_memories WHERE ended_at IS NULL AND until_at IS NOT NULL AND until_at <= ?", this.now().toISOString());
    for (const r of rows) this.end(toMemory(r), "expired");
    return rows.length;
  }

  /** The class a request is about: the one named, the group's, or the person's only one. */
  classFor(r: Requester, named?: string): string | undefined {
    if (named !== undefined || r.kind !== "person") return named;
    const g = this.d.directory.group(r.threadId);
    if (g?.classId !== undefined) return g.classId;
    const own = this.classesOf(r.zaloId);
    return own.length === 1 ? own[0] : undefined;
  }

  /** The one class with a child of this name, when nobody said which class; none when two have one. */
  private classWith(typed: string): string | undefined {
    const found = this.d.classes.list({ status: "active" }).filter((c) => this.student(c.id, typed) !== undefined);
    return found.length === 1 ? found[0]?.id : undefined;
  }

  /** The students of a class somebody said are called this at home ("Bin"), or on a site ("trên K12 là Lê Na"); `byStaff`: a colleague said so. */
  nicknamed(classId: string, typed: string, o: { byStaff?: boolean } = {}): string[] {
    const t = typed.normalize("NFC").trim().toLowerCase();
    return t === "" ? [] : [...new Set(this.memories("person").flatMap((m) => (m.value?.facet === "nickname" && m.studentId !== undefined && m.classId === classId && !(o.byStaff === true && m.byRole === "self") && m.text.toLowerCase().endsWith(`: ${t}`) ? [m.studentId] : [])))];
  }

  /**
   * The student a name or a remembered nickname stands for in a class; never a guess between two: a given name
   * only one child has is enough, but when a family's nickname ("Minh") is another child's real name, the full name is asked.
   */
  private student(classId: string, typed: string): { id: string; name: string } | undefined {
    const roster = this.d.students.list(classId);
    const t = bareStudentName(typed).toLowerCase();
    const nick = this.nicknamed(classId, t).map((studentId) => ({ studentId }));
    const named = roster.filter((r) => ` ${foldVi(r.name)}`.endsWith(` ${foldVi(t)}`));
    const meant = new Set([...named.map((r) => r.id), ...nick.map((m) => m.studentId)]);
    if (t !== "" && meant.size === 1) return roster.find((r) => meant.has(r.id));
    if (meant.size > 1) return undefined;
    const x = matchStudent(typed, roster.map((s) => ({ id: s.id, name: s.name })));
    if (x.id !== undefined && x.score >= 0.9) return roster.find((s) => s.id === x.id);
    // One letter wrong in a name only one child can be.
    const almost = almostNamed(t, roster);
    return almost.length === 1 ? almost[0] : undefined;
  }

  /** What to say when a name is no student of the class for sure: who it could be, or that the class has no list yet. */
  private whichStudent(classId: string, typed: string): Outcome {
    const roster = this.d.students.list(classId);
    if (roster.length === 0) return no(`Lớp ${classId} {{me}} chưa có danh sách học viên nên chưa biết “${typed}” là bạn nào ạ.`, `I have no student list for ${classId} yet, so I do not know who “${typed}” is.`, { why: `lớp ${classId} chưa có danh sách học viên`, need: "danh sách học viên hoặc bảng tính của lớp" });
    const r = resolveName(bareStudentName(typed), roster);
    const names = [...new Set((r.ok ? [r.student] : r.options).map((s) => s.name))];
    return names.length > 0
      ? no(`“${typed}” ở lớp ${classId} là bạn nào ạ: ${names.join(", ")}?`, `Which “${typed}” in ${classId} is it: ${names.join(", ")}?`, { why: "chưa chắc là bạn nào", need: "họ tên đầy đủ", facts: { candidates: names } })
      : no(`Danh sách lớp ${classId} chưa có bạn nào tên “${typed}” ạ.`, `The list of ${classId} has nobody called “${typed}”.`, { why: "danh sách lớp không có tên này", need: "họ tên đúng của bạn" });
  }

  // --- how to work --------------------------------------------------------------------------------------------------------------

  /** What nobody changes by talking to him: he says who does, and writes it down. */
  private notByTalk(r: Requester, text: string): Outcome | undefined {
    const stop = forbiddenIn(text);
    if (!stop) return undefined;
    this.note({ kind: "cannot-do", what: text, instead: "Không đổi, nói ai đổi được.", ...from(r) });
    return { ...no(`Cái này {{me}} không đổi theo lời nhắn được, ${stop.who.vi}. {{Me}} ghi lại rồi ạ.`, `I cannot change this from a message: ${stop.who.en}. I have written it down.`), noted: true };
  }

  /** "Từ giờ làm thế này nhé" when no setting does it: it goes on the problem list and changes nothing until a person approves it (`apply`). */
  wish(r: Requester, a: { text: string; classId?: string | undefined }): Outcome {
    const stop = this.notByTalk(r, a.text);
    if (stop) return stop;
    // His own way of working is not his to change: a person reads it on the notebook page and lets him follow it there.
    const kept = this.note({ kind: "rule", what: a.text, ...from(r), ...(a.classId !== undefined ? { classId: a.classId } : {}) });
    return { ok: true, noted: true, ...(kept ? { facts: { reportId: kept.id, applied: false, state: "đã ghi vào danh sách cho Trí xem, CHƯA đổi cách làm" } } : {}), reply: NOT_BY_HIMSELF };
  }

  /**
   * A setting of the allow-list changes because somebody said so. The management speaks for every class, a GV then a TA for their class. A newer
   * word replaces an older one of the same or a lower authority; against a higher one nothing changes and the reply says who set it. `left`: what
   * they said that the setting does not do; it is written down and said, never promised.
   */
  async adjust(r: Requester, a: { text: string; setting: string; value: string; left?: string; classId?: string | undefined; student?: string | undefined; until?: string | undefined; nonce: string }): Promise<Outcome> {
    const stop = this.notByTalk(r, a.text);
    if (stop) return stop;
    const now = this.now();
    const { by } = from(r);
    const here = r.kind === "person" ? { sourceThread: r.threadId } : {};
    const classId = this.classFor(r, a.classId);
    const role = this.authority(r, classId);
    if (role === "self") {
      if (classId !== undefined) return no(`Lớp ${classId} phải do giáo viên của lớp hoặc ban quản lý dặn {{me}} mới đổi được ạ.`, `Only the teachers of ${classId} or the management can have me change how I work there.`, { why: "người này không dạy lớp đó", keep: false });
      const mine = this.classesOf(by);
      return no(mine.length > 0 ? `Lớp nào ạ: ${mine.join(", ")}?` : "{{You}} nói lớp nào ạ?", mine.length > 0 ? `Which class: ${mine.join(", ")}?` : "Which class do you mean?", { why: "chưa rõ lớp nào", need: "lớp", facts: { candidates: mine } });
    }
    const wanted = a.until?.trim() ?? "";
    const until = wanted === "" ? undefined : endOf(wanted, now);
    if (wanted !== "" && until === undefined) return no("Đến hôm nào ạ?", "Until which day?", { why: `chưa rõ ngày “${wanted}”`, need: "ngày cuối" });
    const base = { kind: "rule" as const, text: a.text, by, byRole: role, ...here, ...(classId !== undefined ? { classId } : {}), ...(until ? { until } : {}) };
    if (a.setting === PAUSE_STUDENT) return this.pauseStudent(r, a, base, now);
    const item = ADJUSTABLE[a.setting];
    // "9h sáng chủ nhật" is not said of the evening message: it moved that one to 21:00 for every class (27/12).
    if (!item || ((item.from ?? "") >= "12:00" && onlyMorning(a.text))) return this.wish(r, { text: a.text, classId });
    if (item.oneClass === true && classId === undefined) return no("Lớp nào ạ?", "Which class?", { why: "chưa đổi gì: cái này đặt riêng từng lớp, mà trong text chưa có lớp", need: "gọi lại, trong text có lớp đang nói tới; không rõ lớp nào thì hỏi" });

    const scope: Bi = classId !== undefined ? { vi: `lớp ${classId}`, en: `class ${classId}` } : { vi: "mọi lớp", en: "every class" };
    const when: Bi = until === undefined ? { vi: "Từ giờ", en: "From now on" } : { vi: `Từ giờ đến hết ${lastDay(until)}`, en: `From now to the end of ${lastDay(until)}` };
    const built = item.build(a.value, (s) => this.d.settings.effective<Record<string, unknown>>(s, classId));
    if (!built.ok) return { ok: false, reply: built.reply, why: `“${a.value}” không đặt được cho cài đặt này`, need: built.reply.vi };
    if (item.who === "management" && role !== "management") return no(`Việc này (${item.label.vi}) thì ban quản lý dặn {{me}} mới đổi được ạ.`, `${item.label.en}: only the management can have me change it.`, { why: "việc này ban quản lý quyết" });

    const rivals = this.memories("rule").filter((m) => m.personId === undefined && (m.classId === classId || m.classId === undefined) && m.value?.setting === a.setting);
    const above = rivals.find((m) => RANK[m.byRole] > RANK[role]);
    if (above) return this.toldBefore({ by: above.by, at: above.at, text: above.text }, above.byRole);
    const replaced = rivals.filter((m) => m.classId === classId);

    const changes: Stored[] = built.changes.map((change) => ({ change, ...this.overrideOf(change, classId) }));
    // An override nobody told Vinh about was set on the dashboard, by the management.
    if (role !== "management" && replaced.length === 0 && changes.some((p) => p.had)) {
      return no("Cái này ban quản lý đã đặt riêng cho lớp trên Bảng điều khiển, nên {{me}} chưa đổi. {{You}} có muốn {{me}} hỏi lại không?", "The management set this for the class on the dashboard, so I have not changed it. Shall I ask them?", { why: "ban quản lý đã đặt riêng", need: "ý của ban quản lý" });
    }
    const id = this.d.db.transaction((): number => {
      for (const c of built.changes) this.d.settings.setOverride(c.scope, c.path, c.value, by, "notebook.adjust", classId);
      return this.keep({ ...base, value: { setting: a.setting, changes } }, replaced);
    })();
    const what = `${item.label.vi.charAt(0).toLocaleLowerCase("vi")}${item.label.vi.slice(1)}`;
    const person = item.person === true && a.value !== "" ? this.called(a.value, "management") : undefined;
    const said: Bi = person === undefined ? built.said : { vi: `chỉ nhắn riêng ${person.vi}`, en: `only ${person.en}, in private` };
    const left = a.left?.trim() ?? "";
    if (left !== "") this.note({ kind: "rule", what: `${item.label.vi}: ${left}`, ...from(r), ...(classId !== undefined ? { classId } : {}) });
    return {
      ok: true, id,
      ...(left === "" ? {} : { facts: { missing: `“${left}”: CHƯA làm được, đã ghi cho Trí xem. Nói rõ với họ là phần này chưa có, đừng hứa` } }),
      reply: {
        vi: `${when.vi}, ${scope.vi}, {{me}} ${what}: ${said.vi}.${left === "" ? "" : ` Riêng “${left}” thì {{me}} chưa làm được, {{me}} ghi lại cho Trí xem rồi ạ.`}`,
        en: `${when.en}, ${scope.en}, ${item.label.en}: ${said.en}.${left === "" ? "" : ` “${left}” is not possible yet; I have written it down for Tri.`}`,
      },
    };
  }

  /** Somebody whose word weighs more said otherwise: nothing changes, and he offers to ask them. */
  private toldBefore(said: { by: string; at: Date; text: string }, role: Authority): Outcome {
    const who = this.called(said.by, role);
    return no(
      `Cái này ${who.vi} đã dặn {{me}} từ ${dayMonth(said.at)}: “${said.text}”, nên {{me}} chưa đổi. {{You}} có muốn {{me}} hỏi lại ${who.vi} không?`,
      `${who.en} told me on ${dayMonth(said.at)}: “${said.text}”, so I have not changed it. Shall I ask ${who.en}?`,
      { why: `${who.vi} đã dặn khác`, need: `ý của ${who.vi}`, facts: { already: said.text } },
    );
  }

  private async pauseStudent(r: Requester, a: { student?: string | undefined; nonce: string }, base: Omit<Memory, "id" | "at" | "familyOk">, now: Date): Promise<Outcome> {
    const classId = base.classId;
    if (classId === undefined || a.student === undefined) return no("Bạn nào, lớp nào ạ?", "Which student, in which class?", { why: "chưa rõ bạn nào", need: "tên học viên và lớp" });
    const s = this.student(classId, a.student);
    if (!s) return this.whichStudent(classId, a.student);
    const last = new Date((base.until ?? startOfDay(now, 8 - vnParts(now).weekday)).getTime() - MIN);
    const out = await this.d.run({ action: "student.pause", args: { classId, student: s.name, until: `${dayMonth(last)}/${vnParts(last).y}`, nonce: a.nonce }, requester: r, reason: "notebook.adjust" });
    const pause = this.d.families.pausedUntil(s.id);
    if (out.status !== "done" || pause === undefined) return { ok: false, why: "chưa tạm dừng được", reply: { vi: out.messageVi ?? "{{Me}} chưa tạm dừng được.", en: out.messageEn ?? "I could not pause it." } };
    const id = this.keep({ ...base, until: pause, value: { setting: PAUSE_STUDENT, pausedStudent: { classId, name: s.name } } });
    return { ok: true, id, reply: { vi: `{{Me}} không nhắc bài ${s.name} (lớp ${classId}) đến hết ${lastDay(pause)}.`, en: `I will not remind ${s.name} (${classId}) about homework until the end of ${lastDay(pause)}.` } };
  }

  /** When the next lesson of the class begins. */
  nextLesson(classId: string | undefined): Date | undefined {
    if (classId === undefined) return undefined;
    const now = this.now();
    return this.d.calendar.list(classId, now, new Date(now.getTime() + 21 * DAY), { status: ["planned"] }).find((s) => s.startAt.getTime() > now.getTime())?.startAt;
  }

  // --- people and corrections ----------------------------------------------------------------------------------------------------

  /**
   * One thing about a person that helps Vinh recognise or address them. Names, classes, teachers, scores and attendance stay
   * in their own tables and are never copied. Nothing about money, health, family matters or opinions of a child. `about`: the colleague a form of address is for. From a
   * family only: how to address them, whose parent they are and their own child's nickname.
   */
  remember(r: Requester, a: { about?: string | undefined; facet: Facet; value: string; student?: string | undefined; classId?: string | undefined; until?: string | undefined }): Outcome {
    if (r.kind !== "person") return no("Việc này chỉ làm qua Zalo.", "This can only be done on Zalo.");
    const value = tidy(a.value);
    const child = this.d.families.childOf(r.threadId);
    const family = !this.isStaff(r.zaloId);
    if (value === "" || value.length > 300 || isPrivate(value)) return no("Chuyện này {{me}} xin phép không ghi lại ạ.", "I would rather not write this down.", { why: "chuyện riêng tư, không ghi", keep: false });
    if (family && !(child !== undefined && ["address", "parent", "nickname"].includes(a.facet))) return no("Cái này {{me}} chưa ghi được ạ.", "I cannot keep this one.", { why: "gia đình không ghi được điều này", keep: false });
    const said = { by: r.zaloId, sourceThread: r.threadId };

    if (a.facet === "address" && (value.length > 20 || !/^\p{L}+(?: \p{L}+){0,3}$/u.test(value))) return no("{{You}} muốn {{me}} gọi ngắn là gì ạ?", "What short form of address would you like?", { why: "cách gọi này dài quá hoặc có ký tự lạ", need: "cách gọi ngắn như “chị Hoa”" });
    if (a.facet === "address" && !family) {
      try {
        return { ok: true, silent: true, id: this.callThem(a.about ?? r.zaloId, value, r.zaloId, r.threadId), reply: { vi: "{{Me}} nhớ rồi ạ.", en: "Noted." } };
      } catch {
        return no("Cách gọi này {{me}} chưa dùng được, {{you}} cho {{me}} cách khác nhé.", "I cannot use that form of address; please give me another.", { why: "cách gọi này không dùng được", need: "cách gọi khác" });
      }
    }
    if (family && child !== undefined && a.facet !== "nickname") {
      // About the one who writes from this group.
      const old = this.memories("person").filter((m) => m.personId === r.zaloId && m.value?.facet === a.facet && m.sourceThread === r.threadId);
      const id = this.keep({ kind: "person", personId: r.zaloId, studentId: child.studentId, text: a.facet === "address" ? `Gọi là: ${value}` : `Phụ huynh: ${value}`, value: { facet: a.facet }, byRole: "self", familyOk: true, ...said }, old);
      return { ok: true, silent: true, id, reply: { vi: "{{Me}} nhớ rồi ạ.", en: "Noted." } };
    }

    const classId = family ? child?.classId : (this.classFor(r, a.classId) ?? (a.student === undefined ? undefined : this.classWith(a.student)));
    if (classId === undefined) return no("Bạn này học lớp nào ạ?", "Which class is this student in?", { why: "chưa rõ lớp", need: "lớp của bạn" });
    const role = this.authority(r, classId);
    if (!family && role === "self") return no(`Chuyện của học viên lớp ${classId} thì {{me}} chỉ ghi theo lời giáo viên của lớp hoặc ban quản lý ạ.`, `About students of ${classId} I only take notes from the class's teachers or the management.`, { why: "người này không dạy lớp đó", keep: false });
    const studentId = family ? child?.studentId : a.student === undefined ? undefined : this.student(classId, a.student)?.id;
    if (studentId === undefined) return a.student === undefined ? no(`Bạn nào ở lớp ${classId} ạ?`, `Which student of ${classId}?`, { why: "chưa rõ bạn nào", need: "tên học viên" }) : this.whichStudent(classId, a.student);
    const now = this.now();
    const until = a.facet !== "away" ? undefined : a.until !== undefined ? endOf(a.until, now) : startOfDay(now, 3);
    if (a.facet === "away" && (until === undefined || until.getTime() > now.getTime() + 60 * DAY)) return no("Bạn nghỉ đến hôm nào ạ?", "Until which day is the student away?", { why: "chưa rõ ngày đi học lại, hoặc xa hơn 60 ngày", need: "ngày cuối bạn nghỉ" });
    if (a.facet === "nickname" && value.length > 30) return no("Tên này dài quá ạ, ở nhà bạn được gọi ngắn là gì ạ?", "That nickname is too long; what are they called for short?", { why: "tên ở nhà dài quá", need: "tên gọi ngắn" });
    // An absence is kept as the day only, never why.
    const text = a.facet === "nickname" ? `Tên ở nhà: ${value}` : a.facet === "parent" ? `Phụ huynh: ${value}` : until ? `Nghỉ đến hết ${lastDay(until)}` : value;
    const old = this.memories("person").filter((m) => m.studentId === studentId && m.personId === undefined && m.value?.facet === a.facet && (a.facet !== "other" || likeness(m.text, text) >= SAME));
    const above = a.facet === "away" ? undefined : old.find((m) => RANK[m.byRole] > RANK[role]);
    if (above) return this.toldBefore({ by: above.by, at: above.at, text: above.text }, above.byRole);
    // Staff remarks about a child or a parent never reach the family; a nickname and an absence are theirs anyway.
    const familyOk = family || a.facet === "nickname" || a.facet === "away";
    const id = this.keep({ kind: "person", studentId, classId, text, value: { facet: a.facet }, byRole: role, familyOk, ...(until ? { until } : {}), ...said }, old);
    return { ok: true, id, silent: a.facet === "nickname" || family, reply: { vi: "{{Me}} nhớ rồi ạ.", en: "Noted." } };
  }

  /** A correction: written down for a person to fix. He heeds it in the talk he is in (it is in front of him), and nowhere else. */
  corrected(r: Requester, a: { text: string; classId?: string | undefined }): Outcome {
    const classId = a.classId ?? (r.kind === "person" ? this.d.directory.group(r.threadId)?.classId : undefined);
    const kept = this.note({ kind: "wrong-answer", what: a.text, ...from(r), ...(classId !== undefined ? { classId } : {}) });
    return { ok: true, noted: true, ...(kept ? { facts: { reportId: kept.id, state: "đã ghi vào danh sách cho Trí sửa; chỉ làm đúng ý này trong cuộc nói chuyện đang diễn ra" } } : {}), reply: { vi: "{{Me}} hiểu rồi ạ, {{me}} ghi lại để Trí sửa cho {{me}}.", en: "Understood. I have written it down for Tri to fix." } };
  }

  // --- facts ----------------------------------------------------------------------------------------------------------------------

  /** The facts this person may hear (of `all`: those in force): the management and chuyên môn every one, a teacher those of their classes, of their levels and of the whole centre. */
  factsFor(r: Requester, all: Fact[] = this.live ? this.d.notes.active(this.now()) : []): Fact[] {
    if (r.kind !== "person" || this.d.directory.rolesOf(r.zaloId).some((x) => ["admin", "bql", "chuyen_mon"].includes(x.role))) return all;
    const mine = this.classesOf(r.zaloId);
    return all.filter((n) => (n.scope.classId !== undefined ? mine.includes(n.scope.classId) : n.scope.level === undefined || mine.some((c) => this.d.classes.view(c).level === n.scope.level)));
  }

  /**
   * Those of them that may be said where this person asks. A group is read by others too: in one that is not the management's, what only colleagues
   * may hear of another class or level stays out, and where a family reads along everything internal.
   */
  factsHere(r: Requester, all?: Fact[]): Fact[] {
    const facts = this.factsFor(r, all);
    const group = r.kind === "person" ? this.d.directory.group(r.threadId) : null;
    if (!group) return facts;
    const pin = this.d.pinned();
    const managers = group.zaloId === pin.controlGroupId || group.zaloId === pin.testGroupId;
    const own = (n: Fact): boolean => (n.scope.classId !== undefined ? n.scope.classId === group.classId : n.scope.level === undefined || (group.classId !== undefined && n.scope.level === this.d.classes.view(group.classId).level));
    return facts.filter((n) => n.audience === "family" || (!this.isFamilyThread(group.zaloId) && (managers || own(n))));
  }

  /** The facts any family of this class may be told, its own first, the newest first: never one about fees, refunds, staff or complaints, nor one that names a student. */
  factsForFamily(classId: string): Fact[] {
    if (!this.live) return [];
    const near = (n: Fact): number => (n.scope.classId !== undefined ? 0 : n.scope.level !== undefined ? 1 : 2);
    // Read again from the words, whatever is stored: such a fact is never told to a family.
    return this.d.notes.inScope({ classId, audience: "family", at: this.now() }).filter((n) => audienceFor(n.text) === "family" && !this.d.students.namedIn(n.text)).sort((a, b) => near(a) - near(b) || b.id - a.id);
  }

  /**
   * Keeps what is so at the centre, for a level or for a class, in place of what it makes untrue (`replaces`). The management speaks for every
   * class and may have it told to families; chuyên môn for colleagues only; a teacher for their own class, and colleagues only.
   */
  saveFact(r: Requester, a: { text: string; scope: NoteScope; internal: boolean; until?: Date | undefined; replaces: readonly number[] }): Outcome {
    const text = tidy(a.text);
    const { by } = from(r);
    const rank = this.weighs(by, a.scope);
    if (rank === 0) {
      return a.scope.classId === undefined
        ? no("Chuyện chung của trung tâm thì ban quản lý dặn {{me}} mới ghi nhớ được ạ. Nếu chỉ là chuyện của một lớp thì lớp nào ạ?", "What is so for the whole centre is for the management to tell me. If it is about one class, which one?", { why: "chuyện chung do ban quản lý dặn", need: "ban quản lý dặn, hoặc nói rõ lớp nào nếu là chuyện của một lớp" })
        : no(`Chuyện của lớp ${a.scope.classId} thì giáo viên của lớp hoặc ban quản lý dặn {{me}} mới ghi nhớ được ạ.`, `About ${a.scope.classId} I take the word of its teachers or the management.`, { why: "người này không dạy lớp đó" });
    }
    const old = a.replaces.flatMap((id) => this.d.notes.get(id) ?? []).filter((n) => n.forgottenAt === undefined && covers(a.scope, n.scope));
    const above = old.find((n) => n.by !== by && this.weighs(n.by, n.scope) > rank);
    if (above) return this.toldBefore({ by: above.by, at: above.createdAt, text: above.text }, this.isManagement(above.by) ? "management" : "gv");
    // What names a student ("bạn Bảo Châu nghỉ hẳn rồi") is not for the other families.
    const who = audienceOf(text, { internal: a.internal || rank < RANK.management || this.d.students.namedIn(text) });
    const n = this.d.notes.add({ text, scope: a.scope, audience: who.audience, expiresAt: a.until, by, replaces: old.map((x) => x.id) });
    const [scope, heard, until] = [scopeText(n.scope), audienceText(n.audience, who.forced), untilText(n.expiresAt)];
    const before = old.filter((x) => x.text !== n.text).map((x) => `“${x.text}”`).join(", ");
    return {
      ok: true, id: n.id,
      reply: {
        vi: `Vâng, {{me}} nhớ rồi: “${n.text}”. Dùng cho ${scope.vi}, ${heard.vi}; ${until.vi}.${before === "" ? "" : ` Thay cho điều cũ: ${before}.`}`,
        en: `Noted: “${n.text}”. For ${scope.en}, ${heard.en}; ${until.en}.${before === "" ? "" : ` It takes the place of ${before}.`}`,
      },
    };
  }

  /** A person lets him follow an instruction from the list, in their words: from now on it is a rule he reads. */
  apply(r: Requester, id: number, text: string): boolean {
    const words = tidy(text).slice(0, 500);
    const n = this.live && words !== "" ? this.one<NoteRow>("SELECT * FROM f_notebook_notes WHERE id = ? AND status <> 'done'", id) : undefined;
    if (!n) return false;
    this.keep({ kind: "rule", text: words, by: r.kind === "person" ? r.zaloId : r.kind, byRole: "management", ...(n.class_id !== null ? { classId: n.class_id } : {}) });
    return this.set("UPDATE f_notebook_notes SET status = 'done' WHERE id = ?", id) > 0;
  }

  /**
   * What a colleague asked for that a tool could not do ("nhắc riêng An" with no group of An's known): one entry of the problem
   * list per tool, class and reason, with the last words said. Said again it counts; done within the hour it no longer does.
   */
  keepSaid(r: Requester, a: { action: string; words: string; classId?: string | undefined; why?: string | undefined }): { id: number; text: string } | undefined {
    const words = tidy(a.words).slice(0, 400);
    if (!this.live || r.kind !== "person" || !this.isStaff(r.zaloId) || words === "") return undefined;
    const text = `“${words}”${a.why ? ` (chưa làm được: ${a.why})` : ""}`;
    const kept = this.note({ kind: "tool", what: text, by: r.zaloId, threadId: r.threadId, ref: [a.action, a.classId ?? "", a.why ?? ""].join("|"), ...(a.classId !== undefined ? { classId: a.classId } : {}) });
    return kept && { id: kept.id, text };
  }

  /** The tool did it after all: what the same person said for it in the last hour is no problem. */
  settleSaid(r: Requester, action: string): void {
    if (!this.live || r.kind !== "person") return;
    const since = new Date(this.now().getTime() - HOUR).toISOString();
    this.set(
      `UPDATE f_notebook_notes SET times = MAX(times - 1, 1), status = CASE WHEN times > 1 THEN status ELSE 'done' END, comment = CASE WHEN times > 1 THEN comment ELSE 'Sau đó làm được.' END
       WHERE kind = 'tool' AND status = 'new' AND substr(ref, 1, ?) = ? AND last_at >= ? AND id IN (SELECT note_id FROM f_notebook_note_people WHERE person_id = ?)`,
      action.length + 1, `${action}|`, since, r.zaloId);
  }

  // --- reading back and dropping -------------------------------------------------------------------------------------------------

  /** May this person see and drop the memory in chat: the management everything, a teacher what concerns their class, anyone what is about them. */
  concerns(r: Requester, m: Memory): boolean {
    if (this.authority(r) === "management") return true;
    if (r.kind !== "person") return false;
    if (m.by === r.zaloId || m.personId === r.zaloId) return true;
    return m.personId === undefined && m.classId !== undefined && this.authority(r, m.classId) !== "self";
  }

  /** How this person wants him to work, still waiting for a person to approve it; the management sees everybody's. */
  wishes(r: Requester): (Note & { by: string })[] {
    const said = new Map(this.live ? this.all<{ note_id: number; person_id: string }>("SELECT note_id, person_id FROM f_notebook_note_people ORDER BY at").map((x) => [x.note_id, x.person_id]) : []);
    return this.openNotes().filter((n) => n.kind === "rule").map((n) => ({ ...n, by: said.get(n.id) ?? "" })).filter((n) => this.authority(r) === "management" || (r.kind === "person" && n.by === r.zaloId));
  }

  /** What is kept that this person may change, as the small call reads it (told.ts): one line each, its number first (F fact, M memory, P wish), the closest to `text` first. */
  keptFor(r: Requester, text: string): string[] {
    const words = contentWords(text);
    const near = (t: string): number => contentWords(t).filter((w) => words.includes(w)).length;
    const by = (id: string, role: Authority): string => (r.kind === "person" && id === r.zaloId ? "the one who speaks" : this.called(id, role).vi);
    const all = [
      ...this.factsFor(r).map((n) => ({ at: n.createdAt, says: n.text, line: `F${n.id}, said ${dayMonth(n.createdAt)} by ${by(n.by, "management")}: ${placed(n)}` })),
      ...this.memories().filter((m) => this.concerns(r, m)).map((m) => ({ at: m.at, says: this.line(m), line: `M${m.id}, said ${dayMonth(m.at)} by ${by(m.by, m.byRole)}: ${this.line(m)}` })),
      ...this.wishes(r).map((n) => ({ at: n.createdAt, says: n.what, line: `P${n.id}, a wish not in force yet, said ${dayMonth(n.createdAt)} by ${by(n.by, "gv")}: ${n.what}` })),
    ].map((x) => ({ ...x, near: near(x.says) })).sort((a, b) => b.near - a.near || b.at.getTime() - a.at.getTime());
    let used = 0;
    return all.slice(0, KEPT_LINES).filter((x) => (used += x.line.length) <= KEPT_CHARS).map((x) => x.line);
  }

  /**
   * Drops what somebody no longer wants kept, by its number in `keptFor`: a fact, a memory (its settings go back), a wish that waits. For who said it, who it is
   * about, or somebody whose word weighs as much.
   */
  drop(r: Requester, ids: readonly string[]): Outcome {
    const { by } = from(r);
    const gone: string[] = [];
    let back = false;
    let refused: Outcome | undefined;
    const keeps = (said: string, role: Authority): void => {
      const who = this.called(said, role);
      refused = no(`Cái này ${who.vi} dặn {{me}}, nên {{me}} chưa bỏ. {{You}} có muốn {{me}} hỏi lại ${who.vi} không?`, `${who.en} told me this, so I keep it. Shall I ask ${who.en}?`, { why: `${who.vi} dặn điều này`, need: `ý của ${who.vi}` });
    };
    for (const id of new Set(ids.map((x) => x.trim().toUpperCase()))) {
      const number = Number(id.slice(1));
      const fact = id.startsWith("F") ? this.factsFor(r).find((x) => x.id === number) : undefined;
      const memory = id.startsWith("M") ? this.memories().find((x) => x.id === number && this.concerns(r, x)) : undefined;
      const wish = id.startsWith("P") ? this.wishes(r).find((x) => x.id === number) : undefined;
      if (fact) {
        const rank = this.weighs(by, fact.scope);
        if (fact.by !== by && (rank === 0 || rank < this.weighs(fact.by, fact.scope))) keeps(fact.by, this.isManagement(fact.by) ? "management" : "gv");
        else if (this.d.notes.forget(fact.id, by)) gone.push(fact.text);
      }
      if (memory) {
        if (memory.by !== by && memory.personId !== by && RANK[this.authority(r, memory.classId)] < RANK[memory.byRole]) {
          keeps(memory.by, memory.byRole);
          continue;
        }
        this.resume(r, memory);
        this.end(memory, by);
        back ||= memory.value?.changes !== undefined;
        gone.push(memory.text);
      }
      if (wish && this.decide(wish.id, { status: "done", comment: "Người dặn bảo thôi.", tell: false })) gone.push(wish.what);
    }
    if (gone.length === 0) return refused ?? no("Điều này không nằm trong những gì {{me}} ghi nhớ nên {{me}} chưa bỏ được ạ.", "This is not among what I keep, so I could not drop it.", { why: "không có điều nào khớp trong những gì em đang nhớ", need: "họ bảo thôi nhắc một việc thì gọi công cụ ghi việc đó đã xong hay cho nghỉ nhắc (open_skill homework hay messages nếu chưa thấy); không có thì nói thật là chưa dừng được", keep: false });
    const list = gone.map((x) => `“${x}”`).join(", ");
    return { ok: true, reply: { vi: `{{Me}} bỏ rồi: ${list}.${back ? " Cài đặt về như trước." : ""}`, en: `Dropped: ${list}.${back ? " The setting is as before." : ""}` } };
  }

  /** A student whose reminders a memory held back is reminded again. */
  private resume(r: Requester, m: Memory): void {
    const p = m.value?.pausedStudent;
    if (!p) return;
    this.d.run({ action: "student.resume", args: { classId: p.classId, student: p.name, nonce: `notebook-${m.id}` }, requester: r, reason: "notebook.drop" })
      .catch((err: unknown) => this.d.log.warn({ err: err instanceof Error ? err.message : String(err) }, "a student's reminders could not be resumed"));
  }

  /** Corrects the words of a memory (the dashboard). A setting keeps its value: only the words change. */
  reword(id: number, text: string): boolean {
    const t = tidy(text).slice(0, 500);
    return t !== "" && this.live && this.set("UPDATE f_notebook_memories SET text = ? WHERE id = ? AND ended_at IS NULL", t, id) > 0;
  }

  /** One memory in words, with whose it is and until when. */
  line(m: Memory): string {
    const who = m.studentId !== undefined ? this.d.students.get(m.studentId)?.name : undefined;
    const scope = [who, m.classId !== undefined ? `lớp ${m.classId}` : undefined].filter((x) => x !== undefined && x !== "").join(", ");
    return `${scope !== "" ? `${scope}: ` : ""}${m.text}${m.until && m.value?.facet !== "away" ? ` (đến hết ${lastDay(m.until)})` : ""}`;
  }

  /**
   * The few things he remembers that matter now, within `MEMORY_BUDGET` characters: context for the conversation step and for composed messages.
   * What is about the person or the class, or shares words with what was written, comes first, then the newest. With `facts` also what is so at the
   * centre, its levels and classes. A family thread gets only what is known of that child (and of that parent, from that thread) that a family may
   * hear, the rules marked for families and the facts any family may be told; a staff remark never. `more`: how much is left out.
   */
  memoryFor(q: MemoryQuery): { entries: Remembered[]; more: number } {
    const family = q.threadId !== undefined ? this.isFamilyThread(q.threadId) : q.audience !== "staff";
    const group = q.threadId === undefined ? null : this.d.directory.group(q.threadId);
    const child = q.threadId === undefined ? undefined : this.d.families.childOf(q.threadId)?.studentId;
    // In a family's group its own class, whatever the caller says.
    const classId = family && group ? group.classId : (q.classId ?? group?.classId);
    // Colleagues speak of other classes too: a class the message names brings its notes along.
    const named = new Set([...classesIn(q.text ?? ""), ...this.d.classes.oneToOnesIn(q.text ?? "")]);
    const words = contentWords(q.text ?? "");
    const near = (t: string): number => Math.min(2, contentWords(t).filter((w) => words.includes(w)).length);
    const manages = q.personId !== undefined && this.d.directory.rolesOf(q.personId).some((r) => ["bql", "admin", "owner"].includes(r.role) && r.classId === undefined);
    const weight = (m: Memory): number => {
      if (family) {
        if (!m.familyOk) return 0;
        if (m.kind === "person") return m.studentId !== undefined && m.studentId === child && (m.personId === undefined || (m.personId === q.personId && m.sourceThread === q.threadId)) ? 4 : 0;
        return m.kind !== "rule" || m.personId !== undefined ? 0 : m.classId === undefined ? 1 : m.classId === classId ? 2 : 0;
      }
      // How a colleague is called stands in the situation already, and what is a setting is done by the code: neither is worth a line in every talk.
      if (m.value?.facet === "address" || m.value?.setting !== undefined) return 0;
      if (m.personId !== undefined) return m.personId === q.personId ? 4 : 0;
      if (m.classId === undefined) return 1;
      // How another class works may be told to any colleague; what is noted about its people only to the management.
      if (named.has(m.classId) && (m.kind !== "person" || manages)) return 3;
      return m.classId !== classId ? 0 : m.kind === "person" ? 2 : 3;
    };
    const levels = new Set([...named, ...(classId === undefined ? [] : [classId])].map((c) => this.d.classes.view(c).level));
    const bearing = (n: Fact): number => (n.scope.classId !== undefined ? (named.has(n.scope.classId) || n.scope.classId === classId ? 3 : 0) : n.scope.level === undefined ? 1 : [...levels].includes(n.scope.level as never) ? 2 : 0);
    const facts = q.facts !== true ? [] : family ? (classId === undefined ? [] : this.factsForFamily(classId)) : this.factsHere({ kind: "person", zaloId: q.personId ?? "", threadId: q.threadId ?? "" });
    const all = [
      ...this.memories().map((m) => ({ kind: m.kind, at: m.at, w: weight(m), text: this.line(m) })).filter((x) => x.w > 0),
      ...facts.map((n) => ({ kind: "fact" as const, at: n.createdAt, w: bearing(n), text: factLine(n) })),
    ].map((x) => ({ ...x, near: near(x.text) }));
    // A fact about another class or level goes along when it speaks of the same thing.
    const ranked = all.filter((x) => x.w > 0 || x.near === 2).sort((a, b) => b.w + b.near - a.w - a.near || b.at.getTime() - a.at.getTime());
    let used = 0;
    const chosen = ranked.filter((x) => {
      const fits = used + x.text.length + 3 <= MEMORY_BUDGET;
      if (fits) used += x.text.length + 3;
      return fits;
    });
    // Always in the order they were said, so that the same choice reads the same.
    return { entries: chosen.sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ kind, text }) => ({ kind, text })), more: all.length - chosen.length };
  }

  /** The conversation step reads the answers wherever the account speaks; the feature's own observer only elsewhere (set by `port`). */
  conversationReads = false;

  /**
   * What the conversation step reads, as plain lines (a question with the number `notebook.answer` takes). A pack that gives it to the conversation
   * lets that step recognise every answer, tagged or not, so the feature's own observer then stays out of the threads the account speaks in
   * (`pipeline.replyKinds`).
   */
  port(): NotebookPort {
    this.conversationReads = true;
    return {
      openQuestionsFor: (threadId, personId) =>
        this.openQuestionsFor(threadId, personId).map((q) => `Câu số ${q.id}, hỏi ${dayMonth(q.askedAt)}: ${q.question}${q.why !== undefined ? ` (${q.why})` : ""}${q.options ? ` Chọn: ${q.options.join(" / ")}.` : ""}${q.meanwhile !== undefined ? ` Trong lúc chờ: ${q.meanwhile}` : ""}`),
      standingNotesFor: (who) => {
        const { entries, more } = this.memoryFor({ ...who, facts: true });
        return [...entries.map((e) => e.text), ...(more > 0 ? [`(Em còn nhớ ${more} điều nữa: mở phần memory để xem.)`] : []), ...this.overtaken(who)];
      },
      familyNotesFor: (who) => this.memoryFor(who).entries.filter((e) => e.kind === "person").map((e) => e.text),
      familyRulesFor: (classId) => this.rulesForFamilyText(classId),
      noteDown: ({ text, personId, ...where }) => void (text.trim() !== "" && this.note({ kind: "idea", what: text, by: personId, ...where })),
    };
  }

  /**
   * What the chat he reads (from `since` on) may still say and no longer holds: a fact or a memory dropped, a wish decided, on the dashboard or in
   * another chat. A fact where it may be heard; the others where they were said.
   */
  private overtaken(who: { threadId: string; personId?: string; since?: Date }): string[] {
    if (!this.live || who.since === undefined) return [];
    const since = who.since.toISOString();
    const named = (t: string): string => `“${t.length <= OVERTAKEN.chars ? t : `${t.slice(0, OVERTAKEN.chars)}…`}”`;
    const dropped = [
      ...this.factsHere({ kind: "person", zaloId: who.personId ?? "", threadId: who.threadId }, this.d.notes.forgotten(who.since)).map((n) => n.text),
      ...this.all<MemoryRow>("SELECT * FROM f_notebook_memories WHERE ended_at >= ? AND ended_by NOT IN ('replaced', 'expired') AND source_thread = ? ORDER BY ended_at, id", since, who.threadId).map((m) => this.line(toMemory(m))),
    ];
    const decided = this.all<NoteRow>(
      "SELECT * FROM f_notebook_notes WHERE kind = 'rule' AND status = 'done' AND comment <> '' AND last_at >= ? AND id IN (SELECT note_id FROM f_notebook_note_people WHERE thread_id = ?) ORDER BY id", since, who.threadId);
    return [
      ...dropped.map((t) => `ĐÃ BỎ, đừng dùng nữa dù đoạn chat còn ghi: ${named(t)}`),
      ...decided.map((n) => `ĐÃ CÓ TRẢ LỜI, không còn chờ Trí duyệt, việc ${named(n.what)}: ${n.comment}`),
    ].slice(-OVERTAKEN.lines);
  }

  /** The staff's rules for a text a family will read: nobody's name, link or number goes with them, so none can be repeated. */
  rulesForFamilyText(classId?: string): string[] {
    const rules = this.memoryFor({ audience: "staff", ...(classId === undefined ? {} : { classId }) }).entries.filter((e) => e.kind === "rule");
    const names = rules.length > 0 ? this.knownNames() : [];
    return rules.map((r) => scrub(r.text, names));
  }

  // --- writing down what could not be done ---------------------------------------------------------------------------------------

  /**
   * Writes down what Vinh could not do or got wrong. The same wish again (open entry, nearly the same words) only counts.
   * From a family's thread names are taken out and no message is quoted; from staff threads the last lines are kept.
   */
  note(n: NoteInput): { id: number; times: number } | undefined {
    if (!this.live) return undefined;
    const now = this.now().toISOString();
    const family = n.threadId !== undefined && this.isFamilyThread(n.threadId);
    const names = family ? this.knownNames() : [];
    const clean = (t: string): string => (family ? scrub(t, names) : t.normalize("NFC")).replace(/\s+/gu, " ").trim().slice(0, 600);
    const what = clean(n.what);
    if (what === "") return undefined;
    const twin = this.all<NoteRow>("SELECT * FROM f_notebook_notes WHERE status <> 'done'").find((r) => (n.ref !== undefined ? r.ref === n.ref : r.kind !== "tool" && likeness(r.what, what) >= SAME));
    if (twin) this.set("UPDATE f_notebook_notes SET times = times + 1, last_at = ?, what = ? WHERE id = ?", now, n.ref !== undefined ? what : twin.what, twin.id);
    const id =
      twin?.id ??
      Number(
        this.d.db
          .prepare("INSERT INTO f_notebook_notes (kind, what, instead, excerpt, class_id, ref, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(n.kind, what, clean(n.instead ?? ""), family || n.threadId === undefined ? "" : this.lastLines(n.threadId), n.classId ?? null, n.ref ?? "", now, now).lastInsertRowid,
      );
    if (n.by !== undefined && n.threadId !== undefined && !family) {
      this.set("INSERT INTO f_notebook_note_people (note_id, person_id, thread_id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at", id, n.by, n.threadId, now);
    }
    return { id, times: (twin?.times ?? 0) + 1 };
  }

  private lastLines(threadId: string): string {
    const rows = this.all<{ sender_name: string; direction: string; text: string }>(
      "SELECT sender_name, direction, text FROM messages WHERE thread_id = ? AND kind = 'message' AND text IS NOT NULL ORDER BY at DESC, id DESC LIMIT 4", threadId);
    return rows.reverse().map((m) => `${m.direction === "in" ? m.sender_name || "?" : "Vinh"}: ${m.text.replace(/\s+/gu, " ").slice(0, 160)}`).join("\n");
  }

  /** The entries not done yet: new ones first, then the most asked for, then the newest. */
  openNotes(): Note[] {
    return this.live ? this.all<NoteRow>("SELECT * FROM f_notebook_notes WHERE status <> 'done' ORDER BY status = 'new' DESC, times DESC, last_at DESC").map(toNote) : [];
  }

  /** The admin's decision on an entry. With `tell`, everyone who asked from a staff place hears once that it works now;
   * not for a failed request, whose words are the last person's own. */
  decide(id: number, o: { status: "new" | "doing" | "done"; comment: string; tell: boolean }): boolean {
    if (!this.live || this.set("UPDATE f_notebook_notes SET status = ?, comment = ? WHERE id = ?", o.status, o.comment.trim().slice(0, 1000), id) === 0) return false;
    if (o.status === "done" && o.tell) this.set("UPDATE f_notebook_note_people SET tell = 'due' WHERE note_id = ? AND tell = '' AND note_id NOT IN (SELECT id FROM f_notebook_notes WHERE kind = 'tool')", id);
    return true;
  }

  dueToTell(): { noteId: number; what: string; personId: string; threadId: string }[] {
    if (!this.live) return [];
    return this.all<{ note_id: number; what: string; person_id: string; thread_id: string }>(
      "SELECT p.note_id, n.what, p.person_id, p.thread_id FROM f_notebook_note_people p JOIN f_notebook_notes n ON n.id = p.note_id WHERE p.tell = 'due' ORDER BY p.note_id",
    ).map((r) => ({ noteId: r.note_id, what: r.what, personId: r.person_id, threadId: r.thread_id }));
  }

  markTold(noteId: number, personId: string): void {
    this.set("UPDATE f_notebook_note_people SET tell = 'told' WHERE note_id = ? AND person_id = ?", noteId, personId);
  }

  /** The open entries as plain text for the builder: no names, ids, links or quoted messages. */
  copyText(): string {
    const names = this.live ? this.knownNames() : [];
    return this.openNotes()
      .map((n, i) =>
        [
          `${i + 1}. [${NOTE_NAMES[n.kind].vi}${n.times > 1 ? `, ${n.times} lần` : ""}, ${dayMonth(n.createdAt)}] ${scrub(n.what, names)}`,
          ...(n.instead !== "" ? [`   Vinh đã: ${scrub(n.instead, names)}`] : []),
          ...(n.comment !== "" ? [`   Ghi chú: ${scrub(n.comment, names)}`] : []),
        ].join("\n"),
      )
      .join("\n");
  }
}
