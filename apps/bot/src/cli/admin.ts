import { join } from "node:path";
import { createBackup, EmailSink, isMoved, isEncryptedBackup, prepareMove, restoreBackup, runDoctor, runSelfTest, type Channel, type Clock, type LoadPackOptions, type MachineConfig, type PackDef } from "@linglot/core";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer, type QrHolder } from "@linglot/admin";
import type { Host } from "@linglot/host";
import { acquireBotLock, type Bot } from "@linglot/runtime";
import { moveHost, stamp } from "./common.js";

export type StartAdminForBotOptions = {
  bot: Bot;
  channel: Channel;
  host: Host;
  machine: MachineConfig;
  dataDir: string;
  clock: Clock;
  version: string;
  fetchImpl: typeof fetch;
  pack: PackDef<unknown>;
  /** The QR holder the Zalo channel's `onQr` writes to. */
  qr: QrHolder;
  /** The pack/assets the self-test uses for the doctor's settings check. */
  loadOptions: () => LoadPackOptions;
  /** 0 picks a free port (tests). */
  port: number;
  /**
   * Called when a restore has finished (or failed after the bot was stopped), or a move is finished: the process must
   * exit, so the launcher starts it again (after a move it idles on MOVED.txt).
   */
  requestRestart: () => void;
};

/**
 * Starts the admin page for a composed bot. The returned URL holds the access token: it is never logged or printed,
 * and the caller only needs `close`.
 */
export async function startAdminForBot(o: StartAdminForBotOptions): Promise<Pick<AdminServer, "close" | "port">> {
  const { bot, host, machine, dataDir, clock } = o;
  const s = bot.services;
  const email = new EmailSink({
    getSecret: (n) => host.secrets.get(n),
    getRecipients: () => s.settings.effective<{ emailTo: string[] }>("alerts").emailTo,
    log: s.log,
  });
  const deps: AdminDeps = {
    bot, channel: o.channel, secrets: host.secrets, qr: o.qr, dataDir, version: o.version,
    doctor: () =>
      runDoctor({
        dataDir, clock, fetchImpl: o.fetchImpl, hostChecks: () => host.checks(), secrets: host.secrets,
        settingsProblems: async () => (await runSelfTest({ ...o.loadOptions(), dataDir })).overrides,
        ...(machine.backupCopyDir ? { backupCopyDir: machine.backupCopyDir } : {}),
      }),
    featureInfo: (id) => {
      const f = o.pack.features.find((x) => x.id === id);
      return f ? { titleVi: f.title.vi, ...(f.description ? { descriptionVi: f.description.vi } : {}) } : undefined;
    },
    backupNow: () =>
      createBackup({ dataDir, outFile: join(dataDir, "backups", `linglot-manual-${stamp(clock)}.tar.gz`), includeMedia: false, db: s.db, clock, version: o.version, host: machine.host }),
    // Whole-file restore: stop the bot (closes the database, frees the lock), restore under the lock, then ask the
    // process to exit so the launcher starts a fresh bot on the restored data. The page has already checked `file`
    // is a bare name from data/backups.
    restore: async (file, passphrase) => {
      const path = join(dataDir, "backups", file);
      try {
        await bot.stop();
        const lock = acquireBotLock(dataDir, { startedAt: clock.now().toISOString() });
        try {
          const secured = await isEncryptedBackup(path);
          if (secured && !passphrase) throw new Error("Cần mật khẩu của bản sao lưu.");
          await restoreBackup({ clock, file: path, dataDir, force: true, host: moveHost(host), ...(secured && passphrase ? { passphrase } : {}) });
        } finally {
          lock.release();
        }
      } finally {
        o.requestRestart();
      }
    },
    // The move stops the bot's own work but not the process: the page stays up to hand out the move file (the data
    // folder is unreadable for the person), and `finishMove` stops the service once they have it. The launcher leaves
    // a bot alone once MOVED.txt exists, and the disabled service does not start again after a reboot.
    move: async (passphrase) => {
      try {
        return await prepareMove({ dataDir, db: s.db, host: { ...moveHost(host), stopService: () => Promise.resolve() }, passphrase, includeMedia: true, clock, version: o.version, hostName: machine.host });
      } finally {
        // Once MOVED.txt exists this bot must not keep working, even when disabling the service failed after it.
        if (isMoved(dataDir)) await bot.stop();
      }
    },
    finishMove: async () => {
      try {
        await moveHost(host).stopService();
      } finally {
        o.requestRestart();
      }
    },
    sendSupport: (m) => email.sendFile({ subject: m.subjectVi, text: m.textVi, file: m.file, filename: m.file.split(/[\\/]/).pop() ?? "bao-loi.zip" }),
  };
  const srv = await startAdmin({ port: o.port, host: "127.0.0.1", tokenFile: join(dataDir, "config", "admin-token"), deps, clock, log: s.log });
  return { close: () => srv.close(), port: srv.port };
}

export { createQrHolder };
