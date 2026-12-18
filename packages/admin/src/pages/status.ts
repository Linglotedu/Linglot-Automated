import type { Page } from "../ctx.js";
import { html } from "../html.js";
import { join, same } from "../i18n.js";
import { statusLights, type LightLevel } from "../status-model.js";
import { COMMON, STATUS } from "../strings.js";

const MARK: Record<LightLevel, string> = { ok: "✔", warn: "⚠", bad: "✖", off: "–" };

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
