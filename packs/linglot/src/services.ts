import { dirname, join } from "node:path";
import { classesAfter, classOpen, isAsked, KEPT_MEDIA, pauseClasses, runningAfter, startAll, startReach, startState, type AlertEvent, type Broadcasts, type CommandBus, type Mode, type OutboxSettings, type Platform, type Requester, type StartReach, type StartState, personaOf } from "@linglot/core";
import { GradingAccuracy } from "./domain/accuracy.js";
import { SessionCalendar } from "./domain/calendar.js";
import { ClassStore } from "./domain/classes.js";
import { FeatureReads, type FamiliesWaiting, type SkippedStep, type StatsState, type UnreadScreenshot } from "./domain/feature-reads.js";
import type { LinglotEmit } from "./domain/events.js";
import { ClaimStore } from "./domain/claims.js";
import { ExamStore } from "./domain/exams.js";
import { Families } from "./domain/families.js";
import { ImportStore } from "./domain/imports.js";
import { MakeUpStore } from "./domain/makeups.js";
import { SheetProblems } from "./domain/sheet-problems.js";
import { TeacherTasks } from "./domain/teacher-tasks.js";
import { Attendance } from "./domain/attendance.js";
import { FlagStore } from "./domain/flags.js";
import { GradingStore } from "./domain/gradings.js";
import { Library } from "./domain/library.js";
import { AnswerKeyStore, ClassBooks } from "./domain/keys.js";
import { LapseDecisions } from "./domain/lapse-decisions.js";
import { LapseLog } from "./domain/lapses.js";
import { NoteStore } from "./domain/notes.js";
import { HandMarked } from "../features/hand-marked/store.js";
import { Notebook } from "../features/notebook/engine.js";
import { SolvedKeys } from "./domain/solved-keys.js";
import { TestCycles } from "./domain/tests.js";
import { NoticeStore } from "./domain/notices.js";
import { DEFAULT_HOURS, People, type WorkingHours } from "./domain/people.js";
import { ScoreStore } from "./domain/scores.js";
import { DEFAULT_WEEK_TIMES, SubmissionStore, type WeekTimes } from "./domain/submissions.js";
import { HomeworkSite } from "./domain/homework-site.js";
import { WeekStore } from "./domain/weeks.js";
import type { RosterSource } from "./roster/sheet-source.js";
import { GoogleSheetRoster } from "./roster/sheet-source.js";
import { Operations, type AskedOperations, type AskOperations } from "./operations.js";
import { ClassSheets, DEFAULT_SHEET_POLICY, type SheetPolicy } from "./sheets/class-sheets.js";
import { GoogleSheetsClient, type SheetsPort } from "./sheets/client.js";
import { GoogleAuth, SHEETS_SCOPE } from "./sheets/google-auth.js";
import { GoogleKey } from "./sheets/google-status.js";
import { StudentStore } from "./students.js";

