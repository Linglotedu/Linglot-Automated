import type { Channel, Clock, DoctorLine } from "@linglot/core";
import type { SecretStore, TestOutcome } from "@linglot/host";
import type { Bot, BotServices } from "@linglot/runtime";

/** The newest QR code the channel produced (the Zalo channel's `onQr` writes here). */
export interface QrHolder {
  set(png: Buffer): void;
  latest(): { png: Buffer; at: Date } | undefined;
  clear(): void;
}

export function createQrHolder(clock: Pick<Clock, "now">): QrHolder {
  let current: { png: Buffer; at: Date } | undefined;
  return {
    set: (png) => {
      current = { png, at: clock.now() };
    },
    latest: () => current,
    clear: () => {
      current = undefined;
    },
  };
}

/** What the "Báo lỗi cho Tri" button hands over for e-mailing. */
export type SupportMail = { subjectVi: string; textVi: string; file: string };

/**
 * Everything the admin page needs from the running bot. `bot` is what `compose` returned; the rest are the machine's
 * own pieces. Operations that need more than the bot (restore, move, e-mail with an attachment) are optional: when
 * one is missing the page says it is not available and what to do instead.
 */
export type AdminDeps = {
  bot: Pick<Bot, "status"> & { services: Pick<BotServices, "commands" | "modes" | "settings" | "drafts" | "directory" | "launcher" | "db" | "machine" | "scheduler" | "alerts" | "broadcasts" | "outbox"> };
  channel: Channel;
  secrets: SecretStore;
  qr: QrHolder;
  dataDir: string;
  version: string;
  /** The doctor's lines (the same ones `doctor` prints). */
  doctor(): Promise<DoctorLine[]>;
  /** Title and plain description of a feature for the Tính năng page; unknown features show their id. */
  featureInfo?(id: string): { title: { vi: string; en: string }; description?: { vi: string; en: string } } | undefined;
  /** Whether the class files on Google Sheets can be opened, and the address to share them with (never the key). */
  fileAccess?(): Promise<{ state: "missing" | "unreadable" | "failing" | "ok"; email?: string; detail?: string }>;
  /**
   * What the pack's name rules read a group name as ("main", "private", "one_to_one", ...). The group pickers use it
   * for groups the directory does not know yet (before the first group sync), so a family group is never offered.
   */
  recognizeKind?(name: string): string;
  backupNow(): Promise<{ file: string; bytes: number }>;
  /**
   * Restores a backup. `file` is a bare file name that the page has already checked against the files listed in
   * `data/backups`; the implementation joins it with that folder and must stop the bot first (whole-file restore, M6).
   * It first keeps the current data in `data/backups` and returns that file's name, so the page can say how to undo,
   * and whether the Zalo session stayed behind (a backup from another computer: sign in with a QR).
   */
  restore?(file: string, passphrase?: string): Promise<{ kept: string; sessionDropped: boolean } | void>;
  /**
   * Prepares a machine move: encrypted archive with secrets in `data/backups`, MOVED.txt, service disabled, and the
   * bot's own work stopped (Zalo, jobs, database). The process keeps serving the page; `finishMove` stops it.
   * Returns the archive path.
   */
  move?(passphrase: string): Promise<string>;
  /**
   * After a move the page stays up (the bot itself has stopped) so the move file can be downloaded; this stops the
   * service for good once the person has it.
   */
  finishMove?(): Promise<void>;
  /**
   * The bot runs in a container (host `linux-docker`): it has no launcher, so the page's update, rollback and automatic
   * update are off, and the page says to update the image instead.
   */
  container?: boolean;
  /** One GET to the remote check URL after it is saved. Default: the real request (`pingRemoteCheck`). */
  remotePing?(url: string): Promise<TestOutcome>;
  /** E-mails the support bundle through the e-mail alert sink. "skipped" when e-mail is not set up. */
  sendSupport?(mail: SupportMail): Promise<"sent" | "skipped">;
};

export type AdminLog = {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
};
