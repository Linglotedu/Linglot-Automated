import type { Page } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { join, same } from "../i18n.js";
import { statusLights, type Light, type LightLevel } from "../status-model.js";
import { formatVn, hiddenCsrf, NAV } from "../layout.js";
import { COMMON, SETTINGS, STATUS, WAITING } from "../strings.js";
import type { PageCtx } from "../ctx.js";
import type { T } from "../i18n.js";

const MARK: Record<LightLevel, string> = { ok: "✔", warn: "⚠", bad: "✖", off: "–" };

/** What the bot is waiting for or about to do: open approvals, broadcasts in progress, a stop. Empty when nothing waits. */
function waiting(ctx: PageCtx): T[] {
  const { db, settings, broadcasts } = ctx.deps.bot.services;
  const out: T[] = [];
  const codes = (db.prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' ORDER BY created_at").all() as { code: string }[]).map((r) => r.code);
  if (codes.length > 0) out.push(WAITING.approvals(codes.join(", ")));
  for (const { id } of db.prepare("SELECT id FROM broadcasts WHERE state = 'running' ORDER BY created_at").all() as { id: string }[]) {
    const p = broadcasts.progress(id);
    out.push(WAITING.broadcast(p.sent, p.total));
  }
  if (settings.effective<{ paused: boolean }>("outbox").paused) {
    const o = settings.overrides("outbox").find((r) => r.path === "paused" && r.classId === "");
    out.push(WAITING.stopped(formatVn(o?.setAt, ctx.lang)));
  }
  return out;
}

/** A light needs a person when it is red or yellow, or when it says what to do (Telegram never tested, the bot stopping). */
export const needsPerson = (l: Light): boolean => l.level === "bad" || l.level === "warn" || l.fix !== undefined;

/** "Mở Cài đặt" / "Open Settings": the button names the menu page it opens. */
function openButton(ctx: PageCtx, path: string): Safe {
  const menu = NAV.find((n) => n.path === path.split("#")[0]);
  const label: T = menu ? STATUS.openPage(menu.label) : COMMON.open;
  return html`<a class="button" href="${path}">${ctx.t(label)}</a>`;
}

/** A light that needs someone: what is wrong, why, what to do and the one button that goes there. */
function attentionItem(ctx: PageCtx, l: Light): Safe {
  const { t, p } = ctx;
  return html`<li class="light ${l.level}">
<span class="mark" aria-label="${p(COMMON.levelWord[l.level])}">${MARK[l.level]}</span>
<div><strong>${t(l.title)}</strong>${t(l.detail)}${l.fix ? html`<div class="fix">${t(join(COMMON.todo, l.fix))}</div>` : ""}${l.fixPath ? html`<div class="act">${openButton(ctx, l.fixPath)}</div>` : ""}</div>
</li>`;
}

/** A light that is fine (or only informative): one line, a small mark, the detail in grey beside it. */
function healthyItem(ctx: PageCtx, l: Light): Safe {
  const { t, p } = ctx;
  return html`<li class="light ${l.level}"><span class="mark" aria-label="${p(COMMON.levelWord[l.level])}">${MARK[l.level]}</span><div><strong>${t(l.title)}</strong><span class="detail">${t(l.detail)}</span></div></li>`;
}

/** The button that stops everything Vinh writes, or lets him write again ("dừng gửi" / "tiếp tục gửi" in the control group). */
function stopPanel(ctx: PageCtx): Safe {
  const { t } = ctx;
  const stopped = ctx.deps.bot.services.settings.effective<{ paused: boolean }>("outbox").paused;
  return html`<h3 id="dung">${t(WAITING.stopHeading)}</h3>
<form class="panel" method="post" action="${stopped ? "/gui-lai" : "/dung-gui"}">${hiddenCsrf(ctx.csrf)}<p>${t(stopped ? WAITING.resumeIntro : WAITING.stopIntro)}</p>
<button type="submit"${stopped ? "" : html` class="danger"`}>${t(stopped ? WAITING.resume : WAITING.stop)}</button></form>`;
}

const stop: Page = {
  title: STATUS.heading,
  post(ctx) {
    const { db, settings, broadcasts } = ctx.deps.bot.services;
    settings.setOverride("outbox", "paused", true, "admin-page", SETTINGS.byDashboard.vi);
    for (const { id } of db.prepare("SELECT id FROM broadcasts WHERE state IN ('running', 'pending_confirmation')").all() as { id: string }[]) broadcasts.cancel(id, "admin-page");
    ctx.log.info({}, "sending stopped from the admin page");
    ctx.flash(WAITING.stopDone);
    return { redirect: "/#dung" };
  },
};

const resume: Page = {
  title: STATUS.heading,
  post(ctx) {
    ctx.deps.bot.services.settings.clearOverride("outbox", "paused");
    ctx.log.info({}, "sending resumed from the admin page");
    ctx.flash(WAITING.resumeDone);
    return { redirect: "/#dung" };
  },
};

const status: Page = {
  title: STATUS.heading,
  async get(ctx) {
    const { t } = ctx;
    const lights = await statusLights(ctx);
    const attention = lights.filter(needsPerson).sort((a, b) => rank(a.level) - rank(b.level));
    const fine = lights.filter((l) => !needsPerson(l));
    const anyBad = attention.some((l) => l.level === "bad");
    const summary = attention.length === 0 ? STATUS.allGood : anyBad ? STATUS.bad(attention.length) : STATUS.warn(attention.length);
    const tone = attention.length === 0 ? "ok" : anyBad ? "bad" : "warn";
    const unconfirmed = ctx.deps.bot.services.directory.unconfirmed();
    const w = waiting(ctx);
    return {
      body: html`<h2>${t(STATUS.heading)}</h2>
<div class="headline ${tone}" role="status"><span class="dot" aria-hidden="true">${tone === "warn" ? "!" : MARK[tone]}</span>
<p>${t(summary)}<span class="when">${t(STATUS.asOf(formatVn(ctx.clock.now(), ctx.lang)))}</span></p></div>
${attention.length === 0 ? "" : html`<h3>${t(STATUS.attentionHeading)}</h3>
<ul class="lights attention">${attention.map((l) => attentionItem(ctx, l))}</ul>`}
<h3>${t(STATUS.fineHeading)}</h3>
<ul class="lights healthy">${fine.map((l) => healthyItem(ctx, l))}</ul>
<h3>${t(WAITING.heading)}</h3>
${w.length === 0 ? html`<p class="muted">${t(WAITING.none)}</p>` : html`<ul class="panel waiting">${w.map((x) => html`<li>${t(x)}</li>`)}</ul>`}
${stopPanel(ctx)}
${unconfirmed.length === 0 ? html`<h3>${t(STATUS.toConfirm)}</h3><p class="muted">${t(STATUS.noneToConfirm)}</p>` : html`<h3>${t(STATUS.toConfirmCount(unconfirmed.length))}</h3>
<p>${t(STATUS.toConfirmIntro)}</p>
<div class="scroll"><table><tr><th>${t(STATUS.colGroup)}</th><th>${t(STATUS.colGuess)}</th></tr>
${unconfirmed.map((g) => {
    const kind = STATUS.kind[g.kind] ?? same(g.kind);
    const guess = {
      vi: `${kind.vi}${g.classId ? STATUS.ofClass(g.classId).vi : ""}${g.subjectId ? STATUS.ofStudent(g.subjectId).vi : ""}`,
      en: `${kind.en}${g.classId ? STATUS.ofClass(g.classId).en : ""}${g.subjectId ? STATUS.ofStudent(g.subjectId).en : ""}`,
    };
    return html`<tr><td>${g.name}</td><td>${t(guess)}</td></tr>`;
  })}</table></div>`}`,
    };
  },
};

const rank = (l: LightLevel): number => ({ bad: 0, warn: 1, off: 2, ok: 3 })[l];

export const statusRoutes: Record<string, Page> = { "/": status, "/dung-gui": stop, "/gui-lai": resume };