/** What the pack's features share. Built once per bot by the pack. */
export type LinglotServices = {
  students: StudentStore;
  roster: RosterSource;
  /** Classes, their timetables and breaks, and the class roles they mirror. */
  classes: ClassStore;
  /** The sessions of every class, generated from the timetables. */
  calendar: SessionCalendar;
  /** The weeks of each class (plan, supplementary material) and their homework. */
  weeks: WeekStore;
  /** The site where classes do their Workbook on the screen: `refresh` asks it, `fresh` says whether its last answer still holds. */
  site: HomeworkSite;
  /** Who is staff of a class, who hears of what first (routing), working hours, and staff not reachable by DM. */
  people: People;
  /** Facts for BQL about steps done late or not at all (never an amount). */
  lapses: LapseLog;
  /** Which child a family thread is about (confirmed mappings only, M23) and paused nudges. */
  families: Families;
  /** Homework received: late flag, the week it counts in, marks and extensions by the GV or TA. */
  submissions: SubmissionStore;
  /** Scores of each week, and the Điều 16 levels (`k12Level`). */
  scores: ScoreStore;
  /** What families told Vinh (absence, excuse, extension, dispute, question) and leads. */
  notices: NoticeStore;
  /** Answer keys by book and page: drafted, approved once by a GV, fixed as new versions (Phase 3). */
  keys: AnswerKeyStore;
  /** Pages the teachers said have no key, and the provisional keys Vinh solved for them. */
  solved: SolvedKeys;
  /** The book each class works from (setting `answer-keys.books`, or the GV's answer). */
  books: ClassBooks;
  /** The books themselves, page by page, as they were sent once. */
  library: Library;
  /** The bot's gradings (sent to the teachers, returned by them) and where a teacher disagreed with the bot. */
  gradings: GradingStore;
  /** Risk flags about students (Phase 4): facts with dated evidence and an article, never a label. */
  flags: FlagStore;
  /** Who missed which session: report absentees matched to the class list, a person's corrections, family notices (excused). */
  attendance: Attendance;
  /** BQL's decisions on the lapse facts (confirmed, dismissed, or pending). */
  lapseDecisions: LapseDecisions;
  /** What the management taught Vinh to answer, with scope, audience and expiry. */
  notes: NoteStore;
  /** Vinh's notebook: asking people (`ask`, `openQuestionsFor`), what he remembers (`memoryFor`), what he could not do (`note`). */
  notebook: Notebook;
  /** Midterm and final tests of each class's cycle, and what was entered for them. */
  tests: TestCycles;
  /** How well the bot grades: per level, the GV's agreement over four weeks (shown, never a condition). */
  accuracy: GradingAccuracy;
  /** What teachers were asked to do and how far the follow-up has come. Open one with `tellTeachers`; teacher-watch follows up. */
  teacherTasks: TeacherTasks;
  /** The students each class's teacher marks by hand in a week (hand-marked); grading leaves their Workbook to the teacher. */
  handMarked: HandMarked;
  /** "Em nộp rồi" about work done on a site: stops the questions, never a mark. */
  claims: ClaimStore;
  /** Which results of K12 and the LINGLOT web page were sent for a class's week. */
  imports: ImportStore;
  /** Make-up lessons: proposed, ordered by the management, given by the teacher. */
  makeups: MakeUpStore;
  /** When a class sits its midterm and final, as its plan or a teacher said. */
  exams: ExamStore;
  /** What looked wrong in a class's file, each said once to its teachers. */
  sheetProblems: SheetProblems;
  /**
   * Puts something to the operations group: a question, or a post (`send`) that goes out only once cô Hà or cô Hiền approves
   * ("duyệt", "sửa: …", "không"). A message to a class's main group sent without a clearance is put there by itself.
   */
  askOperations: (q: AskOperations) => AskedOperations;
  /** The class spreadsheets: block-only writes, kept human edits, drafts in shadow, a retry queue (feature design §3.7). */
  sheets: ClassSheets;
  /** Steps of every feature's ledger that were skipped (read-only). */
  steps: { skippedSince: (d: Date) => SkippedStep[] };
  /** Result screenshots of a class's week that scores-capture could not read: lines for the GV in the Monday draft (read-only). */
  unreadScreenshots: (classId: string, isoWeek: string) => UnreadScreenshot[];
  /** Family messages the parent-response watch handed to a person in [from, to), per class and GV (read-only). */
  unansweredBetween: (from: Date, to: Date) => { classId: string; gvId?: string; count: number }[];
  /** Where a class's weekly stats about `isoWeek` stand (weekly-stats), undefined when none were made (read-only). */
  statsState: (classId: string, isoWeek: string) => StatsState | undefined;
  /** Whether he cannot tell yet what the staff posted in a main group since then (post-check; read-only). */
  postsUnknown: (groupId: string, since: Date) => boolean;
  /** Per class, family messages still waiting for a person and passed-on questions not answered (handoff; read-only). */
  familiesWaiting: () => FamiliesWaiting[];
  /** The weeks whose plan waits for the GV's approval (read-only). */
  /** Where pictures a feature draws (a statistics table) are kept until they are sent, beside the downloaded photos. */
  drawnDir: string;
  /** Emits one of the pack's events (LINGLOT_EVENTS); handler failures are logged, never thrown. */
  emit: LinglotEmit;
  channel: Platform["channel"];
  /** Waits between two requests to Zalo, as a person does who opens one chat after the other. */
  pause: (ms: number) => Promise<void>;
  archive: Platform["archive"];
  pinned: Platform["pinned"];
  alerts: Platform["alerts"];
  health: Platform["health"];
  /** The platform's settings, read only (for texts built from several scopes). */
  settings: Pick<Platform["settings"], "effective" | "fields" | "overrides" | "scopeNames">;
  /** Following a broadcast started from the control room. */
  broadcasts: Pick<Broadcasts, "progress" | "state" | "canFinishBeforeQuiet">;
  /** Confirms a broadcast the control room made (the approval of its preview is the confirmation). Any other broadcast is refused. */
  confirmBroadcast: (id: string, by: string) => void;
  /**
   * The feature's mode now. With `classId`: "shadow" too while Vinh was started for other classes only, so nothing about this
   * class counts as said or asked.
   */
  modeOf: (feature: string, classId?: string) => Mode;
  /** True while a command runs that a person said yes to, though the feature only drafts what it does by itself. */
  askedInTrial: (feature: string, classId?: string) => boolean;
  /** The one start switch: what runs and drafts now, what a start would reach, the start itself, and back to drafts. */
  start: {
    state: () => StartState;
    /** `classes` empty: every class. What would then really run, for which classes, and the groups that would get messages. */
    preview: (classes: string[]) => { state: StartState; running: StartState["running"]; classes: string[]; reach: StartReach };
    run: (classes: string[], by: Requester) => StartState;
    /** No class named: everything. */
    pause: (by: Requester, classes?: string[]) => { state: StartState; withdrawn: number };
  };
  /** The Google key: whether the class files can be opened, and the address to share them with (never the key). */
  google: Pick<GoogleKey, "status" | "email">;
  /** Takes an approval still waiting back (nothing runs). False when it is not waiting any more. */
  closeAsk: (askId: string) => boolean;
  /** Runs an action through the command bus (permission, mode, approval and audit apply). */
  run: CommandBus["run"];
  /** Raises an alert on the platform's bus (deduped by key). */
  alert: (e: AlertEvent) => void;
  /** Announces that a group's classification changed. */
  groupClassified: (e: { groupId: string; kind: string; classId?: string }) => void;
  /** Names of work in progress, so a job and a command never sync at the same time. */
  busy: Set<string>;
  /** When sending was stopped ("dừng gửi") and by whom; undefined while the bot sends normally. */
  sendingStopped: () => { at: Date; by: string } | undefined;
  /**
   * "Dừng gửi": holds every send except to the control group and staff DMs, and cancels every running broadcast.
   * Returns how far each cancelled broadcast had got. Safe to repeat.
   */
  stopSending: (by: string) => { sent: number; total: number }[];
  /** Why Zalo's refusal of the account holds every send, if it does ("tiếp tục gửi" lifts it too). */
  accountHeld: () => { vi: string; en: string } | undefined;
  /** "Tiếp tục gửi", after its approval: sending goes on, and a hold set when Zalo refused the account is lifted. */
  resumeSending: () => void;
  /** The codes of the approvals still waiting for an answer (#A1, #A4), oldest first. */
  openApprovals: () => string[];
  /**
   * Cancels a message of `feature` that still waits in the outbox, so it is never sent (the outbox itself only flags a
   * message past its deadline as late). False when the message is not that feature's, or is no longer waiting.
   */
  cancelQueued: (outboxId: string, feature: string, reason: string) => boolean;
  /** Cancels everything still waiting for a group (it was taken out). Returns how many messages. */
  cancelForGroup: (groupId: string, reason: string) => number;
};

