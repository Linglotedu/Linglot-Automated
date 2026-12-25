import { classesAfter, ModeError, MODE_ORDER, pauseAll, runningAfter, startAll, startReach, startState, type Mode, type StartDeps } from "@linglot/core";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { same, type T } from "../i18n.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { COMMON, FEATURES, MODE, MODE_HELP } from "../strings.js";

const PREVIEW_CHARS = 160;
const MAX_DRAFTS = 5;

/** The feature's title (and description, for the core's own) in both languages; an unknown feature shows its id. */
function infoOf(ctx: PageCtx, id: string): { title: T; description?: T } {
  return ctx.deps.featureInfo?.(id) ?? FEATURES.known[id] ?? { title: same(id) };
}

function draftsOf(ctx: PageCtx, feature: string): Safe {
  const { t } = ctx;
  const { drafts, directory } = ctx.deps.bot.services;
  const all = drafts.list({ feature });
  if (all.length === 0) return html`<p class="muted">${t(FEATURES.noDrafts)}</p>`;
  const latest = all.slice(-MAX_DRAFTS).reverse();
  return html`<details><summary>${t(FEATURES.draftsSummary(all.length, latest.length))}</summary>
<table><tr><th>${t(FEATURES.colAt)}</th><th>${t(FEATURES.colGroup)}</th><th>${t(FEATURES.colDraft)}</th></tr>
${latest.map((d) => {
    const text = d.message.text;
    const shown = d.reaction ? t(FEATURES.reactionDraft(d.reaction.emoji)) : text === undefined ? t(FEATURES.mediaOnly) : text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
    return html`<tr><td>${formatVn(d.createdAt, ctx.lang)}</td><td>${directory.group(d.threadId)?.name ?? d.threadId}</td><td>${shown}</td></tr>`;
  })}
</table></details>`;
}

function modeForm(ctx: PageCtx, feature: string, current: Mode, max: Mode): Safe {
  const { t, p } = ctx;
  const maxRank = MODE_ORDER.indexOf(max);
  return html`<form method="post" action="/tinh-nang/doi-che-do">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="feature" value="${feature}">
<div class="row">
${MODE_ORDER.map((m) => {
    const allowed = MODE_ORDER.indexOf(m) <= maxRank;
    return html`<button type="submit" name="mode" value="${m}"${m === current || !allowed ? " disabled" : ""} class="${m === current ? "" : "secondary"}" title="${p(MODE_HELP[m])}">${t(m === current ? FEATURES.inUse(MODE[m]) : MODE[m])}</button>`;
  })}
</div></form>`;
}

// --- the one start switch -----------------------------------------------------------------------------------------------

const startDeps = (ctx: PageCtx): StartDeps => {
  const { modes, settings, directory, outbox } = ctx.deps.bot.services;
  return { modes, settings, directory, withdraw: (features) => outbox.cancelFeatures(features, "paused: back to drafts") };
};
const titlesOf = (ctx: PageCtx, items: { feature: string }[]): T => {
  const all = items.map((f) => infoOf(ctx, f.feature).title);
  return { vi: all.map((x) => x.vi).join(", "), en: all.map((x) => x.en).join(", ") };
};

function startPanel(ctx: PageCtx): Safe {
  const { t, p } = ctx;
  const S = FEATURES.start;
  const s = startState(startDeps(ctx));
  const classes = s.classes.join(", ");
  return html`<section class="card" id="bat-dau" aria-label="${p(S.heading)}">
<h3>${t(S.heading)}</h3>
<p>${t(s.running.length === 0 ? S.notYet : s.drafting.length > 0 ? S.partly(titlesOf(ctx, s.drafting)) : S.running(classes))}</p>
${s.started && classes === "" ? "" : html`<form method="post" action="/tinh-nang/bat-dau">${hiddenCsrf(ctx.csrf)}
<p><label>${t(S.classesLabel)}<br><input type="text" name="classes" value="" autocomplete="off"></label></p>
<button type="submit">${t(S.button)}</button></form>`}
${s.running.length === 0 ? "" : html`<form method="post" action="/tinh-nang/tam-nghi">${hiddenCsrf(ctx.csrf)}<button type="submit" class="secondary">${t(S.pause)}</button></form>`}
</section>`;
}

const CLASS_CODE = /^[A-Z]{1,3}\d{0,2}(?:\.?\d{1,2})$/u;

