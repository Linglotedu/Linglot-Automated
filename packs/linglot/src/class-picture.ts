import { vnParts, type Bi } from "@linglot/core";
import { CLASS_ID_PATTERN, isOneToOne } from "./class-id.js";
import type { Ctx } from "./common.js";
import { addDays, vnDay } from "./domain/calendar.js";
import { recognizeGroup, type RecognitionConfig } from "./recognition.js";
import { weekSpan } from "./sheets/plan-tab.js";

/** The class code anywhere in a group's name ("GV Dạy B1.9"): enough to ask about the group, not to settle what it is. */
const CODE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${CLASS_ID_PATTERN.source.slice(1, -1)})(?![\p{L}\p{N}])`, "iu");
const codeIn = (name: string): string | undefined => CODE.exec(name)?.[0].toUpperCase();

const DAYS_VI = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "Chủ nhật"];
const DAYS_EN = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type Guess = { id: string; name: string; kind: "main" | "teachers" | "private"; student?: string; };

const guessText = (g: Guess): Bi =>
  g.kind === "main" ? { vi: `“${g.name}” là nhóm chính`, en: `“${g.name}” is the main group` }
  : g.kind === "teachers" ? { vi: `“${g.name}” là nhóm giáo viên`, en: `“${g.name}” is the teacher group` }
  : { vi: `“${g.name}” là nhóm riêng của ${g.student ?? ""}`, en: `“${g.name}” is the private group of ${g.student ?? ""}` };

export type ClassPicture = {
  classId: string;
  students: number;
  /** "thứ 3 lúc 20:00, thứ 6 lúc 20:00": as typed in, else as the plan in the file goes. */
  days?: Bi;
  startDate?: string;
  teacher?: string;
  /** Absent while it is Vinh himself or nobody knows. */
  assistant?: string;
  groups: { main: number; teachers: number; families: number; /** The class's by their names, and he is not sure what they are. */ unsure: string[]; /** Not confirmed, and this is what he takes them for. */ guesses: Guess[] };
  /** What nobody and nothing has told him. */
  missing: Bi[];
  /** The class's Google Sheets file, where most of it stands, is not known yet. */
  noFile: boolean;
};

/**
 * The week whose plan is not in the class's file though it is needed by now: this week's, and on a Sunday from 08:00, when he has
 * made the next one himself (`weekly-plan`), that one: so it is when the class got another file since.
 */
function weekWithoutPlan(ctx: Ctx, classId: string): string | undefined {
  const now = ctx.clock.now();
  const p = vnParts(now);
  const monday = addDays(vnDay(now), p.weekday === 7 && p.hh >= 8 ? 1 : 1 - p.weekday);
  const sunday = addDays(monday, 6);
  if (ctx.pack.calendar.plannedDays(classId, monday).some((d) => d <= sunday) || ctx.pack.classes.firstDayOn(classId, monday, sunday) === undefined) return undefined;
  return weekSpan(monday);
}

/** What Vinh knows of a class now, from his own tables: the students, the days, who teaches, and its Zalo groups. */
export function pictureOf(ctx: Ctx, classId: string): ClassPicture {
  const c = ctx.pack.classes.view(classId);
  const slots = ctx.pack.calendar.usual(classId);
  const say = (names: string[], at: string): string => slots.map((s) => `${names[s.weekday] ?? ""} ${at} ${s.start}`).join(", ");
  const kept = ctx.db.prepare("SELECT role, typed FROM f_classes_timetable_names WHERE class_id = ?").all(classId) as { role: string; typed: string }[];
  const who = (role: "gv" | "ta", id: string | undefined): string | undefined => kept.find((k) => k.role === role)?.typed ?? (id === undefined || id === "bot" ? undefined : ctx.pack.people.nameOf(id) || ctx.pack.people.callOf(id));
  const teacher = who("gv", c.gvId);
  const assistant = who("ta", c.ta);
  const students = ctx.pack.students.list(classId).length;
  const { names } = ctx.pack.settings.effective<{ names: RecognitionConfig }>("group-registry");
  const pin = ctx.pack.pinned();
  const groups = ctx.directory.activeGroups().filter((g) => g.zaloId !== pin.controlGroupId && g.zaloId !== pin.testGroupId);
  const sure = groups.filter((g) => g.confirmed && g.classId === classId);
  const of = (...kinds: string[]): number => sure.filter((g) => kinds.includes(g.kind)).length;
  const open = groups.filter((g) => !g.confirmed && (g.classId ?? ctx.pack.classes.ofGroup(recognizeGroup(g.name, names)) ?? codeIn(g.name)) === classId);
  const guesses = open.flatMap((g): Guess[] => {
    if (g.classId !== classId) return [];
    // Another group is that already, or says so too: which one it is takes more than a yes to a start.
    const twin = [...sure, ...open].some((x) => x.zaloId !== g.zaloId && x.classId === classId && x.kind === g.kind && x.subjectId === g.subjectId);
    if (twin) return [];
    if (g.kind === "main" || g.kind === "teachers") return [{ id: g.zaloId, name: g.name, kind: g.kind }];
    const student = g.kind === "private" && g.subjectId !== undefined ? ctx.pack.students.get(g.subjectId)?.name : undefined;
    return student === undefined ? [] : [{ id: g.zaloId, name: g.name, kind: "private", student }];
  });
  const noFile = (c.sheetId ?? "") === "";
  const week = noFile ? undefined : weekWithoutPlan(ctx, classId);
  return {
    classId, students,
    ...(slots.length > 0 ? { days: { vi: say(DAYS_VI, "lúc"), en: say(DAYS_EN, "at") } } : {}),
    ...(c.startDate !== undefined ? { startDate: c.startDate } : {}), ...(teacher !== undefined ? { teacher } : {}), ...(assistant !== undefined ? { assistant } : {}),
    groups: {
      main: of("main"), teachers: of("teachers"), families: of("private", "one_to_one"),
      unsure: open.filter((g) => !guesses.some((x) => x.name === g.name)).map((g) => g.name), guesses,
    },
    missing: [
      ...(students > 0 ? [] : [{ vi: "danh sách học viên", en: "the student list" }]),
      ...(slots.length > 0 ? [] : [{ vi: "lịch học", en: "the days and times" }]),
      ...(teacher !== undefined ? [] : [{ vi: "ai dạy chính", en: "who the main teacher is" }]),
      ...(week === undefined ? [] : [{ vi: `kế hoạch tuần ${week} (trong file chưa có)`, en: `the plan of ${week} (not in the file yet)` }]),
    ],
    noFile,
  };
}

/** What is truly missing, and that the class's file is where he reads it: without that nobody knows what he is waiting for. `named`: with the class in front. */
export function lacksText(p: ClassPicture, named = false): Bi {
  if (p.missing.length === 0) return { vi: "", en: "" };
  const file: Bi = p.noFile ? { vi: ". {{Me}} chưa có link file Google Sheets của lớp, {{you}} gửi link vào đây là {{me}} đọc ngay", en: ". I have no link to the class's Google Sheets file yet; send it here and I read it at once" } : { vi: "", en: "" };
  return {
    vi: `${named ? `Lớp ${p.classId} {{me}}` : "{{Me}}"} còn chưa biết: ${p.missing.map((m) => m.vi).join(", ")}${file.vi}.`,
    en: `${named ? `Of class ${p.classId} ` : ""}I still do not know: ${p.missing.map((m) => m.en).join(", ")}${file.en}.`,
  };
}

const ddmm = (date: string): string => date.split("-").reverse().join("/");

/** The picture in two or three plain sentences: what he understood, and only what is truly missing. `counted`: the caller says the recognised groups itself. */
export function pictureText(p: ClassPicture, counted = false): Bi {
  const known: Bi[] = [
    ...(p.students > 0 ? [{ vi: `${p.students} học viên`, en: `${p.students} students` }] : []),
    ...(p.days ? [{ vi: `học ${p.days.vi}`, en: `lessons ${p.days.en}` }] : []),
    ...(p.startDate !== undefined ? [{ vi: `bắt đầu từ ${ddmm(p.startDate)}`, en: `started ${ddmm(p.startDate)}` }] : []),
    ...(p.teacher !== undefined ? [{ vi: `${p.teacher} dạy chính`, en: `main teacher ${p.teacher}` }] : []),
    ...(p.assistant !== undefined ? [{ vi: `trợ giảng ${p.assistant}`, en: `assistant ${p.assistant}` }] : []),
  ];
  const { main, teachers, families, unsure, guesses } = p.groups;
  // A class of one learner has no main group.
  const mains: Bi = isOneToOne(p.classId) ? { vi: "", en: "" } : { vi: `${main} nhóm chính, `, en: `${main} main, ` };
  const vi = [
    ...(known.length > 0 ? [`Lớp ${p.classId} {{me}} thấy: ${known.map((k) => k.vi).join("; ")}.`] : []),
    ...(!counted && main + teachers + families > 0 ? [`Nhóm Zalo {{me}} đã nhận ra: ${mains.vi}${teachers} nhóm giáo viên, ${families} nhóm riêng.`] : []),
    ...(guesses.length > 0 ? [`{{Me}} đoán ${guesses.map((g) => guessText(g).vi).join("; ")} của lớp.`] : []),
    ...(unsure.length > 0 ? [`Nhóm {{me}} đang ở mà chưa chắc là của ai: ${unsure.slice(0, 5).map((n) => `“${n}”`).join(", ")}${unsure.length > 5 ? ` và ${unsure.length - 5} nhóm nữa` : ""}.`] : []),
    ...(p.missing.length > 0 ? [lacksText(p, known.length === 0).vi] : []),
  ];
  const en = [
    ...(known.length > 0 ? [`Class ${p.classId} as I see it: ${known.map((k) => k.en).join("; ")}.`] : []),
    ...(!counted && main + teachers + families > 0 ? [`Zalo groups I recognise: ${mains.en}${teachers} teacher, ${families} private.`] : []),
    ...(guesses.length > 0 ? [`I take it that ${guesses.map((g) => guessText(g).en).join("; ")}.`] : []),
    ...(unsure.length > 0 ? [`Groups I am in and cannot place for sure: ${unsure.slice(0, 5).map((n) => `“${n}”`).join(", ")}${unsure.length > 5 ? ` and ${unsure.length - 5} more` : ""}.`] : []),
    ...(p.missing.length > 0 ? [lacksText(p, known.length === 0).en] : []),
  ];
  return { vi: vi.join(" "), en: en.join(" ") };
}