export type LinglotPackOptions = {
  /** Replaces the Google Sheets roster (tests, manual import). */
  roster?: RosterSource;
  /** Replaces Google Sheets for the class sheets service (tests use `FakeSheets`). */
  sheets?: SheetsPort;
};

/**
 * The ids in machine.yaml `admins` hold the admin role. One removed from the file loses it, but only when this sync
 * gave it: an admin role granted on the admin page stays.
 */
function syncMachineAdmins(platform: Platform): void {
  const wanted = new Set(platform.admins());
  const granted = (platform.db.prepare("SELECT person_id FROM p_linglot_role_sources WHERE role = 'admin' AND source = 'machine'").all() as { person_id: string }[]).map((r) => r.person_id);
  for (const id of granted) {
    if (wanted.has(id)) continue;
    platform.directory.revokeRole(id, "admin");
    platform.db.prepare("DELETE FROM p_linglot_role_sources WHERE person_id = ? AND role = 'admin' AND source = 'machine'").run(id);
  }
  for (const id of wanted) {
    if (granted.includes(id)) {
      platform.directory.grantRole(id, "admin");
      continue;
    }
    // Already an admin by another route: nothing to track, and it must survive the file changing.
    if (platform.directory.hasRole(id, "admin")) continue;
    platform.directory.grantRole(id, "admin");
    platform.db.prepare("INSERT OR IGNORE INTO p_linglot_role_sources (person_id, role, source) VALUES (?, 'admin', 'machine')").run(id);
  }
}

