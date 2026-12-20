import type { MemberInfo, Mode } from "@linglot/core";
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
  [TEACHERS]: [{ id: GV, displayName: "Gv - Lan", isSelf: false }, { id: TA, displayName: "Gv - Mai", isSelf: false }],
  ...Object.fromEntries(
    STUDENTS.map((s) => [s.threadId, [{ id: s.studentZaloId, displayName: s.name, isSelf: false }, { id: s.parentZaloId, displayName: `Me ${given(s.name)} - Hoa`, isSelf: false }, { id: GV, displayName: "Gv - Lan", isSelf: false }]]),
  ),
};

/** What a step or a check of the pilot week works with. */
export type PilotWorld = {
  t: TestBot;
  check: (nameVi: string, ok: boolean, detailVi?: string) => void;
  /** Texts Vinh sent to a thread since an instant (default: the whole week), oldest first. */
  sentTo: (threadId: string, since?: Date) => string[];
};

/** One task's part of the pilot week. `at`: a weekday and Vietnam time of the week ("Tue 19:30"); the bot is at that minute. */
export type PilotPart = {
  task: string;
  /** The modes of the features this task built, as the pilot runs them. */
  modes: Record<string, Mode>;
  settings?: Record<string, unknown>;
  steps: { at: string; do(w: PilotWorld): Promise<void> | void }[];
};
