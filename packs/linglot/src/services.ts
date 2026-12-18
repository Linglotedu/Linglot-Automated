import type { AlertEvent, Broadcasts, CommandBus, Drafts, Mode, Platform } from "@linglot/core";
import type { RosterSource } from "./roster/sheet-source.js";
import { GoogleSheetRoster } from "./roster/sheet-source.js";
import { StudentStore } from "./students.js";

/** What the pack's features share. Built once per bot by the pack. */
export type LinglotServices = {
  students: StudentStore;
  roster: RosterSource;
  channel: Platform["channel"];
  archive: Platform["archive"];
  pinned: Platform["pinned"];
  alerts: Platform["alerts"];
  health: Platform["health"];
  /** Following a broadcast started from the control room. */
  broadcasts: Pick<Broadcasts, "confirm" | "progress" | "state" | "canFinishBeforeQuiet">;
  drafts: Pick<Drafts, "summaryForDay">;
  modeOf: (feature: string) => Mode;
  /** Runs an action through the command bus (permission, mode, approval and audit apply). */
  run: CommandBus["run"];
  /** Raises an alert on the platform's bus (deduped by key). */
  alert: (e: AlertEvent) => void;
  /** Announces that a group's classification changed. */
  groupClassified: (e: { groupId: string; kind: string; classId?: string }) => void;
  /** Names of work in progress, so a job and a command never sync at the same time. */
  busy: Set<string>;
};

export type LinglotPackOptions = {
  /** Replaces the Google Sheets roster (tests, manual import). */
  roster?: RosterSource;
};

export function buildServices(platform: Platform, o: LinglotPackOptions, sheetsOf: () => Record<string, string>): LinglotServices {
  // Roles of the Linglot pack (M10); the core only knows admin, bql and staff.
  platform.directory.registerRoles(["gv", "ta", "hs", "ph", "chuyen_mon"]);
  const roster =
    o.roster ??
    new GoogleSheetRoster({
      serviceAccountJson: () => platform.secrets.get("GOOGLE_SA_JSON"),
      sheets: sheetsOf,
      fetch: platform.fetch,
      now: () => platform.clock.now().getTime(),
    });
  // The machine's admins (machine.yaml `admins`) hold the admin role; granting is idempotent.
  for (const id of platform.admins()) platform.directory.grantRole(id, "admin");
  const fire = (p: Promise<void>): void => void p.catch((err: unknown) => platform.log.error({ err: err instanceof Error ? err.message : String(err) }, "event handler failed"));
  return {
    students: new StudentStore(platform.db, platform.clock),
    roster,
    channel: platform.channel,
    archive: platform.archive,
    pinned: platform.pinned,
    alerts: platform.alerts,
    health: platform.health,
    broadcasts: platform.broadcasts,
    drafts: platform.drafts,
    modeOf: (f) => platform.modes.get(f),
    run: (cmd) => platform.commands.run(cmd),
    alert: (e) => fire(platform.events.emit("alert.raised", e)),
    groupClassified: (e) => fire(platform.events.emit("group.classified", e)),
    busy: new Set(),
  };
}
