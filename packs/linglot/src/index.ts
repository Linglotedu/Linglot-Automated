import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { definePack, type PackDef } from "@linglot/core";
import { answerKeys } from "../features/answer-keys/index.js";
import { classInsight } from "../features/class-insight/index.js";
import { classesTimetable } from "../features/classes-timetable/index.js";
import { controlRoom } from "../features/control-room/index.js";
import { familyQa } from "../features/family-qa/index.js";
import { fridayProgress } from "../features/friday-progress/index.js";
import { weeklyStats } from "../features/weekly-stats/index.js";
import { grading } from "../features/grading/index.js";
import { handoff } from "../features/handoff/index.js";
import { groupRegistry, REGISTRY_DEFAULTS, registrySheets, type RegistrySettings } from "../features/group-registry/index.js";
import { reminders } from "../features/reminders/index.js";
import { knowledgeNotes } from "../features/knowledge-notes/index.js";
import { lateStudents } from "../features/late-students/index.js";
import { zoomAttendance } from "../features/zoom-attendance/index.js";
import { makeUp } from "../features/make-up/index.js";
import { resultsImport } from "../features/results-import/index.js";
import { handMarked } from "../features/hand-marked/index.js";
import { lapsesLedger } from "../features/lapses-ledger/index.js";
import { monthlyReport } from "../features/monthly-report/index.js";
import { testCycles } from "../features/test-cycles/index.js";
import { notebook } from "../features/notebook/index.js";
import { riskFlags } from "../features/risk-flags/index.js";
import { staff } from "../features/staff/index.js";
import { scoresCapture } from "../features/scores-capture/index.js";
import { nudges } from "../features/nudges/index.js";
import { submissions } from "../features/submissions/index.js";
import { teacherWatch } from "../features/teacher-watch/index.js";
import { weeklyPlan } from "../features/weekly-plan/index.js";
import { LINGLOT_EVENTS } from "./domain/events.js";
import { openable, photosSelfTest } from "./media/photos.js";
import { pagesSelfTest } from "./media/pages.js";
import { levelOf } from "./domain/classes.js";
import { recognizeGroup } from "./recognition.js";
import { packMigrations } from "./migrations.js";
import { checkFamilyReply } from "./conversation/grounding.js";
import { chatPages } from "./conversation/chat-pages.js";
import { SKILLS } from "./conversation/skills.js";
import { conversationState } from "./conversation/state.js";
import { buildServices, type LinglotPackOptions, type LinglotServices } from "./services.js";

export { recognizeGroup, type Recognition, type RecognitionConfig } from "./recognition.js";
export { zClassId, type ClassId } from "./class-id.js";
export { matchStudent, type Match, type MatchThresholds, type RosterName } from "./matching.js";
export { inferMemberRole, looksLikeStaffName, staffNameOf, type InferredRole, type MemberInfoInput } from "./member-roles.js";
export { parseDanhSach, type RosterEntry } from "./roster/danh-sach.js";
export { CsvRoster, GoogleSheetRoster, RosterNotConfigured, parseCsv, type RosterSource } from "./roster/sheet-source.js";
export { StudentStore, diffRoster, type RosterDiff, type StudentRecord } from "./students.js";
export type { LinglotServices, LinglotPackOptions } from "./services.js";
export { ClassStore, type ClassBreak, type ClassLevel, type ClassRecord, type Slot } from "./domain/classes.js";
export { SessionCalendar, sessionsBetween, sessionIdOf, type ComputedSession, type SessionRecord, type SessionReport, type SessionStatus } from "./domain/calendar.js";
export { LINGLOT_EVENTS, type AssignmentKind, type LinglotEmit, type LinglotEventName, type LinglotEvents } from "./domain/events.js";
export { cronAt, looksLikeReport, parseHm, zoomUrlIn } from "./domain/text.js";
export { WeekStore, mondayOfIsoWeek, type Assignment, type SupplementaryItem, type WeekPatch, type WeekRecord, type WeekStatus } from "./domain/weeks.js";
export { DEFAULT_HOURS, People, type RouteTopic, type Unreachable, type WorkingHours } from "./domain/people.js";
export { DigestReads, type FamiliesWaiting, type SkippedStep, type StatsState, type UnreadScreenshot } from "./domain/digest-reads.js";
export { LAPSE_KINDS, LapseLog, lapseKindOf, type LapseFact, type LapseKind } from "./domain/lapses.js";
export { LapseDecisions, type LapseDecision, type LapseEntry, type LapseState } from "./domain/lapse-decisions.js";
export { FLAG_TYPES, FlagStore, absentRule, fallingRule, missingWorkRule, sameAnswers, type Evidence, type Flag, type FlagState, type FlagType } from "./domain/flags.js";
export { Attendance, absenteeOf, type Absence } from "./domain/attendance.js";
export { NoteStore, audienceFor, type Note, type NoteAudience, type NoteScope } from "./domain/notes.js";
export { TestCycles, midtermOf, type ClosedCycle, type CycleTests, type TestEntries } from "./domain/tests.js";
export { Families, NO_END, type Pause } from "./domain/families.js";
export { TeacherTasks, type TeacherTask, type TeacherTaskStep } from "./domain/teacher-tasks.js";
export { ClaimStore, type Claim } from "./domain/claims.js";
export { ImportStore, type ImportSource, type ResultImport } from "./domain/imports.js";
export { MakeUpStore, type MakeUp, type MissedLesson } from "./domain/makeups.js";
export { ExamStore, type Exam, type ExamKind } from "./domain/exams.js";
export { SheetProblems, type SheetProblem } from "./domain/sheet-problems.js";
export { tellTeachers, type TellTeachers, type ToldTeachers } from "./teachers.js";
export { POST_ACTION, type AskedOperations, type AskOperations, type OperationsPost } from "./operations.js";
export { answerCase, codeOf, escalateDue, handOff, inWorkingHours, relay, workingMinutesBetween, type Handoff, type HandoffInput } from "./conversation/handoff.js";
export { checkFamilyReply, ungrounded, unsupported } from "./conversation/grounding.js";
export { conversationState } from "./conversation/state.js";
export {
  DEFAULT_WEEK_TIMES,
  SubmissionStore,
  nextIsoWeek,
  openWeekAt,
  saturdayDeadlineOf,
  weekClosesAt,
  type ClassifiedBy,
  type NewSubmission,
  type Submission,
  type WeekTimes,
} from "./domain/submissions.js";
export { K12_LEVELS, ScoreStore, k12Level, type K12Level, type Score, type ScoreSource } from "./domain/scores.js";
export { NoticeStore, type NewNotice, type Notice, type NoticeKind } from "./domain/notices.js";
export { ClassSheets, DEFAULT_SHEET_POLICY, type SheetPolicy, type PersonChange, type SheetBlock, type SheetWriteRow, type WriteOutcome } from "./sheets/class-sheets.js";
export { GoogleSheetsClient, NUMBER_FORMAT, type SheetCell, type SheetsPort } from "./sheets/client.js";
export { GoogleKey, type GoogleStatus } from "./sheets/google-status.js";
export { GoogleAuth, SHEETS_READONLY_SCOPE, SHEETS_SCOPE } from "./sheets/google-auth.js";
export { scoreFromSheetCell } from "./sheets/score-cell.js";
export { STEPS_TABLE_SQL, StepLedger, type ClaimResult, type StepOutcome } from "./domain/steps.js";
export { EvalResults, agreementOf, type AgreementGrading, type EvalResult, type LevelAgreement } from "./domain/accuracy.js";
export { evalLine, runGradingEval, truthSchema, type EvalDeps, type EvalPage, type Truth } from "../features/grading/eval.js";
export { GRADING_DEFAULTS, gradingSettingsSchema, type GradingSettings } from "../features/grading/settings.js";

