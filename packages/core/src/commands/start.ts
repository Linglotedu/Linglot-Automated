import type { Directory, GroupRecord } from "../directory/directory.js";
import type { Bi } from "../i18n/lang.js";
import type { OutboxSettings } from "../outbox/settings.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { ModeRegistry } from "./modes.js";
import { actorOf, type Mode, type Requester } from "./types.js";

/**
 * The start switch: the one approval for everything the account does by itself (reminders, chasing, tables). Until it is
 * given, the features only draft. It can be given for some classes first (setting `outbox.classes`); the messages to the
 * other classes' groups then stay drafts. Used by the tool `vinh.start` / `vinh.pause` and by the dashboard.
 */
export type StartDeps = {
  modes: ModeRegistry;
  settings: SettingsRegistry;
  directory: Pick<Directory, "activeGroups" | "voiceOn">;
  /** Withdraws what these features still have waiting, everywhere or in these threads. Returns how many messages. */
  withdraw?: (features: string[], threads?: string[]) => number;
};

export type StartState = {
  /** Every feature the switch governs really runs. */
  started: boolean;
  /** The features that really run now, and those that only draft. */
  running: { feature: string; title: Bi }[];
  drafting: { feature: string; title: Bi }[];
  /** Switched off by a person: the start leaves them alone. */
  off: { feature: string; title: Bi }[];
  /** Only these classes' groups get messages; empty: every class. */
  classes: string[];
};

export type StartReach = { main: number; teachers: number; families: number };

const live = (m: Mode): boolean => m === "auto" || m === "confirm";

/** The features the switch governs: all that write to families or teachers by themselves. A pause also takes those with a switch of their own. */
function governed(modes: ModeRegistry, pause = false): { feature: string; title: Bi; mode: Mode }[] {
  return modes
    .list()
    .filter((f) => f.managementOnly !== true && f.onRequest !== true && f.maxMode === "auto" && (pause || f.ownSwitch !== true))
    .map((f) => ({ feature: f.feature, title: f.title ?? { vi: f.feature, en: f.feature }, mode: f.mode }));
}

export function startState(d: Pick<StartDeps, "modes" | "settings">): StartState {
  const all = governed(d.modes);
  const of = (pick: (m: Mode) => boolean): { feature: string; title: Bi }[] => all.filter((f) => pick(f.mode)).map(({ feature, title }) => ({ feature, title }));
  const drafting = of((m) => m === "shadow");
  const running = of(live);
  return { started: running.length > 0 && drafting.length === 0, running, drafting, off: of((m) => m === "off"), classes: d.settings.effective<OutboxSettings>("outbox").classes };
}

/** The classes a start for `classes` leaves switched on: added to those already running, all of them when none is named. */
export function classesAfter(s: StartState, classes: readonly string[]): string[] {
  if (classes.length === 0) return [];
  return [...new Set([...(s.running.length > 0 ? s.classes : []), ...classes])].sort();
}

/** Classes named while he runs for others only join them: what the management keeps as drafts stays drafts. */
const joins = (s: StartState, classes: readonly string[]): boolean => classes.length > 0 && s.classes.length > 0 && s.running.length > 0;

/** The features that really run after a start for `classes`. */
export function runningAfter(s: StartState, classes: readonly string[]): StartState["running"] {
  return joins(s, classes) ? s.running : [...s.drafting, ...s.running];
}

/** How many groups would get messages; `classes` empty: every class. */
export function startReach(directory: StartDeps["directory"], classes: readonly string[]): StartReach {
  const groups = directory.activeGroups().filter((g) => g.confirmed && (classes.length === 0 || (g.classId !== undefined && classes.includes(g.classId))));
  const count = (pick: (g: GroupRecord) => boolean): number => groups.filter(pick).length;
  return {
    main: count((g) => g.kind === "main"),
    teachers: count((g) => g.kind === "teachers"),
    families: count((g) => (g.kind === "private" || g.kind === "one_to_one") && directory.voiceOn(g.zaloId)),
  };
}

/** Sets every governed feature to automatic at once (one a person switched off stays off), or only lets more classes join. Safe to repeat. */
export function startAll(d: StartDeps, classes: readonly string[], by: Requester): StartState {
  const before = startState(d);
  const list = classesAfter(before, classes);
  // The classes first: nothing may go to a class that was not named, not even for a moment.
  if (list.length > 0) d.settings.setOverride("outbox", "classes", list, actorOf(by), "start");
  else d.settings.clearOverride("outbox", "classes");
  if (!joins(before, classes)) for (const f of governed(d.modes)) if (f.mode === "shadow" || f.mode === "confirm") d.modes.set(f.feature, "auto", by, "start");
  return startState(d);
}

/** Puts every governed feature back to drafts and withdraws what they still had waiting. Safe to repeat. */
export function pauseAll(d: StartDeps, by: Requester): { state: StartState; withdrawn: number } {
  const running = governed(d.modes, true).filter((f) => live(f.mode));
  for (const f of running) d.modes.set(f.feature, "shadow", by, "pause");
  d.settings.clearOverride("outbox", "classes");
  return { state: startState(d), withdrawn: d.withdraw?.(running.map((f) => f.feature)) ?? 0 };
}

/**
 * Only drafts again in these classes, with what waits for them withdrawn; the others go on. `every`: all the classes there are, for when he
 * runs everywhere. With no class named, or none left, everything pauses.
 */
export function pauseClasses(d: StartDeps, classes: readonly string[], every: readonly string[], by: Requester): { state: StartState; withdrawn: number } {
  const now = startState(d).classes;
  const left = (now.length > 0 ? now : every).filter((c) => !classes.includes(c));
  if (classes.length === 0 || left.length === 0) return pauseAll(d, by);
  d.settings.setOverride("outbox", "classes", [...left].sort(), actorOf(by), "pause");
  const threads = d.directory.activeGroups().filter((g) => g.classId !== undefined && classes.includes(g.classId)).map((g) => g.zaloId);
  return { state: startState(d), withdrawn: d.withdraw?.(governed(d.modes, true).map((f) => f.feature), threads) ?? 0 };
}

/** False while the account was started for other classes only. */
export function classOpen(settings: Pick<SettingsRegistry, "effective">, classId: string | undefined): boolean {
  const only = settings.effective<OutboxSettings>("outbox").classes;
  return only.length === 0 || classId === undefined || only.includes(classId);
}
