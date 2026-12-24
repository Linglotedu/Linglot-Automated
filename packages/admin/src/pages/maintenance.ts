import { join } from "node:path";
import { foldVi } from "@linglot/core";
import { msgOf, type Page, type PageCtx, type PageResult } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { perLang, same, type T } from "../i18n.js";
import { ago, formatVn, hiddenCsrf } from "../layout.js";
import { MOVE_RE, newestFile, sizeVi, SUPPORT_RE } from "../files.js";
import { backupFiles } from "../status-model.js";
import { BUSY, FINISH, LAYOUT, LEVEL, MAINT as M, SAFE, TWIN, UPDATES } from "../strings.js";
import { buildSupportZip } from "../support.js";

type AlertRowDb = { at: string; level: string; key: string; title_vi: string; detail_vi: string; title_en: string; detail_en: string; repeat_count: number };

/** Typed to confirm, in either language. */
const RESTORE_WORDS = new Set(["khoi phuc", "restore"]);
const MOVE_WORDS = new Set(["chuyen may", "move"]);
const FINISH_WORDS = new Set(["da chep", "copied"]);
const size = sizeVi;
const supportDir = (ctx: PageCtx): string => join(ctx.deps.dataDir, "support");
const backupsDir = (ctx: PageCtx): string => join(ctx.deps.dataDir, "backups");
const typed = (ctx: PageCtx, words: Set<string>): boolean => words.has(foldVi(ctx.form.get("typed") ?? ""));

function recentAlerts(ctx: PageCtx): AlertRowDb[] {
  return ctx.deps.bot.services.db.prepare("SELECT at, level, key, title_vi, detail_vi, title_en, detail_en, repeat_count FROM alerts ORDER BY id DESC LIMIT 20").all() as AlertRowDb[];
}

/** An alert row's words: a row stored before alerts had English shows its Vietnamese in both. */
const alertText = (r: AlertRowDb): { title: T; detail: T } => ({
  title: { vi: r.title_vi, en: r.title_en || r.title_vi },
  detail: { vi: r.detail_vi, en: r.detail_en || r.detail_vi },
});

function post(ctx: PageCtx, action: string, label: T, extra: Safe | string = "", cls = "", disabled = false): Safe {
  return html`<form method="post" action="${action}">${hiddenCsrf(ctx.csrf)}${extra}<button type="submit" class="${cls}"${disabled ? " disabled" : ""}>${ctx.t(label)}</button></form>`;
}

/** The version is the Docker image: the page says how to update it, and offers no button. */
function updateSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  return html`<section class="panel" id="cap-nhat"><h2>${t(M.updateHeading)}</h2>
<p class="state"><span class="label">${t(M.runningVersion)}</span> <strong>${ctx.deps.version}</strong></p>
<div class="light off"><span class="mark">–</span><div><strong>${t(UPDATES.title)}</strong>${t(UPDATES.detail)}</div></div>
<pre><code>linglot-update</code></pre>
<p class="note">${t(UPDATES.rollback)}</p></section>`;
}

/** The copy a restore keeps of the data it replaces (apps/bot restore): offered last and never preselected. */
const KEPT_BEFORE_RESTORE = /^linglot-truoc-khoi-phuc-/;

