import type { AlertEvent, CommandBus, Mode, Platform } from "@linglot/core";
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
  const fire = (p: Promise<void>): void => void p.catch((err: unknown) => platform.log.error({ err: err instanceof Error ? err.message : String(err) }, "event handler failed"));
  return {
    students: new StudentStore(platform.db, platform.clock),
    roster,
    channel: platform.channel,
    archive: platform.archive,
    pinned: platform.pinned,
    modeOf: (f) => platform.modes.get(f),
    run: (cmd) => platform.commands.run(cmd),
    alert: (e) => fire(platform.events.emit("alert.raised", e)),
    groupClassified: (e) => fire(platform.events.emit("group.classified", e)),
    busy: new Set(),
  };
}