/** The setting `staff.defaultHours`; the built-in hours while the staff feature is not loaded. */
function defaultHoursOf(platform: Platform): WorkingHours {
  try {
    return platform.settings.effective<{ defaultHours: WorkingHours }>("staff").defaultHours;
  } catch {
    return { ...DEFAULT_HOURS };
  }
}

/** Who is asked for a class's work in its main teacher's place (setting `teacher-watch.asked` of the class); "" when nobody is named. */
function askedInstead(platform: Platform, classId: string): string {
  try {
    return platform.settings.effective<{ asked: string }>("teacher-watch", classId).asked;
  } catch {
    return "";
  }
}

/**
 * The times that close a class's week: the Saturday deadline from `weekly-plan.saturdayDeadline` (per class), the
 * Sunday close from `weekly-stats.weekClosesAt` once that feature exists; the built-in times otherwise.
 */
function weekTimesOf(platform: Platform, classId: string): WeekTimes {
  const set = (scope: string): Partial<WeekTimes> => {
    try {
      return platform.settings.effective<Partial<WeekTimes>>(scope, classId);
    } catch {
      return {};
    }
  };
  const stats = set("weekly-stats");
  return {
    saturdayDeadline: set("weekly-plan").saturdayDeadline ?? DEFAULT_WEEK_TIMES.saturdayDeadline,
    weekClosesAt: stats.weekClosesAt ?? DEFAULT_WEEK_TIMES.weekClosesAt,
    lateCounts: stats.lateCounts === true,
  };
}

/** What Vinh may write in a class's file (settings of `classes-timetable`, per class); his own tab only when it is not loaded. */
function sheetPolicyOf(platform: Platform, classId: string): SheetPolicy {
  try {
    const { ownTab, writePeopleTabs } = platform.settings.effective<SheetPolicy>("classes-timetable", classId);
    return { ownTab, writePeopleTabs };
  } catch {
    return DEFAULT_SHEET_POLICY;
  }
}

/** False while the hand-marked feature is off (or not loaded): grading then marks every student's work. */
function handMarkedOn(platform: Platform): boolean {
  try {
    return platform.modes.get("hand-marked") !== "off";
  } catch {
    return false;
  }
}

/** The book of each level (the setting `answer-keys.books`); none while the answer-keys feature is not loaded. */
function siteUrl(platform: Platform): string {
  try {
    return platform.settings.effective<{ url: string }>("homework-site").url;
  } catch {
    return ""; // the feature is not loaded, and then there is no key either
  }
}

function levelBooks(platform: Platform): Record<string, string> {
  try {
    return platform.settings.effective<{ books: Record<string, string> }>("answer-keys").books;
  } catch {
    return {};
  }
}

/** What a class nobody has set up starts with: the course length of the timetable's settings (the built-in one while it is not loaded). */
function newClassOf(platform: Platform): { cycleLength?: number } {
  try {
    return { cycleLength: platform.settings.effective<{ cycleLength: number }>("classes-timetable").cycleLength };
  } catch {
    return {};
  }
}