function backupSection(ctx: PageCtx): Safe {
  const { t, p } = ctx;
  const files = backupFiles(ctx.deps.dataDir);
  const now = ctx.clock.now();
  // A failed restore leaves its kept copy as the newest file: a quick retry must not restore the current data instead.
  const choices = [...files.filter((f) => !KEPT_BEFORE_RESTORE.test(f.name)), ...files.filter((f) => KEPT_BEFORE_RESTORE.test(f.name))];
  return html`<section class="panel" id="sao-luu"><h2>${t(M.backupHeading)}</h2>
<div class="row">${post(ctx, "/bao-tri/sao-luu", M.backupNow)}</div>
${files.length === 0 ? html`<p class="muted">${t(M.noBackups)}</p>` : html`<div class="scroll"><table><tr><th>${t(M.colFile)}</th><th>${t(M.colAt)}</th><th>${t(M.colSize)}</th></tr>
${files.slice(0, 10).map((f) => html`<tr><td>${f.name}</td><td>${formatVn(f.at, ctx.lang)} (${ago(f.at, now, ctx.lang)})</td><td>${size(f.bytes)}</td></tr>`)}</table></div>`}
<details><summary>${t(M.receiveHeading)}</summary>
<form method="post" action="/bao-tri/tai-len" data-upload data-no-file="${p(LAYOUT.noFile)}" data-uploading="${p(LAYOUT.uploading)}" data-failed="${p(LAYOUT.uploadFailed)}">${hiddenCsrf(ctx.csrf)}
<p>${t(M.receiveIntro)}</p>
<label for="moveUpload">${t(M.moveFile)}</label><input id="moveUpload" type="file" name="file" accept=".lglbk">
<div class="row"><button type="submit">${t(M.upload)}</button></div>
<p class="muted" data-status role="status"></p>
<noscript><p class="fix">${t(M.needsJs)}</p></noscript></form></details>
<details id="khoi-phuc"><summary>${t(M.restoreFold)}</summary>
${ctx.deps.restore ? html`<form method="post" action="/bao-tri/khoi-phuc" data-once data-working="${ctx.p(BUSY.working)}">${hiddenCsrf(ctx.csrf)}
<p class="fix">${t(M.restoreWarn)}</p>
<p>${t(SAFE.restoreKeepNote)}</p>
<label for="restoreFile">${t(M.restoreFile)}</label><select id="restoreFile" name="file">${choices.map((f, i) => html`<option value="${f.name}"${i === 0 ? " selected" : ""}>${f.name} — ${formatVn(f.at, ctx.lang)} (${ago(f.at, now, ctx.lang)})</option>`)}</select>
<label for="restorePass">${t(M.restorePass)}</label><input id="restorePass" type="password" name="passphrase" autocomplete="off">
<label for="restoreTyped">${t(M.restoreWord)}</label><input id="restoreTyped" type="text" name="typed" autocomplete="off">
<div class="row"><button type="submit" class="danger"${files.length === 0 ? " disabled" : ""}>${t(M.restore)}</button></div></form>`
    : html`<p>${t(M.restoreUnavailable)}</p>`}
</details></section>`;
}

function moveSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  return html`<section class="panel"><h2>${t(M.moveHeading)}</h2>
<details><summary>${t(M.moveFold)}</summary>
${ctx.deps.move ? html`<form method="post" action="/bao-tri/chuyen-may" data-once data-working="${ctx.p(BUSY.working)}">${hiddenCsrf(ctx.csrf)}
<p class="fix">${t(M.moveWarn)}</p>
<label for="mvPass">${t(M.movePass)}</label><input id="mvPass" type="password" name="passphrase" autocomplete="new-password">
<label for="mvPass2">${t(M.movePass2)}</label><input id="mvPass2" type="password" name="passphrase2" autocomplete="new-password">
<label for="mvTyped">${t(M.moveWord)}</label><input id="mvTyped" type="text" name="typed" autocomplete="off">
<div class="row"><button type="submit" class="danger">${t(M.move)}</button></div></form>`
    : html`<p>${t(M.moveUnavailable)}</p>`}
</details></section>`;
}

function errorsSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const rows = recentAlerts(ctx);
  return html`<section class="panel"><h2>${t(M.errorsHeading)}</h2>
${rows.length === 0 ? html`<p class="muted">${t(M.noAlerts)}</p>` : html`<div class="scroll"><table><tr><th>${t(M.colAt)}</th><th>${t(M.colLevel)}</th><th>${t(M.colText)}</th></tr>
${rows.map((r) => {
    const a = alertText(r);
    const n = r.repeat_count > 1 ? ` (×${r.repeat_count})` : "";
    return html`<tr><td>${formatVn(r.at, ctx.lang)}</td><td>${t(LEVEL[r.level] ?? same(r.level))}</td><td><strong>${t({ vi: a.title.vi + n, en: a.title.en + n })}</strong><br>${t(a.detail)}</td></tr>`;
  })}</table></div>`}</section>`;
}

