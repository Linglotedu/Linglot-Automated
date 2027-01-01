import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { Directory } from "../directory/directory.js";
import type { Bi } from "../i18n/lang.js";
import { actorOf, MODE_ORDER, type Mode, type Requester } from "./types.js";

type ModeDeclaration = {
  defaultMode: Mode;
  maxMode?: Mode;
  /** It writes only to the management: the start switch leaves it as it is. */
  managementOnly?: boolean;
  /** It writes to others only what somebody asks for: the start switch and the pause leave it as it is. */
  onRequest?: boolean;
  /** Switched on by itself on the dashboard: the start switch does not turn it on (the pause does turn it off). */
  ownSwitch?: boolean;
  /** What people call the feature. */
  title?: Bi;
};
type ModeState = { feature: string; mode: Mode; maxMode: Mode; managementOnly?: boolean; onRequest?: boolean; ownSwitch?: boolean; title?: Bi };

const rank = (m: Mode): number => MODE_ORDER.indexOf(m);

/** A mode change that is not allowed. */
export class ModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModeError";
  }
}

/**
 * The mode of every feature. Declared defaults live in code; a change is stored (table feature_modes) and survives restarts.
 * A feature that was never declared is "off".
 */
export class ModeRegistry {
  private readonly declared = new Map<string, ModeDeclaration>();

  constructor(
    private readonly db: Db,
    private readonly deps: { clock: Pick<Clock, "now">; directory: Pick<Directory, "hasRole"> },
  ) {}

  declare(feature: string, d: ModeDeclaration): void {
    const max = d.maxMode ?? "auto";
    if (rank(d.defaultMode) > rank(max)) throw new ModeError(`Default mode ${d.defaultMode} of "${feature}" is above its maxMode ${max}`);
    this.declared.set(feature, { ...d, maxMode: max });
  }

  /** The stored mode, never above the feature's maxMode. */
  get(feature: string): Mode {
    const d = this.declared.get(feature);
    if (!d) return "off";
    const row = this.db.prepare("SELECT mode FROM feature_modes WHERE feature = ?").get(feature) as { mode: Mode } | undefined;
    const mode = row?.mode ?? d.defaultMode;
    const max = d.maxMode ?? "auto";
    return rank(mode) > rank(max) ? max : mode;
  }

  set(feature: string, mode: Mode, by: Requester, reason: string): void {
    const d = this.declared.get(feature);
    if (!d) throw new ModeError(`Unknown feature "${feature}"`);
    const max = d.maxMode ?? "auto";
    if (rank(mode) > rank(max)) throw new ModeError(`"${feature}" may not go above ${max}`);
    if (mode === "auto" && !this.mayEnableAuto(by)) throw new ModeError(`Only bql or admin may set "${feature}" to auto`);
    this.db
      .prepare(
        `INSERT INTO feature_modes (feature, mode, set_by, reason, set_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(feature) DO UPDATE SET mode = excluded.mode, set_by = excluded.set_by, reason = excluded.reason, set_at = excluded.set_at`,
      )
      .run(feature, mode, actorOf(by), reason, this.deps.clock.now().toISOString());
  }

  /** Every declared feature with its current mode (for the admin page and the help text). */
  list(): ModeState[] {
    return [...this.declared].map(([feature, d]) => ({
      feature, mode: this.get(feature), maxMode: d.maxMode ?? "auto", ...(d.managementOnly ? { managementOnly: true } : {}), ...(d.onRequest ? { onRequest: true } : {}), ...(d.ownSwitch ? { ownSwitch: true } : {}), ...(d.title ? { title: d.title } : {}),
    }));
  }

  private mayEnableAuto(by: Requester): boolean {
    if (by.kind === "admin-page") return true;
    if (by.kind === "scheduler") return false;
    return this.deps.directory.hasRole(by.zaloId, "bql") || this.deps.directory.hasRole(by.zaloId, "admin");
  }
}