/** `sheetsOf(classes)`: the spreadsheet of each class (the class table first, then the Phase 0 setting). */
export function buildServices(platform: Platform, o: LinglotPackOptions, sheetsOf: (classes: ClassStore) => Record<string, string>): LinglotServices {
  // Roles of the Linglot pack (M10); the core only knows admin, bql and staff.
  platform.directory.registerRoles(["gv", "ta", "hs", "ph", "chuyen_mon"]);
  syncMachineAdmins(platform);
  const fire = (p: Promise<void>): void => void p.catch((err: unknown) => platform.log.error({ err: err instanceof Error ? err.message : String(err) }, "event handler failed"));
  const emit: LinglotEmit = (name, payload) => fire(platform.events.emit(name, payload));
  const classes = new ClassStore({ db: platform.db, clock: platform.clock, directory: platform.directory, emit, newClass: () => newClassOf(platform) });
  const roster =
    o.roster ??
    new GoogleSheetRoster({
      serviceAccountJson: () => platform.secrets.get("GOOGLE_SA_JSON"),
      sheets: () => sheetsOf(classes),
      fetch: platform.fetch,
      now: () => platform.clock.now().getTime(),
    });
  const sheetsAuth = new GoogleAuth({ serviceAccountJson: () => platform.secrets.get("GOOGLE_SA_JSON"), fetch: platform.fetch, now: () => platform.clock.now().getTime(), scope: SHEETS_SCOPE });
  const sheetsPort = o.sheets ?? new GoogleSheetsClient({ token: () => sheetsAuth.token(), fetch: platform.fetch });
  const alert = (e: AlertEvent): void => fire(platform.events.emit("alert.raised", e));
  const reads = new FeatureReads({ db: platform.db });
  const students = new StudentStore(platform.db, platform.clock, emit);
  const calendar = new SessionCalendar({ db: platform.db, clock: platform.clock, classes, emit });
  const families = new Families({ db: platform.db, clock: platform.clock, directory: platform.directory, emit });
  const operations = new Operations({ platform, alert });
  const scores = new ScoreStore({ db: platform.db, clock: platform.clock, emit });
  const weeks = new WeekStore({ db: platform.db, clock: platform.clock, emit });
  const site = new HomeworkSite({
    db: platform.db, clock: platform.clock, weeks, scores, students, fetch: platform.fetch, key: () => platform.secrets.get("HOMEWORK_SITE_KEY"),
    url: () => siteUrl(platform), warn: (what, message) => platform.log.warn(what, message),
  });
  const notices = new NoticeStore({ db: platform.db, emit });
  const gradings = new GradingStore({ db: platform.db, clock: platform.clock, emit });
  const people = new People({ db: platform.db, clock: platform.clock, directory: platform.directory, classes, defaultHours: () => defaultHoursOf(platform), titles: () => personaOf(platform.settings).titles, asked: (classId) => askedInstead(platform, classId) });
  platform.directory.implyRoles((id, granted) => people.impliedRoles(id, granted));
  const google = new GoogleKey({ auth: sheetsAuth, now: () => platform.clock.now().getTime() });
  google.email();
  const setMode = (f: string, classId?: string): Mode => {
    const mode = platform.modes.get(f);
    return (mode === "auto" || mode === "confirm") && !classOpen(platform.settings, classId) ? "shadow" : mode;
  };
  const askedInTrial = (f: string, classId?: string): boolean => isAsked(f) && setMode(f, classId) === "shadow";
  const modeOf = (f: string, classId?: string): Mode => (askedInTrial(f, classId) ? "auto" : setMode(f, classId));
  /**
   * The weekly statistics in a class's file (setting `weekly-stats.writeOwnTab`) follow the homework he takes in there, not the Monday
   * posts, which may still be drafts: the figures are true wherever he receives the work.
   */
  const sheetModeOf = (f: string, classId?: string): Mode =>
    f !== "weekly-stats" ? modeOf(f, classId) : platform.modes.get(f) === "off" || !platform.settings.effective<{ writeOwnTab: boolean }>(f, classId).writeOwnTab ? "off" : modeOf("submissions", classId);
  const startDeps = { modes: platform.modes, settings: platform.settings, directory: platform.directory, withdraw: (features: string[], threads?: string[]) => platform.outbox.cancelFeatures(features, "paused: back to drafts", threads) };
  const notes = new NoteStore({ db: platform.db, clock: platform.clock, emit });
  const notebook = new Notebook({
    db: platform.db, clock: platform.clock, directory: platform.directory, settings: platform.settings, classes, calendar, students, families, people, notes, pinned: platform.pinned,
    mode: () => platform.modes.get("notebook"), run: (cmd) => platform.commands.run(cmd), emit, log: platform.log,
  });
  return {
    students,
    roster,
    classes,
    calendar,
    weeks,
    site,
    people,
    notebook,
    lapses: new LapseLog({ db: platform.db, clock: platform.clock, emit }),
    families,
    submissions: new SubmissionStore({ db: platform.db, clock: platform.clock, emit, times: (classId) => weekTimesOf(platform, classId) }),
    scores,
    notices,
    flags: new FlagStore({ db: platform.db, clock: platform.clock, emit }),
    attendance: new Attendance({ db: platform.db, clock: platform.clock, calendar, students, notices }),
    lapseDecisions: new LapseDecisions({ db: platform.db, clock: platform.clock, emit }),
    notes,
    tests: new TestCycles({ db: platform.db, clock: platform.clock, classes, calendar, scores, students }),
    keys: new AnswerKeyStore({ db: platform.db, clock: platform.clock, emit }),
    solved: new SolvedKeys({ db: platform.db, clock: platform.clock, emit }),
    books: new ClassBooks({ db: platform.db, clock: platform.clock, configured: () => levelBooks(platform) }),
    gradings,
    accuracy: new GradingAccuracy({ db: platform.db, clock: platform.clock, gradings }),
    teacherTasks: new TeacherTasks({ db: platform.db, clock: platform.clock }),
    handMarked: new HandMarked({ db: platform.db, clock: platform.clock, students, families, active: () => handMarkedOn(platform) }),
    claims: new ClaimStore({ db: platform.db, clock: platform.clock }),
    imports: new ImportStore({ db: platform.db, clock: platform.clock }),
    makeups: new MakeUpStore({ db: platform.db, clock: platform.clock }),
    exams: new ExamStore({ db: platform.db, clock: platform.clock }),
    sheetProblems: new SheetProblems({ db: platform.db, clock: platform.clock }),
    askOperations: (q) => operations.ask(q),
    sheets: new ClassSheets({ port: sheetsPort, db: platform.db, clock: platform.clock, classes, alert, modeOf: sheetModeOf, policy: (classId) => sheetPolicyOf(platform, classId) }),
    steps: { skippedSince: (d) => reads.skippedSince(d) },
    statsState: (classId, isoWeek) => reads.statsStateOf(classId, isoWeek),
    postsUnknown: (groupId, since) => reads.postsUnknown(groupId, since),
    familiesWaiting: () => reads.familiesWaiting(),
    unansweredBetween: (from, to) => reads.unansweredBetween(from, to),
    unreadScreenshots: (classId, isoWeek) => reads.unreadScreenshots(classId, isoWeek),
    library: new Library({ db: platform.db, clock: platform.clock, dir: join(dirname(dirname(platform.db.name)), "media", KEPT_MEDIA, "books") }),
    drawnDir: join(dirname(platform.db.name), "media", "drawn"),
    emit,
    channel: platform.channel,
    pause: (ms) => platform.clock.sleep(ms),
    archive: platform.archive,
    pinned: platform.pinned,
    alerts: platform.alerts,
    health: platform.health,
    settings: platform.settings,
    broadcasts: platform.broadcasts,
    confirmBroadcast: (id, by) => {
      const row = platform.db.prepare("SELECT feature FROM broadcasts WHERE id = ?").get(id) as { feature: string } | undefined;
      if (row?.feature !== "control-room") throw new Error("Only a broadcast of the control room may be confirmed here");
      platform.broadcasts.confirm(id, by);
    },
    modeOf, askedInTrial,
    start: {
      state: () => startState(startDeps),
      preview: (classes) => {
        const state = startState(startDeps);
        const after = classesAfter(state, classes);
        return { state, running: runningAfter(state, classes), classes: after, reach: startReach(platform.directory, after) };
      },
      run: (classes, by) => startAll(startDeps, classes, by),
      pause: (by, named = []) => pauseClasses(startDeps, named, classes.list({ status: "active" }).map((c) => c.id), by),
    },
    google,
    closeAsk: (askId) => platform.ask.withdraw?.(askId) === true,
    run: (cmd) => platform.commands.run(cmd),
    alert,
    groupClassified: (e) => fire(platform.events.emit("group.classified", e)),
    busy: new Set(),
    sendingStopped: () => {
      if (!platform.settings.effective<OutboxSettings>("outbox").paused) return undefined;
      const o = platform.settings.overrides("outbox").find((r) => r.path === "paused" && r.classId === "");
      return { at: new Date(o?.setAt ?? platform.clock.now().toISOString()), by: o?.setBy ?? "" };
    },
    stopSending: (by) => {
      platform.settings.setOverride("outbox", "paused", true, by, "dừng gửi / stop sending");
      const running = platform.db.prepare("SELECT id FROM broadcasts WHERE state IN ('running', 'pending_confirmation') ORDER BY created_at").all() as { id: string }[];
      return running.map(({ id }) => {
        platform.broadcasts.cancel(id, by);
        const p = platform.broadcasts.progress(id);
        return { sent: p.sent, total: p.total };
      });
    },
    accountHeld: () => platform.sendHold.reason(),
    resumeSending: () => {
      platform.settings.clearOverride("outbox", "paused");
      platform.sendHold.lift();
    },
    openApprovals: () =>
      (platform.db.prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' ORDER BY created_at").all() as { code: string }[]).map((r) => r.code),
    cancelForGroup: (groupId, reason) => platform.outbox.cancelWaiting(groupId, "", reason),
    cancelQueued: (outboxId, feature, reason) => {
      const row = platform.db.prepare("SELECT feature, state FROM outbox WHERE id = ?").get(outboxId) as { feature: string; state: string } | undefined;
      if (row?.feature !== feature || row.state !== "queued") return false;
      platform.outbox.cancel(outboxId, reason);
      return true;
    },
  };
}