/** Only the short reason: a raw error (older pauses stored it after a colon) stays in the log. The count is kept. */
const pausedReason = (reason: string | null): T => M.pausedReason(/(\d+)/u.exec((reason ?? "").replace(/:[\s\S]*$/, ""))?.[1]);

function pausedJobsSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const paused = ctx.deps.bot.services.scheduler.list().filter((j) => j.pausedReason !== null && j.active);
  return html`<section class="panel"><h2 id="tam-dung">${t(M.pausedHeading)}</h2>
${paused.length === 0 ? html`<p class="muted">${t(M.noPaused)}</p>` : html`<p>${t(M.pausedIntro)}</p>
<div class="scroll"><table><tr><th>${t(M.colJob)}</th><th>${t(M.colReason)}</th><th></th></tr>
${paused.map((j) => {
    const title = ctx.deps.featureInfo?.(j.feature)?.title ?? same(j.feature);
    const cls = j.classId ? M.ofClass(j.classId) : same("");
    return html`<tr><td>${t({ vi: `${title.vi}: ${j.jobId}${cls.vi}`, en: `${title.en}: ${j.jobId}${cls.en}` })}</td><td>${t(pausedReason(j.pausedReason))}</td>
<td>${post(ctx, "/bao-tri/chay-lai", M.runAgain, html`<input type="hidden" name="key" value="${j.key}">`, "secondary")}</td></tr>`;
  })}</table></div>`}</section>`;
}

function supportSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const newest = newestFile(supportDir(ctx), SUPPORT_RE);
  return html`<section class="panel"><h2 id="bao-loi">${t(M.supportHeading)}</h2>
<p>${t(M.supportIntro)}</p>
${post(ctx, "/bao-tri/bao-loi", M.support)}
${newest ? html`<div><p>${ctx.tw(perLang((l) => M.latestBundle(size(newest.bytes), formatVn(newest.at, l))), same(newest.name))}</p>
<p><a class="button" href="/bao-tri/bao-loi/tai-ve" download>${t(M.downloadBundle)}</a></p>
<p>${t(M.bundleHow)}</p></div>` : html`<p class="muted">${t(M.noBundle)}</p>`}</section>`;
}

const main: Page = {
  title: M.heading,
  get(ctx) {
    const { t } = ctx;
    const parts: [string, T][] = [["cap-nhat", M.updateHeading], ["sao-luu", M.backupHeading], ["bao-loi", M.supportHeading]];
    return {
      body: html`<h2>${t(M.heading)}</h2>
<nav class="subnav" aria-label="${ctx.p(M.partsLabel)}">${parts.map(([id, label]) => html`<a href="#${id}">${t(label)}</a>`)}</nav>
${updateSection(ctx)}${backupSection(ctx)}${supportSection(ctx)}${pausedJobsSection(ctx)}${errorsSection(ctx)}${moveSection(ctx)}`,
    };
  },
};

const backupNow: Page = {
  title: M.heading,
  async post(ctx) {
    try {
      const r = await ctx.deps.backupNow();
      ctx.flash(M.backedUp(size(r.bytes)));
    } catch (err) {
      ctx.log.error({ err }, "manual backup failed");
      ctx.flash(M.backupFailed, true);
    }
    return { redirect: "/bao-tri" };
  },
};