const start: Page = {
  title: FEATURES.heading,
  post(ctx) {
    const { t } = ctx;
    const S = FEATURES.start;
    const typed = ctx.form.get("classes") ?? "";
    const classes = [...new Set(typed.split(/[\s,;]+/u).map((x) => x.trim().toUpperCase()).filter((x) => x !== ""))];
    const bad = classes.filter((c) => !CLASS_CODE.test(c));
    if (bad.length > 0) {
      ctx.flash(S.badClass(bad.join(", ")), true);
      return { redirect: "/tinh-nang" };
    }
    const d = startDeps(ctx);
    if (ctx.form.get("confirm") === "yes") {
      startAll(d, classes, { kind: "admin-page" });
      ctx.log.info({ classes }, "started from the admin page");
      ctx.flash(S.done);
      return { redirect: "/tinh-nang" };
    }
    const s = startState(d);
    const after = classesAfter(s, classes);
    const r = startReach(d.directory, after);
    return {
      title: S.confirmTitle,
      body: html`<h2>${t(S.confirmTitle)}</h2>
<p>${t(S.who(after.join(", ")))}</p>
<p>${t(S.what(titlesOf(ctx, runningAfter(s, classes))))}</p>
<div class="light warn"><span class="mark">⚠</span><div><strong>${t(S.reach(r.main, r.teachers, r.families))}</strong></div></div>
${s.off.length === 0 ? "" : html`<p>${t(S.leftOff(titlesOf(ctx, s.off)))}</p>`}
<form method="post" action="/tinh-nang/bat-dau">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="classes" value="${classes.join(", ")}"><input type="hidden" name="confirm" value="yes">
<div class="row"><button type="submit">${t(S.yes)}</button> <a class="button secondary" href="/tinh-nang">${t(COMMON.noGoBack)}</a></div>
</form>`,
    };
  },
};

const pause: Page = {
  title: FEATURES.heading,
  post(ctx) {
    const { withdrawn } = pauseAll(startDeps(ctx), { kind: "admin-page" });
    ctx.log.info({ withdrawn }, "paused from the admin page");
    ctx.flash(FEATURES.start.paused(withdrawn));
    return { redirect: "/tinh-nang" };
  },
};

const list: Page = {
  title: FEATURES.heading,
  get(ctx) {
    const { t, p } = ctx;
    const modes = ctx.deps.bot.services.modes.list();
    return {
      body: html`<h2>${t(FEATURES.heading)}</h2>
<p>${t(FEATURES.intro)}</p>
${startPanel(ctx)}
${modes.map((f) => {
    const info = infoOf(ctx, f.feature);
    return html`<section class="card" aria-label="${p(info.title)}">
<h3>${t(info.title)} <small>(${f.feature})</small></h3>
${info.description ? html`<p>${t(info.description)}</p>` : ""}
<p>${ctx.tb(FEATURES.current(MODE[f.mode], MODE_HELP[f.mode]))}</p>
${modeForm(ctx, f.feature, f.mode, f.maxMode)}
${f.maxMode !== "auto" ? html`<p class="muted">${t(FEATURES.maxNote(MODE[f.maxMode]))}</p>` : ""}
${draftsOf(ctx, f.feature)}
</section>`;
  })}`,
    };
  },
};

const change: Page = {
  title: FEATURES.heading,
  post(ctx) {
    const { t } = ctx;
    const feature = ctx.form.get("feature") ?? "";
    const mode = ctx.form.get("mode") ?? "";
    const known = ctx.deps.bot.services.modes.list().find((f) => f.feature === feature);
    if (!known || !(MODE_ORDER as readonly string[]).includes(mode)) {
      ctx.flash(COMMON.badRequest, true);
      return { redirect: "/tinh-nang" };
    }
    const target = mode as Mode;
    const title = infoOf(ctx, feature).title;
    if (target === "auto" && ctx.form.get("confirm") !== "yes") {
      return {
        title: FEATURES.confirmAutoTitle,
        body: html`<h2>${t(FEATURES.confirmAutoHeading(title))}</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>${t(FEATURES.confirmAutoWarn)}</strong>${t(FEATURES.confirmAutoWarnDetail)}</div></div>
<form method="post" action="/tinh-nang/doi-che-do">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="feature" value="${feature}"><input type="hidden" name="mode" value="auto"><input type="hidden" name="confirm" value="yes">
<div class="row"><button type="submit" class="danger">${t(FEATURES.confirmAutoYes)}</button> <a class="button secondary" href="/tinh-nang">${t(COMMON.noGoBack)}</a></div>
</form>`,
      };
    }
    try {
      ctx.deps.bot.services.modes.set(feature, target, { kind: "admin-page" }, FEATURES.auditReason.vi);
      ctx.flash(FEATURES.changed(title, MODE[target]));
    } catch (err) {
      ctx.log.warn({ feature, mode: target, err }, "mode change refused");
      ctx.flash(err instanceof ModeError ? FEATURES.refused : FEATURES.failed, true);
    }
    return { redirect: "/tinh-nang" };
  },
};

export const featuresRoutes: Record<string, Page> = { "/tinh-nang": list, "/tinh-nang/doi-che-do": change, "/tinh-nang/bat-dau": start, "/tinh-nang/tam-nghi": pause };
