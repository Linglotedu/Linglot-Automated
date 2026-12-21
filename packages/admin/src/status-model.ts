import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_SECRET_NAMES } from "@linglot/host";
import type { Db } from "@linglot/core";
import type { PageCtx } from "./ctx.js";
import { perLang, type T } from "./i18n.js";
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

/** Why the AI does not answer now: the account is refused, or the last three calls all failed. Provider and status only. */
function lastAiError(ctx: PageCtx): string | undefined {
  try {
    const rows = ctx.deps.bot.services.db.prepare("SELECT ok, error FROM ai_calls ORDER BY id DESC LIMIT 3").all() as { ok: number; error: string | null }[];
    const last = rows[0];
    if (last === undefined || last.ok === 1) return undefined;
    return /HTTP 40[123]\b/u.test(last.error ?? "") || (rows.length === 3 && rows.every((r) => r.ok === 0)) ? (last.error ?? "?") : undefined;
  } catch {
    return undefined; // no AI table on this install
  }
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

async function hasSecret(ctx: PageCtx, name: string): Promise<boolean> {
  try {
    const m = await ctx.deps.secrets.meta(name);
    return m !== undefined && m.unreadable !== true;
  } catch {
    return false;
  }
}

/** The Telegram alert light: missing keys, failing (the last send failed), working, or never tried. */
async function alertsLight(ctx: PageCtx, now: Date): Promise<Light> {
  const fixPath = "/cai-dat#khoa";
  if (!(await hasSecret(ctx, "TELEGRAM_BOT_TOKEN")) || !(await hasSecret(ctx, "TELEGRAM_CHAT_ID"))) {
    return { id: "alerts", level: "warn", title: LIGHTS.alertsMissing, detail: LIGHTS.alertsMissingDetail, fix: LIGHTS.alertsMissingFix, fixPath };
  }
  const h = ctx.deps.bot.services.alerts.sinkHealth().find((x) => x.name === "telegram");
  const err = h?.lastError;
  if (err && (!h.lastOkAt || err.at >= h.lastOkAt)) {
    return { id: "alerts", level: "bad", title: LIGHTS.alertsFailing, detail: perLang((l) => LIGHTS.alertsFailingDetail(`${formatVn(err.at, l)} (${ago(err.at, now, l)})`, err.message)), fix: LIGHTS.alertsFailingFix, fixPath };
  }
  const ok = h?.lastOkAt;
  if (ok) return { id: "alerts", level: "ok", title: LIGHTS.alertsOk, detail: perLang((l) => LIGHTS.alertsOkDetail(`${formatVn(ok, l)} (${ago(ok, now, l)})`)) };
  return { id: "alerts", level: "off", title: LIGHTS.alertsUntested, detail: LIGHTS.alertsUntestedDetail, fix: LIGHTS.alertsUntestedFix, fixPath };
}

/** The Google key: not set, unreadable, refused by Google, or working, with the address a class file is shared with. */
async function googleLight(ctx: PageCtx): Promise<Light> {
  const fixPath = "/cai-dat#khoa";
  const g = await ctx.deps.fileAccess?.().catch(() => undefined);
  if (g?.state === "ok") return { id: "google", level: "ok", title: LIGHTS.googleOk, detail: LIGHTS.googleShare(g.email ?? "") };
  if (g?.state === "failing") return { id: "google", level: "warn", title: LIGHTS.googleFailing, detail: LIGHTS.googleFailingDetail(g.email ?? "", g.detail ?? ""), fix: LIGHTS.googleFailingFix, fixPath };
  if (g?.state === "unreadable") return { id: "google", level: "warn", title: LIGHTS.googleUnreadable, detail: LIGHTS.googleMissingDetail, fix: LIGHTS.googleMissingFix, fixPath };
  return { id: "google", level: "warn", title: LIGHTS.googleMissing, detail: LIGHTS.googleMissingDetail, fix: LIGHTS.googleMissingFix, fixPath };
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
    lights.push({ id: "bot", level: "bad", title: LIGHTS.botFailed, detail: s.reasonVi ? { vi: s.reasonVi, en: s.reasonEn ?? s.reasonVi } : LIGHTS.botFailedDetail, fix: LIGHTS.botFailedFix, fixPath: "/bao-tri" });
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

  const aiError = lastAiError(ctx);
  if ((await hasAiKey(ctx)) && aiError !== undefined) lights.push({ id: "ai", level: "bad", title: LIGHTS.aiFailing, detail: LIGHTS.aiFailingDetail(aiError), fix: LIGHTS.aiFailingFix, fixPath: "/cai-dat#khoa" });
  else if (await hasAiKey(ctx)) lights.push({ id: "ai", level: "ok", title: LIGHTS.aiOk, detail: LIGHTS.aiOkDetail });
  else lights.push({ id: "ai", level: "warn", title: LIGHTS.aiMissing, detail: LIGHTS.aiMissingDetail, fix: LIGHTS.aiMissingFix, fixPath: "/cai-dat#khoa" });

  lights.push(await alertsLight(ctx, now));

  lights.push(await googleLight(ctx));

  const q = s.queue;
  if (s.sendHold) {
    lights.push({ id: "queue", level: "bad", title: LIGHTS.sendHeld, detail: s.sendHold, fix: LIGHTS.sendHeldFix });
  } else if (s.familyHold) {
    lights.push({ id: "queue", level: "warn", title: LIGHTS.queueHeld, detail: { vi: s.familyHold, en: s.familyHoldEn ?? s.familyHold }, fix: LIGHTS.queueHeldFix });
  } else {
    lights.push({ id: "queue", level: "ok", title: LIGHTS.queue(q.queued), detail: LIGHTS.drafts(q.drafts) });
  }

  const sent = lastSendAt(ctx.deps.bot.services.db);
  const at = (d: Date): T => perLang((l) => ({ vi: `${formatVn(d, l)} (${ago(d, now, l)})`, en: `${formatVn(d, l)} (${ago(d, now, l)})` }));
  lights.push({ id: "lastSend", level: "off", title: LIGHTS.lastSend, detail: sent ? at(sent) : LIGHTS.lastSendNone });

  const backups = backupFiles(ctx.deps.dataDir);
  const newest = backups[0];
  if (!newest) lights.push({ id: "backup", level: "warn", title: LIGHTS.backupNone, detail: LIGHTS.backupNoneDetail, fix: LIGHTS.backupNoneFix, fixPath: "/bao-tri" });
  else if (now.getTime() - newest.at.getTime() > BACKUP_STALE_MS) {
    lights.push({ id: "backup", level: "warn", title: LIGHTS.backupOld, detail: perLang((l) => LIGHTS.backupOldDetail(formatVn(newest.at, l), ago(newest.at, now, l))), fix: LIGHTS.backupOldFix, fixPath: "/bao-tri" });
  } else lights.push({ id: "backup", level: "ok", title: LIGHTS.backupOk, detail: perLang((l) => LIGHTS.backupOkDetail(formatVn(newest.at, l))) });

  lights.push({ id: "version", level: "off", title: LIGHTS.version(ctx.deps.version), detail: s.dryRun ? LIGHTS.dryRun : LIGHTS.live });
  return lights;
}