/** Restore and move each take a minute and stop the bot: one at a time per page server, whatever the clicks. */
const longRunning = new WeakSet<object>();
async function oneAtATime(ctx: PageCtx, run: () => Promise<PageResult>): Promise<PageResult> {
  if (longRunning.has(ctx.deps)) return { status: 409, body: html`<h2>${ctx.t(M.heading)}</h2><p class="fix">${ctx.t(BUSY.again)}</p>` };
  longRunning.add(ctx.deps);
  try {
    return await run();
  } finally {
    longRunning.delete(ctx.deps);
  }
}

/** The answer after the bot has stopped for a restore: words only, the database is closed. */
const restoreOutcome = (ctx: PageCtx, heading: T, text: T, next: T): PageResult => ({
  body: html`<h2>${ctx.t(heading)}</h2><p>${ctx.t(text)}</p><p class="fix">${ctx.t(next)}</p><p><a class="button" href="/bao-tri">${ctx.t(BUSY.reopen)}</a></p>`,
});

const restore: Page = {
  title: M.heading,
  async post(ctx) {
    const name = ctx.form.get("file") ?? "";
    // Only files that are really in data/backups: the form value is a name, never a path.
    const file = backupFiles(ctx.deps.dataDir).find((f) => f.name === name);
    const deps = ctx.deps;
    if (!deps.restore || !file) {
      ctx.flash(M.noSuchBackup, true);
      return { redirect: "/bao-tri" };
    }
    if (!typed(ctx, RESTORE_WORDS)) {
      ctx.flash(M.restoreNeedsWord, true);
      return { redirect: "/bao-tri" };
    }
    return oneAtATime(ctx, async () => {
      try {
        const r = await deps.restore?.(file.name, ctx.form.get("passphrase") || undefined);
        const done = restoreOutcome(ctx, BUSY.restoreDoneHeading, r ? SAFE.restoredKept(r.kept) : M.restored, BUSY.restoreDoneNext);
        if (!r?.sessionDropped) return done;
        return { body: html`${done.body}<div class="light warn"><span class="mark">⚠</span><div><strong>${ctx.t(TWIN.heading)}</strong>${ctx.t(TWIN.detail)}</div></div>` };
      } catch (err) {
        ctx.log.error({ err }, "restore failed");
        // Refused before the bot stopped: nothing changed and the page still works.
        if (!botStopped(ctx)) {
          ctx.flash(BUSY.restoreNotStarted, true);
          return { redirect: "/bao-tri" };
        }
        return restoreOutcome(ctx, BUSY.restoreFailedHeading, M.restoreFailed, BUSY.restoreFailedNext(file.name));
      }
    });
  },
};

const move: Page = {
  title: M.heading,
  async post(ctx) {
    const pass = ctx.form.get("passphrase") ?? "";
    const deps = ctx.deps;
    if (!deps.move) ctx.flash(M.moveUnavailable, true);
    else if (!typed(ctx, MOVE_WORDS)) ctx.flash(M.moveNeedsWord, true);
    else if (pass.length < 8) ctx.flash(M.passTooShort, true);
    else if (pass !== (ctx.form.get("passphrase2") ?? "")) ctx.flash(M.passMismatch, true);
    else {
      return oneAtATime(ctx, async () => {
        try {
          await deps.move?.(pass);
          ctx.flash(M.moved);
        } catch (err) {
          ctx.log.error({ err }, "move failed");
          ctx.flash(M.moveFailed, true);
        }
        return { redirect: "/bao-tri" };
      });
    }
    return { redirect: "/bao-tri" };
  },
};