/** `config/defaults.yaml` beside the sources (development). In a release bundle the pack names no file and the host reads the copy that scripts/build-release.mjs puts in `assets/config/linglot.yaml`. */
const here = dirname(fileURLToPath(import.meta.url));
const YAML_CANDIDATE = join(here, "..", "..", "config", "defaults.yaml");
const defaultsYaml = [YAML_CANDIDATE, join(here, "..", "config", "defaults.yaml")].find((p) => existsSync(p));

/** The Linglot pack: roles, the students table and its features. */
export function createLinglotPack(o: LinglotPackOptions = {}): PackDef<LinglotServices> {
  return definePack({
    id: "linglot",
    migrations: packMigrations,
    services: (platform) => buildServices(platform, o, (classes) => registrySheets(platform.settings, classes)),
    // classes-timetable stays last: its free-form catch-all (a class code and timetable words) is the pack's last rule, and
    // the core takes the first rule that matches in this order. A new feature goes before it.
    features: [groupRegistry, controlRoom, staff, teacherWatch, weeklyPlan, reminders, lateStudents, zoomAttendance, submissions, scoresCapture, nudges, fridayProgress, weeklyStats, resultsImport, answerKeys, grading, handMarked, riskFlags, testCycles, makeUp, lapsesLedger, knowledgeNotes, notebook, monthlyReport, handoff, familyQa, classInsight, classesTimetable],
    events: [...LINGLOT_EVENTS],
    // A chuyên môn granted a level ("B2") acts on its classes ("B2.2") under a plain role:chuyen_mon rule.
    classScopes: (classId) => {
      const level = levelOf(classId);
      return level !== undefined ? [level] : [];
    },
    ...(defaultsYaml ? { defaultsYaml } : {}),
    // Draws a sample photo and PDF, makes pages of them and opens a JPEG XL one, so `self-test` (release bundle, Docker image) fails when
    // the image or PDF library does not load on this machine.
    selfTest: async () => {
      await pagesSelfTest();
      await photosSelfTest();
    },
    convertMedia: openable,
    fileAccess: (s) => s.google.status(),
    conversation: { familyFeature: "family-qa", skills: SKILLS, state: conversationState, checkFamilyReply, pages: chatPages, notebook: (s) => s.notebook.port() },
    recognizeGroupKind: (name, settings) => {
      let names = REGISTRY_DEFAULTS.names;
      try {
        names = settings.effective<RegistrySettings>("group-registry").names;
      } catch {
        // The registry is not loaded: its default names still read class, private and 1-1 groups the same way.
      }
      return recognizeGroup(name, names).kind;
    },
  });
}

export const pack = createLinglotPack();

export default pack;
export { samplePdf } from "./media/pages.js";
export { BOOK_FILE, loadPreparedBook } from "./domain/prepared-book.js";
