# Phase 1: Rhythm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every scheduled step of a class's week (timetable, Zoom link and lesson report watch, weekly plan with the teacher's approval, Saturday and new-class reminders, Tuesday meetings, morning digest lines) happens on time from data the bot keeps, as a set of `shadow`-first features in the Linglot pack.

**Architecture:** A shared domain layer in the pack (`packs/linglot/src/domain/`, tables `p_linglot_*`) holds classes, timetables, sessions, weeks, assignments, staff, lapse facts and sheet writes, exposed to features as pack services (`ctx.pack`). Six new features (`classes-timetable`, `staff`, `teacher-watch`, `weekly-plan`, `reminders`, `meetings`) plus additions to `control-room` read and write only through those services; every time-relative step runs from a once-a-minute `tick` job that consults a per-feature step ledger, so a restart or a timetable change never runs a step twice or at a stale time. Every outward effect (Zalo send, approval, sheet write) passes the mode of the feature that causes it. No change under `packages/`.

**Tech Stack:** As Phase 0 (Node 24.24.0, TypeScript 6.0.3 strict ESM, better-sqlite3, zod 4.6, croner, vitest 5.1). Google Sheets through the REST API with plain `fetch` (as `GoogleSheetRoster` does). No new dependency.

**Spec:** [`docs/design/2026-12-18-feature-architecture.md`](../design/2026-12-18-feature-architecture.md) §1, §2, §3, §8–§11 (the Phase 1 spec; "§" below means this document unless marked). Also read [`2026-12-18-linglot-assistant-design.md`](../design/2026-12-18-linglot-assistant-design.md) §5 (process map, cited as "parent §5"), §6.6 and §6.12; [`2026-12-18-base-platform-design.md`](../design/2026-12-18-base-platform-design.md) §1 (foolproof), §4, §6; [`docs/reference/quy-che-chuyen-mon-linglot.md`](../reference/quy-che-chuyen-mon-linglot.md); `AGENTS.md` ("Adding a feature" is the layout every feature task follows).

## Global Constraints

- Code only under `packs/linglot/`, plus `apps/bot/src/simulation/` and `apps/bot/src/cli/simulate.ts` in Task 15. Nothing under `packages/`. A task that finds the core lacking stops, writes the gap into "Decisions made in this plan" → "Core gaps", and degrades instead.
- Every new feature: `defaultMode: "shadow"`; `weekly-plan` also `maxMode: "confirm"` (§3.3). No commit changes a running feature's mode or `control-room.broadcastTargets`.
- Shadow covers every outside effect (§1.5): Zalo sends and approvals (the platform drafts them) and Sheets writes (the sheets service drafts them, Task 3).
- Anything that teaches content in a main group (supplementary homework) is posted only after the class GV's explicit approval, in every mode (`requiresApproval`, §1.3, Điều 15).
- Bilingual: every template exists in `templates/<id>/vi/` and `templates/<id>/en/` with one shared `vi/<name>.sample.json`; alerts carry `titleEn`/`detailEn`; describe texts come as `describeVi` + `describeEn`; labelled settings carry `labelVi`/`labelEn`. Messages to main groups follow `language.family` (Vietnamese).
- Forgiving input, strict action: intents in Vietnamese and English on folded text, values cut with `cutOriginal`, `label`/`example`/`triggers` on every command, `guess` only on read-only `noConfirm` commands. Anything that changes data or sends goes through an approval preview.
- Prefer loss over a duplicate: every send has an idempotency key built from the step key (`<feature>:<step>:<classId>:<sessionId|isoWeek>`); a step missed past its window is reported as skipped, never run late.
- All times Asia/Ho_Chi_Minh through `ctx.clock` and `vnParts`/`vnDate`/`isoWeekVn`; weekday numbers are `VnWeekday` (1 = Monday … 7 = Sunday).
- Migrations additive, embedded as strings: pack tables `p_linglot_*` in `packs/linglot/src/migrations.ts` (`owner: "pack:linglot"`, next id `003_domain`); feature tables `f_<id_with_underscores>_*`, ids `001_init`; each feature test runs `lintAdditive` and `lintFeatureTables`.
- The repo is public: tests and fixtures use invented names, made-up group ids (`g-chinh-b2-2`), made-up sheet ids (`sheet-b2-2`); no real links, IDs or names anywhere.
- Each feature ships with `docs/features/<id>.md` (from `_template.md`, Vietnamese with the English commands and messages, as `control-room.md`), a `defaults.yaml` scope with `_source:` naming the article ("Điều 13.1", "Quy trình giáo viên 1"), and a `changes/2026-12-xx-<slug>.md` note (`kind: feature`; `content` for template/default-only changes).
- Each feature's tests cover `shadow` (drafts only, nothing else changes), `confirm` and `auto` (§10), a `restart()` in the middle of a flow, and a week of `run()` for anything scheduled.
- `npm run check` passes before every commit; the Phase 0 week (`node apps/bot/dist/main.js simulate`) still exits 0.
- Commits on `build/phase-1`, plain English messages, no attribution trailers, no AI or model names anywhere.

## Review Focus

1. **A restart or power cut on a step boundary** (bot down 16:59–17:03 on Saturday; power cut 09:58–10:10 on Sunday): each step runs at most once; a step whose window closed while down is skipped and named in the next digest, never posted late. Tests: Task 2 (`StepLedger`), Task 11, Task 10, Task 15.
2. **The timetable changes after watches were armed** (a session cancelled or moved after its T−15 check became due, a break added mid-week): the old time gets no nudge, no alert, no reminder and no lapse; the new time is watched. Tests: Task 4, Task 6, Task 11.
3. **A class with no main group, two main groups, or a renamed main group** (registry state, closeout backlog "duplicate main groups"): nothing is posted to any group of that class; one alert per class per day says why and what to do. Tests: Task 1 (`mainGroupOf`), Task 10, Task 11.
4. **An approval answered at the edge of its deadline** (GV "ok" at 10:00:30 on Sunday; core backlog: such an answer is announced as approved before the expiry timer runs): the plan is not posted after 10:00, whatever the ask says. Test: Task 10.
5. **A person already did the step** (a human TA posts the plan or the Saturday reminder, or the GV posts the session time, before the bot): the bot skips its post, records "done by person" with who and when, and does not count a lapse. Text from staff may arrive in NFD or without diacritics. Tests: Task 10, Task 11.

---

## File Structure

```
packs/linglot/src/
  migrations.ts                 + 003_domain (all p_linglot_* tables below)
  services.ts                   + classes, calendar, weeks, people, lapses, sheets, emit
  index.ts                      + new features (order below), events, re-exports
  domain/
    classes.ts                  ClassStore: classes, slots, breaks, staff per class, mainGroupOf
    calendar.ts                 sessionsBetween() (pure) + SessionCalendar (generate, cancel, cycle numbers)
    weeks.ts                    dueDatesFor() (pure) + WeekStore (weeks, assignments)
    people.ts                   People: isStaffOf, route, hours
    lapses.ts                   LapseLog: observe, since
    steps.ts                    StepLedger over a feature's own f_<id>_steps table
    events.ts                   LINGLOT_EVENTS and payload types
    text.ts                     shared folding helpers: zoomUrlIn(), looksLikeReport(), cronAt(), parseHm()
  sheets/
    google-auth.ts              service-account token (moved out of roster/sheet-source.ts)
    client.ts                   SheetsPort + GoogleSheetsClient (read range, batchUpdate)
    class-sheets.ts             ClassSheets: block discipline, shadow drafts, queue + retry
    score-cell.ts               scoreFromSheetCell()
packs/linglot/test/fixtures/
  fake-sheets.ts                FakeSheets implements SheetsPort (in-memory tabs)
  sandbox-sheet.ts              a made-up class spreadsheet (DANH SÁCH, GV CHÍNH, KẾ HOẠCH, THỐNG KÊ)
packs/linglot/features/
  classes-timetable/  staff/  teacher-watch/  weekly-plan/  reminders/  meetings/   (AGENTS.md layout)
  control-room/                 digest additions (Task 13)
  group-registry/               reads class sheets from ClassStore (Task 4)
packs/linglot/templates/<feature>/{vi,en}/*.md
packs/linglot/prompts/          <id>.v1.md prompt files for the fast tier (copied by build-release)
packs/linglot/config/defaults.yaml   + one scope per feature
apps/bot/src/simulation/phase1-month.ts   apps/bot/src/cli/simulate.ts   (Task 15)
docs/features/<id>.md  docs/huong-dan/su-dung.md  docs/guides/daily-use.md  changes/*.md
```

Load order in `createLinglotPack().features`: `groupRegistry, classesTimetable, staff, teacherWatch, weeklyPlan, reminders, meetings, controlRoom`.

---

## Part A: Domain layer and sheets

### Task 1: Classes, timetable and session calendar (pack domain)