const supportBundle: Page = {
  title: M.heading,
  async post(ctx) {
    try {
      // The bundle is for Tri: its doctor lines stay as the doctor writes them.
      const lines = await ctx.deps.doctor().catch((err: unknown) => [{ status: "fail" as const, textVi: M.doctorFailed(msgOf(err)).vi }]);
      const zip = buildSupportZip({ dataDir: ctx.deps.dataDir, clock: ctx.clock, version: ctx.deps.version, doctor: lines });
      let sent: "sent" | "skipped" | "failed" = "skipped";
      if (ctx.deps.sendSupport) {
        try {
          sent = await ctx.deps.sendSupport({ subjectVi: ctx.p(M.supportSubject(ctx.deps.version)), textVi: ctx.p(M.supportBody), file: zip.file });
        } catch (err) {
          ctx.log.warn({ err }, "support bundle e-mail failed");
          sent = "failed";
        }
      }
      ctx.flash(sent === "sent" ? M.supportSent : M.supportMade(size(zip.bytes), sent === "failed"), sent !== "sent");
    } catch (err) {
      ctx.log.error({ err }, "support bundle failed");
      ctx.flash(M.supportFailed, true);
    }
    return { redirect: "/bao-tri" };
  },
};

const resumeJob: Page = {
  title: M.heading,
  post(ctx) {
    const key = ctx.form.get("key") ?? "";
    const { scheduler } = ctx.deps.bot.services;
    const job = scheduler.list().find((j) => j.key === key && j.pausedReason !== null);
    if (!job) {
      ctx.flash(M.noSuchJob, true);
      return { redirect: "/bao-tri" };
    }
    scheduler.resume(key);
    const next = scheduler.list().find((j) => j.key === key)?.nextRunAt;
    ctx.log.info({ job: key }, "paused job resumed from the admin page");
    ctx.flash(perLang((l) => M.jobResumed(job.jobId, next ? formatVn(next, l) : undefined)));
    return { redirect: "/bao-tri" };
  },
};

const supportDownload: Page = {
  title: M.heading,
  get(ctx) {
    const { t } = ctx;
    const f = newestFile(supportDir(ctx), SUPPORT_RE);
    if (!f) return { status: 404, body: html`<h2>${t(M.noBundleHeading)}</h2><p>${t(M.noBundleText)} <a href="/bao-tri#bao-loi">${t(M.maintenanceLink)}</a></p>` };
    ctx.log.info({ bytes: f.bytes }, "support bundle downloaded from the admin page");
    return { file: { path: f.path, name: f.name, type: "application/zip" } };
  },
};

/** The bot's own work has stopped (after a move it must never run beside the new machine). */
const botStopped = (ctx: PageCtx): boolean => {
  const phase = ctx.deps.bot.status().phase;
  return phase === "stopped" || phase === "stopping";
};

const stillRunning = (ctx: PageCtx): Safe =>
  html`<div class="light bad"><span class="mark">✖</span><div><strong>${ctx.t(M.stillRunning)}</strong>${ctx.t(M.stillRunningDetail)}</div></div>`;

/** Move-file downloads of this page server: whether one went through whole, and how many are still streaming. */
const downloads = new WeakMap<object, { complete: boolean; streaming: number }>();
const downloadsOf = (ctx: PageCtx): { complete: boolean; streaming: number } => {
  let d = downloads.get(ctx.deps);
  if (!d) downloads.set(ctx.deps, (d = { complete: false, streaming: 0 }));
  return d;
};

const moveDownload: Page = {
  title: M.moveHeading,
  get(ctx) {
    if (!botStopped(ctx)) return { status: 409, body: stillRunning(ctx) };
    const f = newestFile(backupsDir(ctx), MOVE_RE);
    if (!f) return { status: 404, body: html`<h2>${ctx.t(M.noMoveFile)}</h2><p>${ctx.t(M.noMoveFileText)}</p>` };
    const d = downloadsOf(ctx);
    d.streaming++;
    const onEnd = (complete: boolean): void => {
      d.streaming--;
      if (complete) d.complete = true;
      ctx.log.info({ bytes: f.bytes, complete }, "machine-move file download ended");
    };
    return { file: { path: f.path, name: f.name, type: "application/octet-stream", onEnd } };
  },
};

