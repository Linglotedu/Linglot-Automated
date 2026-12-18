import type { Page } from "../ctx.js";
import { html } from "../html.js";
import { join, same } from "../i18n.js";
import { statusLights, type LightLevel } from "../status-model.js";
import { formatVn } from "../layout.js";
import { COMMON, STATUS, WAITING } from "../strings.js";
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

const status: Page = {
  title: STATUS.heading,
  async get(ctx) {
    const { t, p } = ctx;
    const lights = await statusLights(ctx);
    const bad = lights.filter((l) => l.level === "bad").length;
    const warn = lights.filter((l) => l.level === "warn").length;
    const summary = bad > 0 ? STATUS.bad(bad) : warn > 0 ? STATUS.warn(warn) : STATUS.allGood;
    const unconfirmed = ctx.deps.bot.services.directory.unconfirmed();
    return {
      body: html`<h2>${t(STATUS.heading)}</h2>
<p><strong>${t(summary)}</strong></p>
<ul class="lights">
${lights.map((l) => html`<li class="light ${l.level}">
<span class="mark" aria-label="${p(COMMON.levelWord[l.level])}">${MARK[l.level]}</span>
<div><strong>${t(l.title)}</strong>${t(l.detail)}${l.fix ? html`<div class="fix">${t(join(COMMON.todo, l.fix))}${l.fixPath ? html` <a href="${l.fixPath}">${t(COMMON.open)}</a>` : ""}</div>` : ""}</div>
</li>`)}
</ul>
${(() => {
    const w = waiting(ctx);
    return html`<h2>${t(WAITING.heading)}</h2>${w.length === 0 ? html`<p>${t(WAITING.none)}</p>` : html`<ul>${w.map((x) => html`<li>${t(x)}</li>`)}</ul>`}`;
  })()}
${unconfirmed.length === 0 ? html`<h2>${t(STATUS.toConfirm)}</h2><p>${t(STATUS.noneToConfirm)}</p>` : html`<h2>${t(STATUS.toConfirmCount(unconfirmed.length))}</h2>
<p>${t(STATUS.toConfirmIntro)}</p>
<table><tr><th>${t(STATUS.colGroup)}</th><th>${t(STATUS.colGuess)}</th></tr>
${unconfirmed.map((g) => {
    const kind = STATUS.kind[g.kind] ?? same(g.kind);
    const guess = {
      vi: `${kind.vi}${g.classId ? STATUS.ofClass(g.classId).vi : ""}${g.subjectId ? STATUS.ofStudent(g.subjectId).vi : ""}`,
      en: `${kind.en}${g.classId ? STATUS.ofClass(g.classId).en : ""}${g.subjectId ? STATUS.ofStudent(g.subjectId).en : ""}`,
    };
    return html`<tr><td>${g.name}</td><td>${t(guess)}</td></tr>`;
  })}</table>`}`,
    };
  },
};
export const statusRoutes: Record<string, Page> = { "/": status };