**Files:**
- Modify: `packs/linglot/src/migrations.ts` (add `003_domain`), `packs/linglot/src/services.ts`, `packs/linglot/src/index.ts` (`events: LINGLOT_EVENTS`)
- Create: `packs/linglot/src/domain/{classes,calendar,events,text}.ts`
- Test: `packs/linglot/src/domain/classes.test.ts`, `packs/linglot/src/domain/calendar.test.ts`

**Interfaces:**
- Consumes: `Platform.db`, `Platform.clock`, `Platform.directory` (`groupsOfClass`, `grantRole`, `revokeRole`), `Platform.events.emit`.
- Produces:
  - Tables (all in `003_domain`, created here for Tasks 1–3): `p_linglot_classes(id PK, level, kind, gv_id, ta DEFAULT 'bot', chuyen_mon_id, sheet_id, start_date, status DEFAULT 'active', zoom_link, cycle_length DEFAULT 26, cycle_offset DEFAULT 0, updated_at)`, `p_linglot_class_slots(class_id, weekday, start, duration_min, from_date, to_date)`, `p_linglot_class_breaks(class_id, from_date, to_date, reason)`, `p_linglot_sessions(id PK, class_id, date, start_at, end_at, n, cycle, status, cancel_reason, zoom_link_at, report_at, recording_url, created_at)`, `p_linglot_session_reports`, `p_linglot_weeks`, `p_linglot_assignments`, `p_linglot_staff_hours`, `p_linglot_lapses`, `p_linglot_sheet_writes`, `p_linglot_sheet_cells` (columns as named in Tasks 2–3).
  - `type Slot = { weekday: VnWeekday; start: string /* "20:00" */; durationMin: number }`
  - `type ClassRecord = { id: string; level: "A2"|"B1"|"B2"|"C1"|"IELTS"; kind: "group"|"one_to_one"; gvId?: string; ta: "bot" | string; chuyenMonId?: string; sheetId?: string; startDate?: string /* yyyy-mm-dd */; status: "active"|"paused"|"ended"; zoomLink?: string; cycleLength: number; cycleOffset: number }`
  - `class ClassStore { get(id): ClassRecord | undefined; list(o?: { status?: ClassRecord["status"] }): ClassRecord[]; upsert(id, patch: Partial<ClassRecord>, by: string): ClassRecord; slotsOn(id, date: string): Slot[]; setSlots(id, slots: Slot[], fromDate: string, by): void; addBreak(id, from: string, to: string, reason: string, by): void; breaksOf(id): {from;to;reason}[]; mainGroupOf(id): { ok: true; groupId: string } | { ok: false; reason: Bi } }` — `upsert` of `gvId`/`ta` mirrors directory roles `gv`/`ta` scoped `{ classId }` (revokes the old person's); every change emits `class.changed`.
  - `sessionsBetween(o: { classId: string; slots: (date: string) => Slot[]; breaks: {from;to}[]; from: string; to: string }): { id: string; date: string; startAt: Date; endAt: Date; inBreak: boolean }[]` — pure. Session id format `<classId>-<yyyy-mm-dd>-<hhmm>` (same as the Zoom handoff's `sessionId`).
  - `class SessionCalendar { generate(classId, fromDate, days: number): { added: number; superseded: number }; cancel(sessionId, reason: string, by): boolean; list(classId, from: Date, to: Date, o?: { status?: SessionStatus[] }): SessionRecord[]; get(id): SessionRecord | undefined; today(now: Date): SessionRecord[]; markHeld(id): void }` with `SessionStatus = "planned"|"held"|"cancelled"|"superseded"`; `n`/`cycle` count only non-cancelled, non-superseded sessions from `startDate` plus `cycleOffset`, wrapping at `cycleLength`.
  - `LINGLOT_EVENTS = ["class.changed","session.planned","session.cancelled","zoom.link.seen","report.received","week.plan.approved","week.posted","assignment.created","lapse.observed"] as const` and their payload types.
  - `text.ts`: `cronAt(hhmm): string`, `parseHm(hhmm): { h; m }`, `zoomUrlIn(text): string | undefined`, `looksLikeReport(text): { score: number; sections: string[] }` (used by Task 7; written here so both helpers share folding).

- [ ] **Step 1: Write the failing tests** — `calendar.test.ts`: `sessionsBetween` over two weeks for slots Mon 20:00/105 gives 2 sessions with ids `B2.2-2026-12-21-2000` and `B2.2-2026-12-28-2000`, `endAt` 21:45; a break 24/12–31/12 marks only the 28/12 session `inBreak`; `generate` twice adds nothing the second time; `setSlots` to Thu 19:30 from 31/12 then `generate` marks the old 4/1 session `superseded` (row kept) and adds the Thursday ones; the cycle counter skips a cancelled session (four Mondays numbered 1, 2, 3, 4; cancel the second → 1, cancelled, 2, 3; `cycleOffset: 24` → 25, 26, then 1 of cycle 2); a run with `TZ=UTC` gives the same ids. `classes.test.ts`: `upsert({ gvId })` grants `gv` for that class and revokes it from the previous GV; `mainGroupOf` is ok for one active main group, `ok:false` with a Vietnamese and English reason for zero, for two, and for an inactive one.
- [ ] **Step 2: Run** `npx vitest run packs/linglot/src/domain` — FAIL (modules missing).
- [ ] **Step 3: Implement** the migration, `ClassStore`, `sessionsBetween`, `SessionCalendar`, `events.ts`, `text.ts`; add `classes`, `calendar`, `emit(name, payload)` to `LinglotServices` (built in `buildServices`); declare `events` in `createLinglotPack`. `mainGroupOf` reads `platform.directory.groupsOfClass(id)` filtered to `kind === "main"` (or `one_to_one` for `kind: "one_to_one"`, F-10) and `active`.
- [ ] **Step 4: Run** the tests, then `npm run check` — PASS (migration lint included).
- [ ] **Step 5: Commit** `git commit -m "Add the class, timetable and session calendar domain to the Linglot pack"`

### Task 2: Weeks, due dates, people routing, lapse facts and the step ledger

**Files:**
- Create: `packs/linglot/src/domain/{weeks,people,lapses,steps}.ts`
- Modify: `packs/linglot/src/services.ts`
- Test: `packs/linglot/src/domain/{weeks,people,lapses,steps}.test.ts`

**Interfaces:**
- Consumes: Task 1 (`ClassStore`, `SessionCalendar`, `emit`), `Directory.hasRole/rolesOf`.
- Produces:
  - `dueDatesFor(session: { date: string; weekday: VnWeekday }, saturdayDeadline: string /* "23:59" */): { k12: Date; workbook: Date; saturday: Date }` — pure, §2.2: Mon–Wed session → K12 Thursday 23:59 and Workbook Friday 23:59 of the same week; Thu–Sun → both the Saturday deadline of the following week. (F-1 default; per-class override via `weekly-plan` settings.)
  - `type WeekRecord = { classId; isoWeek; startDate; planText?; supplementary: SupplementaryItem[]; planApprovedBy?; planPostedAt?; postedByPerson?: { by: string; at: string }; status: "drafting"|"approved"|"posted"|"closed"|"skipped" }`, `SupplementaryItem = { kind: "text"|"photo"|"file"; text?; mediaRef?; at }`.
  - `class WeekStore { get(classId, isoWeek): WeekRecord | undefined; upsert(classId, isoWeek, patch, by): WeekRecord; addAssignment(a: { classId; isoWeek; kind: AssignmentKind; title; dueAt: Date; sessionId? }): string /* id, idempotent on (classId, isoWeek, kind, sessionId|title) */; assignments(classId, isoWeek): Assignment[] }`, `AssignmentKind = "workbook"|"k12"|"shadowing"|"summary"|"notebook"|"supplementary"|"test"`.
  - `class People { isStaffOf(zaloId, classId): boolean /* gv|ta of the class, or bql|admin|staff|chuyen_mon anywhere */; gvOf(classId): string | undefined; route(topic: "homework"|"grades"|"teaching"|"progress"|"fees"|"complaints"|"policy"|"other", classId): string[] /* Zalo ids in order, §3.2; empty entries skipped; "bot" TA skipped; chuyen_mon falls back to bql (F-3) */; hours(zaloId): { from; to }; setHours(zaloId, from, to, by): void }`.
  - `class LapseLog { observe(f: { personId; classId?; rule: string /* "Điều 22: Gửi link Zoom muộn" */; subjectKey: string; evidence: string; coveredByBot: boolean; shadow: boolean }): boolean /* false when (rule, personId, subjectKey) exists */; since(d: Date, o?: { includeShadow?: boolean }): LapseFact[] }` — emits `lapse.observed`; never writes an amount (§1.7).
  - `class StepLedger { constructor(db: FeatureDb, table: string); claim(key: string, o: { dueAt: Date; until: Date; now: Date }): "run"|"done"|"skipped"|"not-yet"; finish(key, outcome: "done"|"by-person"|"failed", note?: string): void; markByPerson(key, by: string, at: Date): void; skippedSince(d: Date): { key; dueAt }[] }` — one row per step key (`PRIMARY KEY (key)`), `claim` inserts `running` atomically; a row past `until` that never ran becomes `skipped`. Each feature creates its own table `f_<id>_steps(key PK, due_at, until_at, state, by, note, at)` in its `001_init`.

- [ ] **Step 1: Write the failing tests** — `dueDatesFor` for a Monday 21/12 session → K12 Thu 24/12 23:59, Workbook Fri 25/12 23:59; for a Sunday 27/12 session → both Sat 2/1 23:59; `People.route("homework","B2.2")` with `ta: "bot"` and GV `gv-lan` → `["gv-lan"]`, `route("fees", …)` → BQL ids; `route("teaching")` with no chuyen_mon → GV then BQL; `LapseLog.observe` twice with the same subject → second returns false; `StepLedger`: `claim` before `dueAt` → `not-yet`, between → `run` then `done` on a second claim, after `until` with no run → `skipped` and listed by `skippedSince`; a claim left `running` (crash) is never re-run (returns `done`, logged) — **RF-1**.
- [ ] **Step 2: Run** `npx vitest run packs/linglot/src/domain` — FAIL.
- [ ] **Step 3: Implement** the four modules; add `weeks`, `people`, `lapses` to `LinglotServices`. `StepLedger` takes the feature's guarded db so it can only write that feature's table.
- [ ] **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add weeks, due dates, routing, lapse facts and the step ledger to the pack domain"`
- [ ] **Step 6 (core fix, closeout backlog `ask.ts:270`):** in `packages/core/src/workflows/ask.ts`, an approval word that arrives after the ask's `deadline_at` but before the expiry timer fires resolves the ask as `expired` (and says so, vi then en, with what to do next) instead of announcing "Đã duyệt". Test: open an ask, advance the clock past its deadline without running the timer, send "#A1 ok" → state `expired`, no "Đã duyệt" text, the bus never runs the action. Commit `git commit -m "Treat an approval that arrives after its deadline as expired"`.

### Task 3: Sheets service with block discipline and shadow drafts

**Files:**
- Create: `packs/linglot/src/sheets/{google-auth,client,class-sheets,score-cell}.ts`, `packs/linglot/test/fixtures/{fake-sheets,sandbox-sheet}.ts`
- Modify: `packs/linglot/src/roster/sheet-source.ts` (use `GoogleAuth`), `packs/linglot/src/services.ts` (`LinglotPackOptions.sheets?: SheetsPort`)
- Test: `packs/linglot/src/sheets/class-sheets.test.ts`, `packs/linglot/src/sheets/score-cell.test.ts`

**Interfaces:**
- Consumes: `Platform.secrets.get("GOOGLE_SA_JSON")`, `Platform.fetch`, Task 1 `ClassStore.get(id).sheetId`.
- Produces:
  - `class GoogleAuth { constructor(o: { serviceAccountJson: () => Promise<string|undefined>; fetch; now; scope: string }); token(): Promise<string> }` — the JWT code moved from `GoogleSheetRoster` unchanged; roster keeps its readonly scope, the writer uses `https://www.googleapis.com/auth/spreadsheets`. Missing or unreadable key throws `RosterNotConfigured` (same Vietnamese/English texts).
  - `interface SheetsPort { tabs(sheetId): Promise<string[]>; read(sheetId, tab, range?: string): Promise<string[][]>; write(sheetId, tab, cells: { a1: string; value: string|number }[]): Promise<void>; append(sheetId, tab, rows: (string|number)[][]): Promise<{ firstRow: number }> }` — `GoogleSheetsClient` implements it with `values.get`, `values.batchUpdate` (`valueInputOption: "RAW"` for text, numbers with `userEnteredFormat.numberFormat = { type: "NUMBER", pattern: "0.0#" }` through `spreadsheets.batchUpdate`) and `values.append` (`insertDataOption: "INSERT_ROWS"`).
  - `type SheetBlock = { tab: string /* folded prefix, e.g. "ke hoach" */; header: string /* "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)" */; rows: (string|number)[][] }`
  - `class ClassSheets { constructor(o: { port: SheetsPort; db; clock; classes: ClassStore; alert }); findBlock(classId, tab, headerPrefix: string): Promise<{ row: number; rows: string[][] } | undefined>; writeBlock(classId, block: SheetBlock, o: { feature: string; mode: Mode }): Promise<WriteOutcome>; fillColumn(classId, tab, columnHeader: string, values: Record<string /* row label */, string>, o): Promise<WriteOutcome>; pending(): SheetWriteRow[]; draftsForDay(d: Date): { classId; tab; header }[]; retry(): Promise<void> }` with `WriteOutcome = { state: "done"|"draft"|"queued"|"skipped"; reasonVi?; reasonEn?; personChanged?: { cell; bot; person }[] }`.
    - Rules (§3.7): finds a tab by folded prefix; a block is identified by its header cell; an existing block is rewritten only in cells the bot wrote before (`p_linglot_sheet_cells`) and whose value is still the bot's — a person's change is kept and returned in `personChanged`; a new block is appended below the last used row; nothing is ever deleted, reordered or inserted between rows; `fillColumn` writes only into an existing column (no column → `skipped` with a reason); mode `shadow` stores the intended write in `p_linglot_sheet_writes` with `state = 'draft'` and touches nothing; `off` does nothing; failures store `queued` with `attempts` and `last_error`, `retry()` re-tries (idempotent on `(class_id, tab, header)`), and a write queued for more than 24 h raises one warn alert per class (`key: sheets-behind:<classId>`, §6.8 base).
  - `scoreFromSheetCell(v: string | number): number | undefined` — §2.3: `"2026-05-09"` → 9.5, `"2026-08-07"` → 7.8, `"9,5"` → 9.5, serial date numbers likewise; anything else undefined.
  - `FakeSheets implements SheetsPort` with `tabs: Record<string, Record<string, string[][]>>` and a `writes` log; `sandboxSheet(classId)` returns a made-up spreadsheet (tabs `DANH SÁCH B2.2`, `GV CHÍNH`, `KẾ HOẠCH`, `THỐNG KÊ BÀI TẬP`, invented names, one date column per session).

- [ ] **Step 1: Write the failing tests** — on `sandboxSheet`: `writeBlock` of a new KẾ HOẠCH block appends after the last block and changes no other cell (snapshot diff of every tab outside the new rows is empty, §10); writing the same block again changes nothing; after a "person" edits one cell of the bot's block, a rewrite keeps the person's value and reports it in `personChanged`; `fillColumn` into an existing date column writes only that column; into a missing column → `skipped`; in `shadow` → `draft` row and `FakeSheets.writes` empty; port throwing → `queued`, `retry()` after recovery → `done`, and 25 h queued → exactly one alert; a score written as 9.5 is a number with format `0.0#` (never a date string); `scoreFromSheetCell` cases above.
- [ ] **Step 2: Run** `npx vitest run packs/linglot/src/sheets` — FAIL.
- [ ] **Step 3: Implement** the four modules and the fixtures; refactor `GoogleSheetRoster` onto `GoogleAuth` (its tests stay green unchanged); add `sheets: ClassSheets` to `LinglotServices`, built from `o.sheets ?? new GoogleSheetsClient(...)`.
- [ ] **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add the class sheets service: block-only writes, kept human edits, drafts in shadow, retry queue"`

---

## Part B: Data features

### Task 4: `classes-timetable` feature

**Files:**
- Create: `packs/linglot/features/classes-timetable/{index,settings,actions,intents,jobs,migrations,engine}.ts`, `classes-timetable.test.ts`; templates `timetable-preview`, `timetable-applied`, `timetable-show`; `packs/linglot/prompts/timetable-parse.v1.md`; `docs/features/classes-timetable.md`; `changes/2026-12-xx-classes-timetable.md`
- Modify: `packs/linglot/src/index.ts`, `packs/linglot/config/defaults.yaml`, `packs/linglot/features/group-registry/{index,engine}.ts` (sheets from `ClassStore`; backlog fix below)

**Interfaces:**
- Consumes: Tasks 1–2 (`ClassStore`, `SessionCalendar`, `emit`), `ctx.ai.extract`, `registrySheets()`, core table `messages` (read-only: `text` of the command's own message, by `msg_id` and `thread_id`, to tell an addressed free-form request from chat; see Core gaps).
- Produces:
  - Settings scope `classes-timetable`: `{ generateAt: "00:05", horizonDays: 14, defaultDurationMin: 105, cycleLength: 26 }` (labelled: `generateAt` page).
  - Actions (permission `role:bql`, `role:admin`; `class.setZoomLink` also `role:gv(own-class)`; each `requiresApproval: { role: "bql" }` so the preview `#A` goes to the control room in confirm and auto; `describeVi/En` render `timetable-preview` from the args): `class.setSlots({ classId, slots: Slot[], fromDate })`, `class.cancelSession({ classId, date, reason })`, `class.addBreak({ classId, from, to, reason })`, `class.setStartDate({ classId, startDate, cycleOffset? })`, `class.setGv({ classId, zaloId })`, `class.setTa({ classId, ta: "bot" | zaloId })`, `class.setZoomLink({ classId, url })`, `class.setSheet({ classId, sheetId })`; read-only `class.show({ classId?, nonce })` (`noConfirm`, `guess`); `class.freeform({ text, nonce })` (`noConfirm`, `addressedOnly`, internal step that runs `ctx.ai.extract` with `timetable-parse` and then the matching action through `ctx.pack.run`, so the person still gets the preview approval). In shadow every change action replies "(Chế độ thử) …" with the preview and changes nothing.
  - Intents (VN + EN, folded): "B1.7 nghỉ thứ 5 tuần này" / "B1.7 no class this Thursday"; "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau" / "B1.7 moves to Tue, Thu at 19:30 from next week"; "lớp B2.2 nghỉ từ 24/12 đến 31/12" / "B2.2 break from 24/12 to 31/12"; "lớp B2.2 GV là cô Ngọc Ánh" / "B2.2 teacher is …" (name resolved among the class main group's and the staff group's members with `matchStudent`; unsure → the preview lists the candidates and asks for the exact name); "lịch lớp B2.2" / "timetable B2.2". Times accept `19h30`, `19:30`, `7h30 tối`.
  - Job `generate` at `generateAt`, `catchUpMinutes: 720`: `calendar.generate(classId, today, horizonDays)` for every active class; runs in every mode but `off` (internal data only).
  - First load (`selfTest`-safe, idempotent, in the `generate` job's first run): copies `group-registry.sheets` entries into `p_linglot_classes.sheet_id` where empty; `registrySheets()` then prefers `ClassStore` and falls back to the setting (rollback-safe; the setting stays, read-only).
  - Backlog fix carried here (closeout §4, group-registry sync): a pinned control or test group missing from one list is not deactivated; it needs two consecutive syncs or a `self_removed` event.

- [ ] **Step 1: Write the failing tests** (createTestBot, `modes: { "classes-timetable": "auto" }`, classes B1.7 and B2.2 with invented GVs): "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau" (also NFD and without diacritics) → one `#A` preview in the control room listing old and new slots, nothing changed; "#A1 ok" → slots changed from next Monday, sessions regenerated, `class.changed` emitted once; the same "#A1 ok" twice → applied once; "B1.7 nghỉ thứ 5 tuần này" → that session `cancelled`, the cycle number of the next is unchanged (§3.1); a break shifts nothing else; in shadow the reply says "(Chế độ thử)" and the DB is unchanged; a GV sending `class.setZoomLink` for another class is refused politely in both languages; an addressed free-form message the rules miss ("B2.2 từ tháng 1 học tối thứ 4 8h") goes to the fake AI once and produces the same preview approval; with the AI failing it replies with the exact command to type; registry sheet copied once and a later roster import still reads it; the pinned control group survives one missing sync (**backlog**); `lintAdditive`/`lintFeatureTables` on the feature's migrations.
- [ ] **Step 2: Run** `npx vitest run packs/linglot/features/classes-timetable` — FAIL.
- [ ] **Step 3: Implement** the feature per AGENTS "Adding a feature"; defaults scope with `_source: { generateAt: "Điều 10.1", cycleLength: "Điều 8" }`; feature doc and change note.
- [ ] **Step 4: Run** the tests, `npm run check`, `node apps/bot/dist/main.js self-test` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add classes-timetable: timetables, cancellations and breaks by approved command, sessions 14 days ahead"`

### Task 5: `staff` feature

**Files:**
- Create: `packs/linglot/features/staff/{index,settings,actions,intents,jobs,observers,migrations,engine}.ts`, `staff.test.ts`; templates `staff-preview`, `staff-list`; `docs/features/staff.md`; change note
- Modify: `packs/linglot/src/index.ts`, `defaults.yaml`

**Interfaces:**
- Consumes: Task 2 `People`, Task 1 `ClassStore`, core event `send.skipped`, the core alert key `send-failed:<thread>`, core table `outbox` (read-only, in place of `send.done` and a `send.failed` event; see Core gaps), `Directory.grantRole/revokeRole`.
- Produces:
  - Settings `staff`: `{ reachabilityAt: "08:00", defaultHours: { from: "08:00", to: "21:30" } }`.
  - Actions (`role:bql`, `role:admin`, `requiresApproval: { role: "bql" }`, preview `staff-preview`): `staff.assign({ zaloId, role: "chuyen_mon"|"staff", classId?, level? })`, `staff.unassign({ … })`, `staff.setHours({ zaloId, from, to })`; read-only `staff.list({ classId?, nonce })` (`guess`). (GV and TA per class are `class.setGv`/`class.setTa`, Task 4.)
  - Intents: "chuyên môn B2 là cô Hạnh" / "head of B2 is …", "giờ làm cô Lan 8h–21h" / "working hours …", "danh sách nhân viên (lớp B2.2)" / "staff list (class B2.2)".
  - Observer on `send.skipped` and failed sends to a `user` thread whose id holds a staff role → `f_staff_dm_failures(person_id, at, reason)`. Job `reachability` at `reachabilityAt`: writes `p_linglot_staff_reach(person_id, unreachable_since)` for staff with a DM failure in the last 7 days and no successful DM since; Task 13 reads it ("3 GV chưa nhận được tin nhắn riêng của Linglot").

- [ ] **Step 1: Write the failing tests**: assign chuyên môn for level B2 through the preview and "ok" → `People.route("teaching","B2.2")` returns GV then that person; a DM to a GV that the fake channel refuses → listed by the next 08:00 run, cleared after a later successful DM; shadow → nothing changes; `staff.list` answers in both languages and runs on a guess ("danh sach nhan vein").
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (doc, defaults `_source: "Thiết kế §3.2"`, change note). **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add staff: chuyên môn and working hours by approved command, DM reachability from failed sends"`

---

## Part C: Teacher watch

### Task 6: `teacher-watch` part 1, the Zoom link (GV-1)

**Files:**
- Create: `packs/linglot/features/teacher-watch/{index,settings,jobs,observers,migrations,engine}.ts`, `link.test.ts`; templates `watch-link-nudge`, `watch-link-fixed`; `docs/features/teacher-watch.md`; change note
- Modify: `packs/linglot/src/index.ts`, `defaults.yaml`

**Interfaces:**
- Consumes: `SessionCalendar.today/get`, `ClassStore.get/mainGroupOf`, `People.isStaffOf/gvOf/route`, `LapseLog.observe`, `StepLedger`, `zoomUrlIn`, `ctx.pack.alert`.
- Produces:
  - Settings `teacher-watch` (per-class overridable): `{ linkNudgeBeforeMin: 15, linkAlertBeforeMin: 5, postFixedLinkAtT5: false, reportNudgeAfterMin: 120, reportLateAfterMin: 180, sheetCheckAt: "08:00" }`; `postFixedLinkAtT5` labelled `readonly` until F-8.
  - Table `f_teacher_watch_steps` (StepLedger) and `f_teacher_watch_links(session_id PK, by, at, msg_id)`.
  - Observer `link-seen` on `message.received`: main group of an active class, sender `isStaffOf`, text with a Zoom URL, on a session's date before its `endAt` → record for the first not-yet-linked session of that date; `SessionCalendar` row `zoom_link_at`; emit `zoom.link.seen`.
  - Job `tick` (`cron: "* * * * *"`, `catchUpMinutes: 2`): for each planned session today: step `link-nudge:<sessionId>` due T−15, until T−5 → no link → DM to the GV (`watch-link-nudge`, priority 0, deadline T); step `link-alert:<sessionId>` due T−5, until T+30 → no link → warn alert to BQL (`key: link-missing:<sessionId>`, Vietnamese and English), and when `postFixedLinkAtT5` and the class has `zoomLink` → post it to the main group (`watch-link-fixed`) and record `coveredByBot: true`. A link first seen after T−5 → `LapseLog.observe({ rule: "Điều 22: Gửi link Zoom muộn; Quy trình giáo viên 1", subjectKey: sessionId, shadow: mode === "shadow" })` (§1.7: GV's own step, so the fixed-amount row applies; BQL decides). Cancelled or superseded sessions are never in the tick's list.

- [ ] **Step 1: Write the failing tests**: link posted at T−20 by the GV → no DM, no alert, no lapse; link at T−10 by a human TA of the class → counts (any staff); no link → one DM at T−15 and one alert at T−5, both once across a `restart()` at T−14 (**RF-1**); session cancelled at T−16 → nothing at all (**RF-2**); session moved (new slot) after T−15 of the old time passed → the new time is watched, the old gets nothing (**RF-2**); a Zoom URL from a parent → ignored; link at T−3 → lapse fact with `shadow` set in shadow mode, and the DM exists only as a draft; `postFixedLinkAtT5` on with a class link → link posted once, fact `coveredByBot`; class with two main groups → alert says so, nothing posted (**RF-3**).
- [ ] **Step 2: Run** `npx vitest run packs/linglot/features/teacher-watch/link.test.ts` — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add teacher-watch: Zoom link check at T-15 and T-5 with facts for BQL"`

### Task 7: `teacher-watch` part 2, lesson report and workbook (GV-3, GV-4, GV-7 parsing)

**Files:**
- Create: `packs/linglot/features/teacher-watch/{report,report-parse}.ts`, `report.test.ts`, `report-parse.test.ts`; templates `watch-report-nudge` (pre-filled report form), `watch-report-missing` (one DM listing what is missing); `packs/linglot/prompts/{report-classify,report-extract}.v1.md`
- Modify: `teacher-watch/{observers,jobs,engine}.ts`, `docs/features/teacher-watch.md`

**Interfaces:**
- Consumes: Task 6 tick and ledger, `looksLikeReport`, `WeekStore.addAssignment`, `dueDatesFor`, `ctx.ai.classify/extract`.
- Produces:
  - `parseReport(text: string): ParsedReport` — pure, on NFC text, folded matching: `{ headcount?: { present: number; total: number }; absentees: string[]; content?: string; homework?: string; recordingUrl?: string; passcode?: string; nextLesson?: string; ratings: { name: string; stars: number; comment?: string }[]; workbookNamed: boolean; unparsed: string[] }`.
  - Observer `report-seen`: staff of the class in its main group; `looksLikeReport(text).score >= 4` of the five GV CHÍNH sections or the heading "BÁO CÁO BUỔI HỌC" → report; score 2–3 → `ctx.ai.classify(["report","other"])` (fast) and report only when `confidence >= 0.7`; AI failure → not a report, logged. Matched to the latest session of the class that started before the message and has no report (within 24 h). Writes `p_linglot_session_reports(session_id PK, msg_id, received_at, fields_json, ratings_json, absentees_json, unparsed_json)`, `sessions.report_at`, `recording_url`, marks the session `held`; emits `report.received`. Missing fields that rules cannot get are asked of `ctx.ai.extract` once; attachments count as workbook pages (`workbookNamed || attachments.length > 0`).
  - Workbook (GV-4): a report with workbook → `addAssignment({ kind: "workbook", dueAt: dueDatesFor(...).workbook, sessionId })`.
  - Steps in the tick: `report-nudge:<sessionId>` due end+120 min, until end+180 → no report → DM `watch-report-nudge` pre-filled with class, session number, date; `report-late:<sessionId>` due end+180, until end+24 h → no report → `LapseLog.observe({ rule: "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b", subjectKey: sessionId })`; a report arriving later adds its time to the fact's evidence.
  - After a report: one DM to the GV (`watch-report-missing`) only when something is missing — recording link, workbook, or unparsed lines — listing all of them in one message (key `report-missing:<sessionId>`).

- [ ] **Step 1: Write the failing tests**: `report-parse.test.ts` on three invented report texts (full, NFD heading, no recording link) with exact field values; `report.test.ts`: report at end+2 h 59 min → no lapse (§3.5); no report → one nudge at +2 h, one fact at +3 h, none twice across a restart; report without recording link and without workbook → exactly one DM naming both; report with 3 photo attachments → workbook assignment due on the §2.2 date; borderline text with the fake AI answering `other` → not a report; a report posted by a parent → ignored; a report for a cancelled session's date → attached to no session, logged.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add teacher-watch: lesson report recognition, parsing, reminders and the workbook assignment"`

### Task 8: `teacher-watch` part 3, sheet check for GV-7 (Watch, not Do)

**Files:**
- Create: `packs/linglot/features/teacher-watch/{sheet-check,actions,intents}.ts`, `sheet-check.test.ts`; template `watch-sheet-offer`
- Modify: `teacher-watch/{index,jobs}.ts` (declare `secrets: ["GOOGLE_SA_JSON"]`, `hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"]`), `docs/features/teacher-watch.md`

**Interfaces:**
- Consumes: Task 3 `ClassSheets.findBlock/writeBlock/fillColumn`, Task 7 `p_linglot_session_reports`, `StudentStore` (roster) and `matchStudent`.
- Produces:
  - Job `sheet-check` at `sheetCheckAt` (`catchUpMinutes: 240`): for each session of yesterday with a report and a class `sheetId`: GV CHÍNH has a block whose header holds the session date (dd/mm), and DANH SÁCH has the session's date column with at least one filled cell. Missing either → DM to the GV `watch-sheet-offer` through action `watch.fillSheet` (below). No sheet or no key → nothing, one line in the digest via `ClassSheets.pending()` reasons.
  - Action `watch.fillSheet({ classId, sessionId, gvId })`: permission `scheduler` only (the job fills `gvId` from `People.gvOf`; `requiresApproval` sees only the args), `requiresApproval: (a) => ({ zaloIds: [a.gvId] })` (the GV answers "ok"), `describeVi/En` list exactly what will be written; run: append the GV CHÍNH block from the parsed report if missing (header `BÁO CÁO BUỔI <n> – <dd/mm/yyyy>`), and `fillColumn` DANH SÁCH with "ok"/"no" for roster names matched to the report's absentees (unmatched absentees are named in the reply and not written); never a new column, never a second block.

- [ ] **Step 1: Write the failing tests** (FakeSheets + sandbox sheet): block and column present → no DM; column empty → one DM offer; "ok" → column filled, no other cell changed, second "ok" or rerun → nothing more; block missing → appended once; no date column → offer says the column is missing and nothing is written; shadow → offer is a draft and the sheet unchanged; an absentee name that matches no roster name is listed in the reply.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add teacher-watch: next-morning sheet check and fill on the teacher's ok"`

---

## Part D: The weekly plan

### Task 9: `weekly-plan` part 1, collect supplementary and draft for the GV's approval (TA-2, Điều 13.1, 15)

**Files:**
- Create: `packs/linglot/features/weekly-plan/{index,settings,actions,jobs,observers,migrations,engine,draft}.ts`, `collect.test.ts`, `draft.test.ts`; templates `plan-ask-supplementary`, `plan-ask-reminder`, `plan-approval`, `plan-post`; `docs/features/weekly-plan.md`; change note
- Modify: `packs/linglot/src/index.ts`, `defaults.yaml`

**Interfaces:**
- Consumes: `ClassStore`, `SessionCalendar.list`, `WeekStore`, `dueDatesFor`, `People.gvOf`, `StepLedger`, `isoWeekVn`.
- Produces:
  - Settings `weekly-plan` (per class): `{ askAt: { weekday: 4, at: "20:00" }, askReminderAt: { weekday: 5, at: "20:00" }, draftAt: { weekday: 6, at: "18:00" }, postAt: { weekday: 7, at: "08:00" }, gvReminderAt: { weekday: 7, at: "09:00" }, bqlDecisionAt: { weekday: 7, at: "09:30" }, deadline: { weekday: 7, at: "10:00" }, saturdayDeadline: "23:59", dueOverrides?: { k12?: VnWeekday; workbook?: VnWeekday } }`; `defaultMode: "shadow"`, `maxMode: "confirm"`.
  - Tables `f_weekly_plan_steps`, `f_weekly_plan_material(class_id, iso_week, seq, kind, text, media_ref, msg_id, at)`.
  - Tick steps for the coming week `W = isoWeekVn(next Monday)`: `ask:<classId>:<W>` (DM `plan-ask-supplementary` to the GV, window until Friday 20:00); `ask-reminder:<classId>:<W>` (only when nothing collected and no "không có"); `draft:<classId>:<W>` at `draftAt` (window until Sunday 09:00) → `buildPlan(...)` → `ctx.pack.run({ action: "plan.post", … })`.
  - Observer `material`: a DM from the class GV between the ask and `draftAt` → stores each text, photo and file in order; "không có" / "khong co" / "none" / "no supplementary" ends collection with no supplementary. A GV of two classes is asked which class when the DM is ambiguous (reply names the exact form "B2.2: <nội dung>").
  - `buildPlan(o: { cls: ClassRecord; week: string; sessions: SessionRecord[]; saturdayDeadline: string; supplementary: SupplementaryItem[] }): { header: string; days: { label: { vi; en }; tasks: string[] }[]; assignments: NewAssignment[] }` — pure; KẾ HOẠCH format: header with the session time(s), then Thứ 2…CN tasks with due dates from §2.2 (workbook per session, K12, shadowing, summary, notebook, supplementary, Saturday deadline).
  - Action `plan.post({ classId, isoWeek, gvId, withSupplementary: boolean, nonce })`: permission `scheduler` only (the tick fills `gvId` from `People.gvOf`; no person can choose the approver); `approver` and `requiresApproval` both `(a) => ({ zaloIds: [a.gvId] })` (Điều 15; asked once). A class with no GV set → no draft, one warn alert naming the class.; approval deadline = Sunday `deadline`; `describeVi/En` = `plan-approval` with the full plan text and the supplementary count. Run (after approval, or in shadow): store `Week` as `approved` with `planApprovedBy = actx.approvedBy`; the post itself happens in Task 10's `post` step. In shadow the run sends the `plan-post` text and the supplementary as drafts to the main group and changes no `Week` state.

- [ ] **Step 1: Write the failing tests**: Thursday 20:00 one DM to the GV, Friday reminder only when nothing came; the GV sends three photos then a text → stored in that order; "không có" → no reminder, plan says no supplementary; Saturday 18:00 → exactly one approval DM to the GV with the plan text (header, Thứ 2…CN, due dates per §2.2 for a Monday class and for a Sunday class); in `confirm` mode the GV is asked once (not BQL too); in shadow → the post and the approval are drafts, `Week` stays `drafting`; `buildPlan` unit cases for one and two sessions a week.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add weekly-plan: ask the teacher for supplementary work and draft the plan for approval"`

### Task 10: `weekly-plan` part 2, corrections, Sunday post, escalation and the KẾ HOẠCH block

**Files:**
- Create: `packs/linglot/features/weekly-plan/{post,corrections}.ts`, `post.test.ts`; templates `plan-reminder`, `plan-bql-decision`, `plan-corrected`; `packs/linglot/prompts/plan-correct.v1.md`
- Modify: `weekly-plan/{index,jobs,observers,actions,engine}.ts` (declare Google secret and hosts), `docs/features/weekly-plan.md`

**Interfaces:**
- Consumes: Task 9, `ClassStore.mainGroupOf`, `ClassSheets.writeBlock`, `LapseLog`, core table `asks` (read-only: `state`, `answer_text` of the stored ask id).
- Produces:
  - Corrections: the tick reads the plan approval's ask; state `answered` → `ctx.ai.extract(planEditSchema, { text: answer, …plan })` (fast tier) applies the edit to the draft and re-runs `plan.post` (new approval with `plan-corrected`, showing the changed lines); AI failure → DM asks the GV to send the whole corrected line(s) or "ok". At most 3 rounds, then BQL is told.
  - Step `post:<classId>:<W>` due `postAt`, until `deadline`: `Week.status === "approved"` and `now < deadline` → send `plan-post` (priority 0, outbox `deadline` = Sunday 10:00) and then each supplementary item in order with keys `plan:<classId>:<W>:<seq>`; `Week.status = "posted"`, `planPostedAt`; emit `week.posted`; add assignments; then `ClassSheets.writeBlock(KẾ HOẠCH, header "KẾ HOẠCH TUẦN <n> LỚP <id> (<dd/mm>–<dd/mm>)", n = weeks since `startDate`)`. An approval arriving between 08:00 and 10:00 posts at once.
  - Step `gv-reminder` at 09:00 (DM `plan-reminder`); step `bql-decision` at 09:30 → action `plan.postWithoutSupplementary({ classId, isoWeek })` with `requiresApproval: { role: "bql" }` (control room, `plan-bql-decision`: "đăng bản kế hoạch (không kèm bài bổ trợ) hay chờ?"), deadline 10:00; approved → plan text only, never the supplementary.
  - Step `deadline` at 10:00: nothing posted → `Week.status = "skipped"`, warn alert, and outside shadow `LapseLog.observe({ personId: gv, rule: "Điều 19 b", coveredByBot: false, subjectKey: "<classId>:<W>" })` with no amount (§1.7).
  - No double posts (parent §6.12): observer `plan-by-person` on the main group from Saturday 18:00: staff text whose fold contains "ke hoach tuan" (or `plan-post`'s heading) → `StepLedger.markByPerson("post:…")`, `Week.postedByPerson`; the bot then skips its post and no lapse is recorded.

- [ ] **Step 1: Write the failing tests**: GV "ok" Saturday 21:00 → plan and 3 photos posted Sunday 08:00 in order, once, across a `restart()` at 07:59; GV answers at 09:40 → posted at 09:40 after the BQL ask went out at 09:30 (§3.3 test); GV never answers, BQL approves at 09:45 → plan posted without supplementary; nobody answers → nothing posted, one alert, one Điều 19 b fact; GV "ok" at 10:00:30 → nothing posted (**RF-4**); power cut 09:58–10:10 with the GV's approval at 09:57 still in the outbox → sent only if the outbox deadline allows, else dropped and reported (**RF-1**); GV replies "đổi hạn K12 sang thứ 5" → fake AI edit applied, new approval shows the change; a staff member posts "KẾ HOẠCH TUẦN" (NFD) at 07:30 → the bot skips, fact-free, "done by person" recorded (**RF-5**); class with no main group → nothing posted, alert names the class (**RF-3**); KẾ HOẠCH block written once and nothing else in the sandbox sheet changes; in shadow the block is a sheet draft.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add weekly-plan: corrections, Sunday post, BQL fallback, facts at 10:00 and the plan sheet block"`

---

## Part E: Reminders, meetings and the digest

### Task 11: `reminders` feature (TA-5 main-group part, GV-5)

**Files:**
- Create: `packs/linglot/features/reminders/{index,settings,actions,jobs,observers,migrations,engine}.ts`, `reminders.test.ts`; templates `reminder-deadline`, `reminder-session-tomorrow`, `reminder-session-soon`; `docs/features/reminders.md`; change note
- Modify: `packs/linglot/src/index.ts`, `defaults.yaml`

**Interfaces:**
- Consumes: `SessionCalendar`, `ClassStore.mainGroupOf`, `WeekStore.get/assignments`, `StepLedger`, `People.isStaffOf`.
- Produces:
  - Settings `reminders` (per class): `{ deadlineAt: { weekday: 6, at: "17:00" }, deadlineUntil: "20:00", newClassWeeks: 4, dayBeforeAt: "20:00", dayBeforeUntil: "21:00", soonBeforeMin: 60 }`.
  - Actions run by the tick through `ctx.pack.run` (permission `scheduler`; confirm mode asks BQL in the control room): `reminder.deadline({ classId, isoWeek })` — the Saturday post lists what the **posted** plan required (from `WeekStore`, only when `Week.status === "posted"`), else only the deadline line; `reminder.sessionTomorrow({ sessionId })`, `reminder.sessionSoon({ sessionId })` — for classes whose `startDate` is less than `newClassWeeks × 7` days before the session; stops by itself after.
  - Steps `deadline:<classId>:<W>` (Sat 17:00 until 20:00), `tomorrow:<sessionId>` (day before 20:00 until 21:00), `soon:<sessionId>` (T−60 until T). Cancelled and superseded sessions are skipped.
  - Observer `done-by-person`: staff text in the main group since Saturday 12:00 whose fold contains "han cuoi" / "nop bai" / "deadline" → marks `deadline:…` by person; a staff post since 12:00 the day before containing the session time ("20h", "20:00") and "mai"/"tomorrow" or "1 tiếng"/"hour" marks the matching GV-5 step.

- [ ] **Step 1: Write the failing tests** over a simulated week (`run(7 days)`, 3 classes, one started 2 weeks ago): Saturday 17:00 one post per class, the class with a posted plan lists its items, the other only the deadline; restart at 16:59 and up at 17:03 → posted once at 17:03 (**RF-1**); bot down 16:50–20:10 → not posted, listed as skipped in the next digest (**RF-1**); human TA posted "Hạn cuối nộp bài tối nay" at 15:00 → no bot post (**RF-5**); new class: day-before 20:00 and T−60 posts; a cancelled session → neither (**RF-2**); week 5 → none; shadow → drafts only; class with two main groups → nothing posted (**RF-3**).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (`_source: { deadlineAt: "Điều 14.2; Quy trình trợ giảng 5", newClassWeeks: "Quy trình giáo viên 5" }`). **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add reminders: Saturday deadline post and new-class session reminders"`

### Task 12: `meetings` feature (Điều 5, MT-1…3)

**Files:**
- Create: `packs/linglot/features/meetings/{index,settings,actions,intents,jobs,observers,migrations,engine}.ts`, `meetings.test.ts`; templates `meeting-notice`, `meeting-reminder`, `meeting-excuse-ack`, `meeting-excuses`, `meeting-attendance`; `docs/features/meetings.md`; change note
- Modify: `packs/linglot/src/index.ts`, `defaults.yaml`

**Interfaces:**
- Consumes: `Directory.activeGroups()` (the `staff` group, pinned by the registry's names; none → refusal), `LapseLog`, `People.isStaffOf`, `StepLedger`.
- Produces:
  - Settings `meetings`: `{ weekday: 2, at: "21:30", reminders: ["20:30", "21:20"], excusesAt: "21:25" }`.
  - Table `f_meetings_meetings(id PK /* date */, called_by, notice_at, state)`, `f_meetings_excuses(meeting_id, person_id, kind /* absent|late */, text, at)`, `f_meetings_attendance(meeting_id, person_id, status)`.
  - Actions (`role:bql`, `role:admin`): `meeting.call({ date?, nonce })` — `requiresApproval: { role: "bql" }` (the preview of the notice is approved once, then posted to the staff group); `meeting.cancel({ date })`; `meeting.attendance({ date, absent: string[], late: string[] })` — names matched among the staff group's members; preview approval; records `LapseLog.observe` per person with `rule: "Điều 22: Vắng họp" | "Điều 22: Đến họp muộn" | "Điều 22: Vắng họp chuyên môn 21h30 thứ Ba không có lý do chính đáng"` (the last when absent without an excuse); amounts are never written (BQL's decision).
  - Intents: "triệu tập họp thứ 3" / "call the Tuesday meeting"; "hủy họp" / "cancel the meeting"; "họp: vắng A, B; muộn C" / "meeting: absent A, B; late C".
  - Steps `reminder-1`, `reminder-2` (staff group), `excuses` at 21:25 (one control-room message listing excuses, or "không ai xin phép"). Observer `excuse`: a DM from staff on meeting day before 21:30 whose fold contains "xin phep" + ("vang"|"muon"|"nghi") or "excuse"/"late"/"absent" → stored, acknowledged once (`meeting-excuse-ack`). Next morning's digest (Task 13) asks for attendance when none was entered.

- [ ] **Step 1: Write the failing tests**: "triệu tập họp thứ 3" on Monday → preview `#A`; "ok" → one notice in the staff group, reminders at 20:30 and 21:20 Tuesday, once each; two excuse DMs → two acks and one 21:25 list naming both; "họp: vắng Lan; muộn Minh" with Lan excused → facts "Vắng họp" for Lan, "Đến họp muộn" for Minh; without an excuse → the 200k row's rule text; no staff group pinned → polite refusal saying where to set it; shadow → notice and reminders are drafts; "hủy họp" stops the reminders.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (`_source: "Điều 5; Điều 12.5; Điều 22"`). **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add meetings: called by BQL, reminders, excuses and attendance facts"`

### Task 13: Morning digest additions and control-room backlog fixes

**Files:**
- Modify: `packs/linglot/features/control-room/{engine,jobs}.ts`, `packs/linglot/templates/control-room/{vi,en}/{digest,help,broadcast-held,broadcast-preview}.md` and `vi/*.sample.json`, `control-room.test.ts`, `docs/features/control-room.md`; change note `kind: feature`

**Interfaces:**
- Consumes: `SessionCalendar.today`, `ClassStore`, `WeekStore` (plans waiting for approval: status `drafting` with an open ask), `LapseLog.since(yesterday)`, `ClassSheets.draftsForDay/pending`, `p_linglot_staff_reach`, each feature's `StepLedger.skippedSince` through a pack service `steps.skippedSince(d)` (add to `LinglotServices`: reads every `f_*_steps` table by name, read-only), meetings without attendance.
- Produces: the 07:30 digest gains (§3.8), each section only when not empty, grouped by class: "Hôm nay" (sessions with time and GV name), "Kế hoạch chờ duyệt", "Hôm qua" (late links and reports as facts, shadow facts marked "(nháp)"), "Việc bị bỏ qua khi bot tắt" (skipped steps), "Bảng tính" (sheet drafts and writes queued > 1 h), "Chưa nhắn riêng được" (staff unreachable), "Họp hôm qua chưa có điểm danh". Backlog fixes (closeout §4): the digest marks alerts and joiners reported only when its enqueue was not a duplicate; `help`, `broadcast-held` and `broadcast-preview` take the real `digestAt`, quiet-hour times from settings instead of fixed 07:30/21:30/07:00.

- [ ] **Step 1: Write the failing tests**: digest on a day with 2 sessions, one plan waiting, one late report fact and one skipped Saturday reminder → one message with those lines in Vietnamese then English; nothing to report → the Phase 0 digest unchanged; a second digest run the same day → alerts still reported the next day (**backlog**); `digestAt` set to 07:00 → help text says 07:00 (**backlog**).
- [ ] **Step 2: Run** `npx vitest run packs/linglot/features/control-room` — FAIL. **Step 3: Implement.** **Step 4: Run** tests and `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Add Phase 1 lines to the morning message and pass real times into the control-room texts"`

---

## Part F: Guides, phase simulation and release

### Task 14: Guides and commands in both languages

**Files:**
- Modify: `docs/huong-dan/su-dung.md`, `docs/guides/daily-use.md` (same sections, linked to each other), `docs/huong-dan/yeu-cau-tinh-nang.md` and `docs/guides/feature-requests.md` (new features listed), `AGENTS.md` ("Where things are": Phase 1 plan; "Adding a feature": the domain services and `StepLedger` pattern), `packs/linglot/templates/control-room/{vi,en}/help.md` (Phase 1 commands)
- Test: `test/repo/docs-links.test.ts` (existing), `admin-lang.test.ts` (existing)

**Interfaces:**
- Consumes: the command names, settings labels and template texts of Tasks 4–13 (same words everywhere).
- Produces: a "Giai đoạn 1: nhịp tuần" section in each guide: how to enter a class (start date, slots, GV, sheet link) in the control room, what each feature does in nháp / cần duyệt / tự động, the order to switch them on (`classes-timetable` and `staff` first, since they only keep data; then `teacher-watch`; `weekly-plan` to "cần duyệt"; `reminders`; `meetings`), how the GV approves a plan, and how to switch any feature off.

- [ ] **Step 1: Write** both guides and the help template; every command quoted exactly as its intent's `example`.
- [ ] **Step 2: Run** `npm run check` — PASS (docs links, admin languages, template samples).
- [ ] **Step 3: Commit** `git commit -m "Describe the Phase 1 features in the guides in both languages"`

### Task 15: The 4-week phase simulation, final review and release

**Files:**
- Create: `apps/bot/src/simulation/phase1-month.ts`, `apps/bot/src/simulation/phase1-month.test.ts`; change note `changes/2026-12-xx-phase-1-simulation.md` (`kind: feature`)
- Modify: `apps/bot/src/cli/simulate.ts` (`--phase 1`, `--weeks 1..4`; Vietnamese and English usage text)

**Interfaces:**
- Consumes: everything above; `createTestBot`, `simulateDays`, `checkSends` from `@linglot/testkit`; `FakeSheets`/`sandboxSheet` passed as `createLinglotPack({ sheets, roster })`.
- Produces: `runPhase1Month(o: { weeks: number; assetsRoot?: string; modes?: Record<string, Mode> }): Promise<{ checks: { id: string; ok: boolean; detail: string }[] }>` and `summaryVi(report)`.

- [ ] **Step 1: Write the simulation** (§10), from Monday 21/12/2026 00:00, invented data only: 3 classes with sessions Monday 20:00 (B2.2), Thursday 19:30 (B1.7) and Sunday 09:00 (IE6), each with a sandbox sheet and a GV; features in `auto` except `weekly-plan` in `confirm`; a 4-week script:
  - Week 1: all GVs post links on time and reports within 2 h; plans approved Saturday evening.
  - Week 2: B1.7's GV posts the link at T−3 and the report at +3 h 20 → one nudge each, two facts; IE6's GV never answers the plan → BQL asked 09:30, nobody answers → nothing posted, one Điều 19 b fact.
  - Week 3: B2.2's Monday session cancelled on Sunday → no watch, no reminder, cycle number unchanged; a student joins B1.7 (roster import) mid-cycle → plan and reminders unchanged, roster count +1; bot restarted Saturday 16:59 (up 17:03).
  - Week 4: power cut Sunday 09:58–10:10 (with B2.2's plan approved at 09:57); a human TA posts IE6's Saturday reminder first; a Tuesday meeting called, one excuse, attendance entered.
  - Checks: every scheduled step ran once or is listed as skipped; no message twice (idempotency keys unique among `sent`); nothing to any main group that was not an approved plan, an allowed reminder or an approved fixed link; no supplementary without the GV's approval; `checkSends` limits (per minute, thread spacing, quiet hours); sandbox sheets changed only inside the bot's blocks; the four facts expected and no others; Phase 0 week still passes.
- [ ] **Step 2: Run** `npx vitest run apps/bot/src/simulation/phase1-month.test.ts` — fix failures in the owning task's code (not in the simulation), re-run until PASS.
- [ ] **Step 3: Run** `npm run typecheck && node apps/bot/dist/main.js simulate --phase 1` → exit 0 and a Vietnamese/English summary; `node apps/bot/dist/main.js self-test` → PASS; `npm run check` → PASS.
- [ ] **Step 4: Final review** of the whole branch against this plan and §3 (a fresh reviewer, review-focus list above first); fix what can hurt in the first weeks, park the rest in the closeout list.
- [ ] **Step 5: Commit** `git commit -m "Add the Phase 1 four-week simulation"`; then merge `build/phase-1` into `main`, push, `gh run list --branch main --limit 5` until green and the release appears (`gh release list`). Phase 1 is done when this passes (Tri, 19/12: no fixed shadow week).

---

## Decisions made in this plan

The spec leaves these open; each is the default until Tri or cô Hà says otherwise.

1. **Domain code lives in `packs/linglot/src/domain/` and `src/sheets/`**, not `packs/linglot/domain/` (§2): the pack's `tsconfig` compiles `src`, `features` and `test` only.
2. **Timetables, classes and staff are entered by command in the control room** (approved preview) and live in pack tables (base §6.2). Phase 1 does not import timetables from the KẾ HOẠCH tab; its format is not known yet (N-4).
3. **Time-relative steps run from a once-a-minute `tick` job per feature with a step ledger**, not per-class cron jobs or one-off timers: a feature cannot call `scheduler.regenerate()`, per-class jobs follow the registry's class list rather than the timetable, and a tick reads current data, so a cancelled or moved session is never acted on at its old time.
4. **Every step has a closing time** and is skipped (and reported in the digest) when the bot was down past it: T−15 nudge until T−5, T−5 alert until T+30, report nudge until end+3 h, Saturday reminder until 20:00 (parent §6.12), plan post until Sunday 10:00, GV-5 day-before until 21:00, T−60 until T.
5. **Session id `<classId>-<yyyy-mm-dd>-<hhmm>`**, the same as the Zoom attendance handoff's `sessionId`, so the two bots name a session the same way.
6. **Changed timetables mark old sessions `superseded`** (row kept, never watched), not deleted.
7. **Data commands (timetable, staff, meetings) are approved by BQL in the control room** in confirm and auto (`requiresApproval: { role: "bql" }`); in shadow the reply shows the preview and changes nothing. So `classes-timetable` and `staff` must be switched on before classes can be entered; they have no outside effect and are the first to switch (guide, Task 14).
8. **Free-form timetable text goes to the fast tier only for addressed messages from BQL or admin**, and its result is always shown as the same preview approval; AI failure answers with the exact command to type.
9. **Lapse facts are stored now** (`p_linglot_lapses`, no amounts); the ledger and BQL's weekly list stay Phase 4. Watch facts (link, report) are recorded in every mode except off, flagged `shadow` while the feature is in shadow and shown as "(nháp)"; weekly-plan facts only outside shadow, because in shadow the GV was never asked.
10. **The `Score` entity waits for Phase 2**; report star ratings are stored with the session report.
11. **One DM per lesson report** lists everything missing (recording link, workbook, unreadable lines) instead of separate DMs for GV-3, GV-4 and GV-7.
12. **GV-7 fill:** the bot appends a missing GV CHÍNH block on the GV's "ok" and writes attendance only into an existing date column; it never creates a column.
13. **Plan approval closes at Sunday 10:00**; a later "ok" posts nothing (the post step checks the clock and the outbox deadline). The GV and BQL can still post by hand.
14. **GV corrections** are read from the answered approval (core table `asks`, read-only), applied by the fast tier and shown again as a new approval; three rounds at most, then BQL is told.
15. **Supplementary material is collected from the GV's DMs** between the Thursday ask and Saturday 18:00; silence means a plan without supplementary, marked as such (F-11 default).
16. **KẾ HOẠCH header week number** ("TUẦN n") counts weeks since the class's start date.
17. **Staff DM reachability uses failed DMs as the signal** (no friend-status call in the core channel, no `send.failed` event, and the pack reads the core outbox table read-only); see Core gaps.
18. **Meeting attendance is entered by command** ("họp: vắng …; muộn …"); the next morning's digest asks for it when missing. Excuses are recognised only in DMs from staff on the meeting day.
19. **Phase simulation lives in `apps/bot/src/simulation/phase1-month.ts`** like the Phase 0 week, runs in CI as a test, and from the CLI as `simulate --phase 1`.
20. **Fast-tier prompts live in `packs/linglot/prompts/<id>.v1.md`** (the release build copies them); every AI call has a rule-based or ask-the-person fallback.
21. **1-1 classes (F-10 default)** follow the same rhythm; their "main group" is the 1-1 group.
22. **Load order:** `group-registry, classes-timetable, staff, teacher-watch, weekly-plan, reminders, meetings, control-room`.
23. **Phase 0's `group-registry.sheets`** is copied once into the class table; the registry reads the class table first and the setting second, so a rollback to Phase 0 still finds the links.
24. **Feature docs follow the existing ones**: Vietnamese, with every command and message also in English; the guides are updated in both `docs/huong-dan/` and `docs/guides/`.
25. **Release:** Phase 1 merges to `main` after Task 15's final review, per Tri's exit criterion (built, reviewed, released, 4-week simulation green).

### Core gaps (not built; the features degrade as noted)

- No friend-status call for staff DMs → decision 17.
- A send that fails for good raises no event of its own (no `send.failed`; Task 5) → `staff` watches for the `send-failed:<thread>` alert key and then reads that thread's latest `failed` outbox row; `send.skipped` is consumed as an event. Skips by the test allow-list and "uncertain delivery" failures are not counted. See decision 17.
- `staff` reads the core `outbox` table directly (Task 5; read-only: `thread_id`, `thread_kind`, `state`, `reason`, `sent_at`, `updated_at`, `seq`) instead of consuming `send.done`: a later good DM to the same thread clears the person from the unreachable list. A change to the outbox schema breaks this read; the staff tests guard it. See decision 17.
- The core never runs a guess on a typo in a word shorter than five letters (Task 5) → "danh sach nhan vein" gets "Ý cô là “Danh sách nhân viên”?" and the staff list runs after "đúng"; Telex residue ("danh sachs nhaan vieen") still runs at once. Change commands never run on a guess either way.
- An approval answered after its deadline is announced as approved before the expiry timer runs (closeout backlog, `ask.ts:270`) → fixed in core as Task 2 step 6; weekly-plan still guards its own post (decision 13).
- Role-only approvals for a class go to the control room (closeout backlog) → Phase 1 approvals for a GV name the GV's Zalo id.
- An action is not told whether its message was addressed to the bot (Task 4) → `class.freeform` reads the archived text of its own message (core table `messages`, read-only) and counts a DM or a text that starts with one of `pipeline.names`. An @mention or a quote of the bot is not stored in the archive, so such a request counts as not addressed: no AI call and no reply (the person can write "Linglot, …" or type the exact command).
- The AI gateway reads prompts from `<assetsRoot>/prompts`, and a development run's `assetsRoot` (`packages/core`) has none (Task 4) → outside a release bundle (which copies `packs/linglot/prompts`) the free-form path always takes the AI-failure reply with the exact commands to type; the typed commands work everywhere.
- Rule intents have no priority: the core takes the first pattern that matches, in feature registration order (Task 4) → `classes-timetable` is registered last in `packs/linglot/src/index.ts` and its free-form catch-all is the pack's last rule, kept to timetable words; a new feature goes before it (a test guards both).
- The outbox only flags a message past its deadline as late (`send.late`); it still sends it after a restart unless the channel was down for more than two hours (Task 10) → `weekly-plan` observes `send.late` and cancels its own queued plan post through `LinglotServices.cancelQueued` (a pack service over the platform outbox), then raises one alert.
- The Zalo channel refuses `images` and `files` on send (`NotSupportedError`), and a pack cannot download media (`Platform.channel` has no `downloadMedia`) (Task 10) → the Sunday post passes the stored attachment reference as `images`/`files`, which the fake channel records; on the real channel the text of the plan and of the text items goes out and the photo and file items fail and are reported by the platform's send-failed alert, so the TA posts them by hand until the core supports it.
- An approval cannot be withdrawn (`AskPort` has no cancel), so a corrected plan leaves the earlier approval open (Task 10) → `plan.post` ignores an approval of a superseded round (the draft's nonce is no longer the current one) and tells the GV; a bare "ok" with two open approvals is answered by the core with "write the code".
- An approval answered with words that are neither yes nor no stays open and keeps the text only as a note (`asks.notes_json`); state `answered` exists only for questions (Task 10) → corrections are read from three places: the direct message itself (observer), the ask's notes, and `answered` text when it appears.

### Backlog items folded into tasks

- Group-registry sync deactivates a pinned group on one omission → Task 4.
- Digest marks alerts reported on a duplicate run; fixed times in control-room texts → Task 13.
- Duplicate main groups before family sends → Task 1 (`mainGroupOf`), used by every main-group post.
