import type { MemberInfo } from "@linglot/core";
import type { SheetsPort } from "@linglot/pack-linglot";
import type { TestBot } from "@linglot/testkit/test-bot";

/*
 * The one class of the pilot week, invented: B1.9, lessons on Tuesday and Friday at 20:00, four students, its three kinds of
 * group and the two centre-wide ones. Each task adds its checks in its own file beside this one (`PilotPart`).
 */

export const CLASS = "B1.9";
export const CONTROL = "g-van-hanh";
export const STAFF_GROUP = "g-gv-online";
export const MAIN = "g-chinh-b1-9";
export const TEACHERS = "g-gv-b1-9";
/** cô Hà's and cô Hiền's parts in the simulation, under invented names. */
export const OWNER = "u-co-huong";
export const COORDINATOR = "u-co-ngoc";
export const GV = "u-gv-lan";
export const TA = "u-ta-mai";
export const SELF = "fake-account";

export type PilotStudent = { name: string; threadId: string; studentZaloId: string; parentZaloId: string };
const student = (n: number, name: string): PilotStudent => ({ name, threadId: `g-rieng-b1-9-${n}`, studentZaloId: `u-hs-${n}`, parentZaloId: `u-ph-${n}` });
export const STUDENTS: PilotStudent[] = [student(1, "Phạm Minh Khôi"), student(2, "Nguyễn Bảo An"), student(3, "Trần Gia Hân"), student(4, "Lê Đức Huy")];

const given = (name: string): string => name.split(" ").at(-1) ?? name;
export const MEMBERS: Record<string, MemberInfo[]> = {
  [CONTROL]: [{ id: SELF, displayName: "Linglot", isSelf: true }, { id: OWNER, displayName: "Thanh Hương", isSelf: false }, { id: COORDINATOR, displayName: "Bảo Ngọc", isSelf: false }],
  // cô Hiền is in the staff group and the main group, as in every class: that is how Vinh knows the groups are the centre's.
  [STAFF_GROUP]: [{ id: COORDINATOR, displayName: "Bảo Ngọc", isSelf: false }, { id: GV, displayName: "Gv - Lan", isSelf: false }, { id: TA, displayName: "Gv - Mai", isSelf: false }],
  [MAIN]: [{ id: COORDINATOR, displayName: "Bảo Ngọc", isSelf: false }, { id: GV, displayName: "Gv - Lan", isSelf: false }],
  [TEACHERS]: [{ id: GV, displayName: "Gv - Lan", isSelf: false }, { id: TA, displayName: "Gv - Mai", isSelf: false }],
  ...Object.fromEntries(
    STUDENTS.map((s) => [s.threadId, [{ id: s.studentZaloId, displayName: s.name, isSelf: false }, { id: s.parentZaloId, displayName: `Me ${given(s.name)} - Hoa`, isSelf: false }, { id: GV, displayName: "Gv - Lan", isSelf: false }]]),
  ),
};

/** The class's spreadsheet, in memory: tab title → rows of cells. A step edits it as a teacher would. */
export type ClassFile = Record<string, string[][]>;

/** Google Sheets for the pilot week: one spreadsheet, whatever id is asked for. */
export function fileSheets(file: ClassFile): SheetsPort {
  const tab = (title: string): string[][] => (file[title] ??= []);
  const cell = (a1: string): [number, number] => {
    const m = /^([A-Z]+)(\d+)$/u.exec(a1) as RegExpExecArray;
    return [Number(m[2]) - 1, [...(m[1] as string)].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1];
  };
  return {
    tabs: () => Promise.resolve(Object.keys(file)),
    joined: () => Promise.resolve(new Map(Object.keys(file).map((title) => [title, []]))),
    tabId: (_id, title) => Promise.resolve(Object.keys(file).indexOf(title)),
    read: (_id, title) => Promise.resolve(structuredClone(tab(title))),
    addTab: (_id, title) => Promise.resolve(void tab(title)),
    write: (_id, title, cells) => {
      for (const c of cells) {
        const [r, k] = cell(c.a1);
        const rows = tab(title);
        while (rows.length <= r) rows.push([]);
        const row = rows[r] as string[];
        while (row.length < k) row.push("");
        row[k] = String(c.value);
      }
      return Promise.resolve();
    },
    type: () => Promise.reject(new Error("nobody edits a file in this week")), arrange: () => Promise.reject(new Error("nobody edits a file in this week")),
    formulas: () => Promise.resolve(new Set<string>()),
    append: (_id, title, rows) => {
      const t = tab(title);
      while (t.length > 0 && !t.at(-1)?.some((c) => c !== "")) t.pop();
      const firstRow = t.length + 1;
      t.push(...rows.map((r) => r.map(String)));
      return Promise.resolve({ firstRow });
    },
  };
}

/** What a step or a check of the pilot week works with. */
export type PilotWorld = {
  t: TestBot;
  file: ClassFile;
  check: (nameVi: string, ok: boolean, detailVi?: string) => void;
  /** Texts Vinh sent to a thread since an instant (default: the whole week), oldest first. */
  sentTo: (threadId: string, since?: Date) => string[];
};

/** One task's part of the pilot week. `at`: a weekday and Vietnam time of the week ("Tue 19:30"); the bot is at that minute. */
export type PilotPart = {
  task: string;
  settings?: Record<string, unknown>;
  /** Tabs of the class's file this task's features read, as they stand on Monday morning. */
  file?: ClassFile;
  steps: { at: string; do(w: PilotWorld): Promise<void> | void }[];
};