/** What every page shows once the data folder is marked moved: the move file to take away, and the stop button. */
export const movedPage: Page = {
  title: M.moveHeading,
  get(ctx) {
    const { t } = ctx;
    if (!botStopped(ctx)) return { body: html`<h2>${t(M.moveHeading)}</h2>${stillRunning(ctx)}` };
    const f = newestFile(backupsDir(ctx), MOVE_RE);
    return {
      body: html`<h2>${t(M.movedHeading)}</h2>
<div class="light ok"><span class="mark">✔</span><div><strong>${t(M.movedStopped)}</strong>${t(M.movedStoppedDetail)}</div></div>
${f ? html`<ol>
<li>${ctx.tw(M.movedStep1(sizeVi(f.bytes)), same(f.name))}</li>
<li>${t(M.movedStep2)}</li>
<li>${t(M.movedStep3)}</li>
</ol>
<p><a class="button" href="/bao-tri/tep-chuyen-may/tai-ve" download>${t(M.downloadMove)}</a></p>` : html`<div class="light bad"><span class="mark">✖</span><div><strong>${t(M.moveFileMissing)}</strong>${t(M.moveFileMissingDetail)}</div></div>`}
<p>${t(M.moveEncrypted)}</p>
${post(ctx, "/bao-tri/tat-han", M.finish, "", "secondary")}`,
    };
  },
};

const finishMove: Page = {
  title: M.moveHeading,
  async post(ctx) {
    const { t } = ctx;
    if (!ctx.deps.finishMove) return { body: html`<h2>${t(M.finishedHeading)}</h2><p>${t(M.finishedText)}</p>` };
    // Impossible first: not before the move file went out whole (when there is one; without it the page says to call Tri).
    if (newestFile(backupsDir(ctx), MOVE_RE)) {
      const d = downloadsOf(ctx);
      const refuse = d.streaming > 0 ? FINISH.downloading : !d.complete ? FINISH.notDownloaded : undefined;
      if (refuse) return { status: 409, body: html`<h2>${t(M.movedHeading)}</h2><p class="fix">${t(refuse)}</p><p><a class="button" href="/bao-tri/tep-chuyen-may/tai-ve" download>${t(M.downloadMove)}</a></p>` };
    }
    if (!typed(ctx, FINISH_WORDS)) {
      const wrong = (ctx.form.get("typed") ?? "") !== "";
      return {
        body: html`<h2>${t(FINISH.confirmHeading)}</h2>
${wrong ? html`<p class="fix">${t(FINISH.wrongWord)}</p>` : ""}
<div class="light warn"><span class="mark">⚠</span><div>${t(FINISH.confirmText)}</div></div>
<form method="post" action="/bao-tri/tat-han">${hiddenCsrf(ctx.csrf)}
<label for="finishTyped">${t(FINISH.word)}</label><input id="finishTyped" type="text" name="typed" autocomplete="off">
<div class="row"><button type="submit" class="danger">${t(M.finish)}</button> <a class="button secondary" href="/">${t(FINISH.notYet)}</a></div></form>`,
      };
    }
    try {
      await ctx.deps.finishMove();
    } catch (err) {
      ctx.log.error({ err }, "stopping the service after a move failed");
      return { body: html`<h2>${t(M.notFinishedHeading)}</h2><p>${t(M.notFinishedText)}</p>` };
    }
    return { body: html`<h2>${t(M.finishingHeading)}</h2><p>${t(M.finishingText)}</p>` };
  },
};

/** The only pages that answer once the data folder is marked moved (everything else shows `movedPage`). */
export const movedRoutes: Record<string, Page> = { "/bao-tri/tep-chuyen-may/tai-ve": moveDownload, "/bao-tri/tat-han": finishMove };

export const maintenanceRoutes: Record<string, Page> = {
  "/bao-tri": main,
  "/bao-tri/sao-luu": backupNow,
  "/bao-tri/khoi-phuc": restore,
  "/bao-tri/chuyen-may": move,
  "/bao-tri/bao-loi": supportBundle,
  "/bao-tri/bao-loi/tai-ve": supportDownload,
  "/bao-tri/chay-lai": resumeJob,
};
