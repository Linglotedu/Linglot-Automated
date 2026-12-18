import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_SECRET_NAMES } from "@linglot/host";
import type { Db } from "@linglot/core";
import type { PageCtx } from "./ctx.js";
import { same, type T } from "./i18n.js";
import { ago, formatVn } from "./layout.js";
import { channelReason } from "./reasons.js";
import { LIGHTS } from "./strings.js";

export type LightLevel = "ok" | "warn" | "bad" | "off";
export type Light = { id: string; level: LightLevel; title: T; detail: T; fix?: T; fixPath?: string };

const AI_KEYS = KNOWN_SECRET_NAMES.filter((n) => n.startsWith("AI_"));
const BACKUP_STALE_MS = 36 * 3_600_000;

export async function hasAiKey(ctx: PageCtx): Promise<boolean> {
  for (const n of AI_KEYS) {
    try {
      const m = await ctx.deps.secrets.meta(n);
      if (m && !m.unreadable) return true;
    } catch {
      // unreadable counts as missing
    }
  }
  return false;
}

export function backupFiles(dataDir: string): { name: string; bytes: number; at: Date }[] {
  const dir = join(dataDir, "backups");
  if (!existsSync(dir)) return [];
  const out: { name: string; bytes: number; at: Date }[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !/\.(tar\.gz|lglbk)$/.test(e.name)) continue;
    const st = statSync(join(dir, e.name));
    out.push({ name: e.name, bytes: st.size, at: st.mtime });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function lastSendAt(db: Db): Date | undefined {
  const row = db.prepare("SELECT MAX(sent_at) AS at FROM outbox WHERE state = 'sent'").get() as { at: string | null };
  return row.at ? new Date(row.at) : undefined;
}

/** The status lights: every red or yellow one carries one sentence and what to do. */
export async function statusLights(ctx: PageCtx): Promise<Light[]> {
  const s = ctx.deps.bot.status();
  const now = ctx.clock.now();
  const lights: Light[] = [];

  if (s.phase === "failed" || s.phase === "needs-attention") {
    // The bot writes its own reason in Vietnamese only; it is shown as it is.
    lights.push({ id: "bot", level: "bad", title: LIGHTS.botFailed, detail: s.reasonVi ? same(s.reasonVi) : LIGHTS.botFailedDetail, fix: LIGHTS.botFailedFix, fixPath: "/bao-tri" });
  } else if (s.phase === "starting") {
    lights.push({ id: "bot", level: "warn", title: LIGHTS.botStarting, detail: LIGHTS.botStartingDetail, fix: LIGHTS.botStartingFix });
  } else if (s.phase === "stopping" || s.phase === "stopped") {
    lights.push({ id: "bot", level: "off", title: LIGHTS.botStopping, detail: LIGHTS.botStoppingDetail, fix: LIGHTS.botStoppingFix });
  }

  if (s.channel.connected) {
    lights.push({ id: "zalo", level: "ok", title: LIGHTS.zaloOk, detail: s.channel.account ? LIGHTS.zaloAccount(s.channel.account.name) : LIGHTS.zaloSignedIn });
  } else if (s.channel.needsQr || s.phase === "needs-qr") {
    lights.push({ id: "zalo", level: "bad", title: LIGHTS.zaloNeedsQr, detail: LIGHTS.zaloNeedsQrDetail, fix: LIGHTS.zaloNeedsQrFix, fixPath: "/zalo" });
  } else {
    lights.push({ id: "zalo", level: "bad", title: LIGHTS.zaloDown, detail: channelReason(s.channel.reason, s.channel.retryAt), fix: LIGHTS.zaloDownFix, fixPath: "/zalo" });
  }

  if (await hasAiKey(ctx)) lights.push({ id: "ai", level: "ok", title: LIGHTS.aiOk, detail: LIGHTS.aiOkDetail });
  else lights.push({ id: "ai", level: "warn", title: LIGHTS.aiMissing, detail: LIGHTS.aiMissingDetail, fix: LIGHTS.aiMissingFix, fixPath: "/cai-dat" });

  lights.push({ id: "google", level: "off", title: LIGHTS.google, detail: LIGHTS.googleDetail });

  const q = s.queue;
  if (s.familyHold) {
    lights.push({ id: "queue", level: "warn", title: LIGHTS.queueHeld, detail: same(s.familyHold), fix: LIGHTS.queueHeldFix });
  } else {
    lights.push({ id: "queue", level: "ok", title: LIGHTS.queue(q.queued), detail: LIGHTS.drafts(q.drafts) });
  }

  const sent = lastSendAt(ctx.deps.bot.services.db);
  const at = (d: Date): T => ({ vi: `${formatVn(d)} (${ago(d, now, "vi")})`, en: `${formatVn(d)} (${ago(d, now, "en")})` });
  lights.push({ id: "lastSend", level: "off", title: LIGHTS.lastSend, detail: sent ? at(sent) : LIGHTS.lastSendNone });

  const backups = backupFiles(ctx.deps.dataDir);
  const newest = backups[0];
  if (!newest) lights.push({ id: "backup", level: "warn", title: LIGHTS.backupNone, detail: LIGHTS.backupNoneDetail, fix: LIGHTS.backupNoneFix, fixPath: "/bao-tri" });
  else if (now.getTime() - newest.at.getTime() > BACKUP_STALE_MS) {
    const when = formatVn(newest.at);
    lights.push({ id: "backup", level: "warn", title: LIGHTS.backupOld, detail: { vi: LIGHTS.backupOldDetail(when, ago(newest.at, now, "vi")).vi, en: LIGHTS.backupOldDetail(when, ago(newest.at, now, "en")).en }, fix: LIGHTS.backupOldFix, fixPath: "/bao-tri" });
  } else lights.push({ id: "backup", level: "ok", title: LIGHTS.backupOk, detail: LIGHTS.backupOkDetail(formatVn(newest.at)) });

  lights.push({ id: "version", level: "off", title: LIGHTS.version(ctx.deps.version), detail: s.dryRun ? LIGHTS.dryRun : LIGHTS.live });
  return lights;
}
