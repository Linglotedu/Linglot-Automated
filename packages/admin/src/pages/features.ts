import { ModeError, MODE_ORDER, type Mode } from "@linglot/core";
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

const list: Page = {
  title: FEATURES.heading,
  get(ctx) {
    const { t, p } = ctx;
    const modes = ctx.deps.bot.services.modes.list();
    return {
      body: html`<h2>${t(FEATURES.heading)}</h2>
<p>${t(FEATURES.intro)}</p>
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

export const featuresRoutes: Record<string, Page> = { "/tinh-nang": list, "/tinh-nang/doi-che-do": change };
