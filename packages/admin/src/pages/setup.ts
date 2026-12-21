import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { secretShapeProblem } from "@linglot/host";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { same, type T } from "../i18n.js";
import { hiddenCsrf } from "../layout.js";
import { COMMON, LOGIN, SECRET_LABEL, SETTINGS, SETUP, ZALO } from "../strings.js";
import { applyGroups, bqlHolders, controlMembers, flashTelegramTest, groupPicker, safeGroups, savePasswordFrom, saveRoles } from "./settings.js";
import { scanQrForm } from "./zalo.js";

export const SETUP_PATH = "/thiet-lap";
/** Which optional steps the person skipped (`data/config/setup.json`): only so the page can say "Đã bỏ qua". */
const STATE_FILE = "setup.json";
const OPTIONAL = ["alerts", "password"] as const;
type Optional = (typeof OPTIONAL)[number];

function skippedOf(dataDir: string): Set<string> {
  try {
    const v = JSON.parse(readFileSync(join(dataDir, "config", STATE_FILE), "utf8")) as { skipped?: unknown };
    return new Set(Array.isArray(v.skipped) ? v.skipped.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function markSkipped(dataDir: string, step: Optional, skipped: boolean): void {
  const all = skippedOf(dataDir);
  if (skipped) all.add(step);
  else all.delete(step);
  const dir = join(dataDir, "config");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, STATE_FILE), `${JSON.stringify({ skipped: [...all].sort() })}\n`);
}

/** A fresh install: no control group yet. The status page sends the browser here until one is chosen. */
export function needsSetup(ctx: Pick<PageCtx, "deps">): boolean {
  return !ctx.deps.bot.services.machine.controlGroupId;
}

type Level = "ok" | "warn" | "off";
function step(ctx: PageCtx, id: string, title: T, level: Level, state: T, body: Safe, optional = false): Safe {
  const { t } = ctx;
  return html`<section id="${id}" class="panel"><h3>${t(title)}${optional ? html` <small>(${t(SETUP.optional)})</small>` : ""} <span class="pill ${level}">${t(state)}</span></h3>${body}</section>`;
}

function skipForm(ctx: PageCtx, what: Optional): Safe {
  return html`<form method="post" action="${SETUP_PATH}/bo-qua">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="step" value="${what}"><button type="submit" class="secondary">${ctx.t(SETUP.skip)}</button></form>`;
}

function zaloStep(ctx: PageCtx, connected: boolean, account: string | undefined): Safe {
  const { t, p } = ctx;
  if (connected) return step(ctx, "zalo", SETUP.stepZalo, "ok", SETUP.done, html`<p>${t(SETUP.zaloDone(account))}</p>`);
  const qr = ctx.deps.qr.latest();
  const body = html`${qr
    ? html`<ol><li>${t(ZALO.step1)}</li><li>${t(ZALO.step2)}</li><li>${t(ZALO.step3)}</li></ol>
<p><img class="qr" alt="${p(ZALO.qrAlt)}" src="data:image/png;base64,${qr.png.toString("base64")}"></p>`
    : html`<p>${t(SETUP.zaloWaiting)}</p>`}
${scanQrForm(ctx, SETUP_PATH)}
<p class="note">${t(SETUP.zaloMore)} <a href="/zalo">${t(SETUP.openZalo)}</a></p>`;
  return step(ctx, "zalo", SETUP.stepZalo, "warn", SETUP.todo, body);
}

async function groupsStep(ctx: PageCtx, connected: boolean): Promise<Safe> {
  const { t } = ctx;
  const { machine, directory } = ctx.deps.bot.services;
  if (!machine.controlGroupId) {
    if (!connected) return step(ctx, "nhom", SETUP.stepGroups, "off", SETUP.todo, html`<p class="muted">${t(SETUP.groupsFirst)}</p>`);
    const { groups, error } = await safeGroups(ctx);
    return step(ctx, "nhom", SETUP.stepGroups, "warn", SETUP.todo, html`<p>${t(SETUP.groupsIntro)}</p>
${error ? html`<p class="fix">${t(error)}</p>` : ""}
<form method="post" action="${SETUP_PATH}/nhom">${hiddenCsrf(ctx.csrf)}
<label for="controlGroupId">${t(SETTINGS.controlGroup)}</label>${groupPicker(ctx, groups, "controlGroupId", undefined)}
<label for="testGroupId">${t(SETTINGS.testGroup)}</label>${groupPicker(ctx, groups, "testGroupId", machine.testGroupId)}
<div class="row"><button type="submit"${groups.length === 0 ? " disabled" : ""}>${t(SETUP.saveGroups)}</button></div></form>`);
  }
  const name = directory.group(machine.controlGroupId)?.name ?? machine.controlGroupId;
  const holders = bqlHolders(ctx).length;
  const m = await controlMembers(ctx);
  const people = m?.people ?? [];
  const form = html`<p>${t(SETUP.peopleIntro)}</p>
${m?.error ? html`<p class="fix">${t(m.error)}</p>` : ""}
<form method="post" action="${SETUP_PATH}/nguoi">${hiddenCsrf(ctx.csrf)}
<table><tr><th>${t(SETTINGS.colName)}</th><th>${t(SETTINGS.colManagement)}</th><th>${t(SETTINGS.colOwner)}</th></tr>
${people.map((x) => html`<tr><td>${x.name}<input type="hidden" name="member" value="${x.id}"></td><td><label><input type="checkbox" name="bql" value="${x.id}"${directory.hasRole(x.id, "bql") ? " checked" : ""}> ${t(SETTINGS.isManagement)}</label></td>
<td><label><input type="radio" name="owner" value="${x.id}"${directory.hasRole(x.id, "owner") ? " checked" : ""}> ${t(SETTINGS.isOwner)}</label></td></tr>`)}
</table><div class="row"><button type="submit">${t(SETUP.saveRoles)}</button></div></form>`;
  return step(ctx, "nhom", SETUP.stepGroups, holders > 0 ? "ok" : "warn", holders > 0 ? SETUP.done : SETUP.todo, html`<p>${t(SETUP.groupsChosen(name))} ${t(SETUP.changeLater)}</p>
<p${holders > 0 ? "" : ' class="fix"'}>${t(holders > 0 ? SETUP.managementCount(holders) : SETUP.noManagementYet)}</p>
${form}`);
}

async function alertsStep(ctx: PageCtx, skipped: Set<string>): Promise<Safe> {
  const { t, p } = ctx;
  const has = async (n: string): Promise<boolean> => {
    try {
      const m = await ctx.deps.secrets.meta(n);
      return m !== undefined && m.unreadable !== true;
    } catch {
      return false;
    }
  };
  const done = (await has("TELEGRAM_BOT_TOKEN")) && (await has("TELEGRAM_CHAT_ID"));
  const field = (name: string): Safe => html`<label for="${name}">${t(SECRET_LABEL[name] ?? same(name))}</label><input id="${name}" type="password" name="${name}" autocomplete="off" spellcheck="false" aria-label="${p(SECRET_LABEL[name] ?? same(name))}">`;
  const body = html`<p>${t(done ? SETUP.alertsDone : SETUP.alertsIntro)}</p>
<form method="post" action="${SETUP_PATH}/bao-dong">${hiddenCsrf(ctx.csrf)}${field("TELEGRAM_BOT_TOKEN")}${field("TELEGRAM_CHAT_ID")}
<div class="row"><button type="submit"${done ? ' class="secondary"' : ""}>${t(SETUP.saveAlerts)}</button></div></form>
${done ? "" : skipForm(ctx, "alerts")}`;
  const [level, state]: [Level, T] = done ? ["ok", SETUP.done] : skipped.has("alerts") ? ["off", SETUP.skipped] : ["warn", SETUP.todo];
  return step(ctx, "bao-dong", SETUP.stepAlerts, level, state, body, true);
}

function finishStep(ctx: PageCtx, skipped: Set<string>, ready: boolean): Safe {
  const { t } = ctx;
  const isSet = ctx.auth.passwords.isSet();
  const pw = isSet
    ? html`<p>${t(SETUP.passwordDone)}</p>`
    : html`<p>${t(SETUP.passwordIntro)}</p>
<form method="post" action="${SETUP_PATH}/mat-khau">${hiddenCsrf(ctx.csrf)}
<label for="pwNew">${t(LOGIN.newPassword)}</label><input id="pwNew" type="password" name="password" autocomplete="new-password">
<label for="pwAgain">${t(LOGIN.again)}</label><input id="pwAgain" type="password" name="again" autocomplete="new-password">
<div class="row"><button type="submit">${t(LOGIN.setFirst)}</button></div></form>
${skipped.has("password") ? "" : skipForm(ctx, "password")}`;
  const end = ready
    ? html`<div class="light ok"><span class="mark">✔</span><div>${t(SETUP.finishReady)}</div></div><p><a class="button" href="/">${t(SETUP.goStatus)}</a></p>`
    : html`<p class="fix">${t(SETUP.finishNotYet)}</p>`;
  const [level, state]: [Level, T] = ready ? ["ok", SETUP.done] : ["warn", SETUP.todo];
  return step(ctx, "xong", SETUP.stepFinish, level, state, html`${pw}${end}`);
}

const setupMain: Page = {
  title: SETUP.title,
  async get(ctx) {
    const { t } = ctx;
    const ch = ctx.deps.bot.status().channel;
    const skipped = skippedOf(ctx.deps.dataDir);
    const ready = !needsSetup(ctx);
    return {
      // While Zalo is not connected the QR code changes: the page reloads by itself.
      ...(ch.connected ? {} : { refresh: true }),
      body: html`<h2>${t(SETUP.heading)}</h2>
<p>${t(SETUP.intro)}</p>
${zaloStep(ctx, ch.connected, ch.account?.name)}
${await groupsStep(ctx, ch.connected)}
${await alertsStep(ctx, skipped)}
${finishStep(ctx, skipped, ready)}`,
    };
  },
};

const setupGroups: Page = {
  title: SETUP.title,
  async post(ctx) {
    // The first choice has nothing to protect yet; a change of a chosen group goes through Cài đặt and its typed word.
    if (ctx.deps.bot.services.machine.controlGroupId) {
      ctx.flash(SETUP.firstChoice, true);
      return { redirect: `${SETUP_PATH}#nhom` };
    }
    await applyGroups(ctx, { requireWord: false });
    return { redirect: `${SETUP_PATH}#nhom` };
  },
};

const setupPeople: Page = {
  title: SETUP.title,
  async post(ctx) {
    const changed = await saveRoles(ctx);
    ctx.flash(changed === 0 ? COMMON.nothingChanged : SETTINGS.rolesSaved(changed));
    return { redirect: `${SETUP_PATH}#nhom` };
  },
};

const setupAlerts: Page = {
  title: SETUP.title,
  async post(ctx) {
    const back = `${SETUP_PATH}#bao-dong`;
    const values = (["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"] as const).map((n) => [n, (ctx.form.get(n) ?? "").trim()] as const).filter(([, v]) => v !== "");
    if (values.length === 0) {
      ctx.flash(SETTINGS.noKeyValue, true);
      return { redirect: back };
    }
    // A key pasted into the wrong box is refused before anything is stored.
    for (const [n, v] of values) {
      const bad = secretShapeProblem(n, v);
      if (bad !== undefined) {
        ctx.flash(bad, true);
        return { redirect: back };
      }
    }
    try {
      for (const [n, v] of values) await ctx.deps.secrets.set(n, v);
    } catch (err) {
      ctx.log.error({ err }, "alert keys could not be saved from the setup page");
      ctx.flash(SETTINGS.keyFailed, true);
      return { redirect: back };
    }
    ctx.log.info({ names: values.map(([n]) => n) }, "alert keys saved from the setup page");
    markSkipped(ctx.deps.dataDir, "alerts", false);
    await flashTelegramTest(ctx);
    return { redirect: back };
  },
};

const setupSkip: Page = {
  title: SETUP.title,
  post(ctx) {
    const what = ctx.form.get("step");
    if (!(OPTIONAL as readonly string[]).includes(what ?? "")) {
      ctx.flash(COMMON.badRequest, true);
      return { redirect: SETUP_PATH };
    }
    markSkipped(ctx.deps.dataDir, what as Optional, true);
    return { redirect: `${SETUP_PATH}#xong` };
  },
};

const setupPassword: Page = {
  title: SETUP.title,
  post: (ctx) => savePasswordFrom(ctx, `${SETUP_PATH}#xong`),
};

export const setupRoutes: Record<string, Page> = {
  [SETUP_PATH]: setupMain,
  [`${SETUP_PATH}/nhom`]: setupGroups,
  [`${SETUP_PATH}/nguoi`]: setupPeople,
  [`${SETUP_PATH}/bao-dong`]: setupAlerts,
  [`${SETUP_PATH}/bo-qua`]: setupSkip,
  [`${SETUP_PATH}/mat-khau`]: setupPassword,
};
