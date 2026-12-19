import { AuditLog, foldVi, SettingsError, type SettingField } from "@linglot/core";
import { KNOWN_SECRET_NAMES, pingRemoteCheck, secretShapeProblem } from "@linglot/host";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { perLang, same, type T } from "../i18n.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { updateMachineYaml } from "../machine-yaml.js";
import { auditSettingChange as audit, resetOverride as resetStored, SETTINGS_AUDIT_ACTION as AUDIT_ACTION } from "../settings-audit.js";
import { COMMON, FEATURES, LAYOUT, PICK, SCOPE, SECRET_LABEL, SETTINGS as S, STATUS } from "../strings.js";

const WITH_EXPIRY = new Set(["GITHUB_READ_TOKEN"]);
const PRIVATE_REPO_ONLY = new Set(["GITHUB_READ_TOKEN"]);
const MULTILINE = new Set(["GOOGLE_SA_JSON"]);
const MAX_SECRET_CHARS = 20_000;
const SECRET_NAMES: readonly string[] = KNOWN_SECRET_NAMES;
const secretLabel = (name: string): T => SECRET_LABEL[name] ?? same(name);

async function secretStatus(ctx: PageCtx, name: string): Promise<{ text: T; level: "ok" | "off" | "bad" }> {
  try {
    const m = await ctx.deps.secrets.meta(name);
    if (!m) return { text: S.secretNone, level: "off" };
    if (m.unreadable) return { text: S.secretBad, level: "bad" };
    return { text: perLang((l) => S.secretSet(formatVn(m.setAt, l), m.expiresAt?.slice(0, 10))), level: "ok" };
  } catch {
    return { text: S.secretBad, level: "bad" };
  }
}

async function keysSection(ctx: PageCtx): Promise<Safe> {
  const { t, p } = ctx;
  const rows: Safe[] = [];
  for (const name of KNOWN_SECRET_NAMES) {
    const st = await secretStatus(ctx, name);
    const field = MULTILINE.has(name)
      ? html`<textarea name="value" rows="3" autocomplete="off" spellcheck="false" aria-label="${p(S.newValue)}"></textarea>`
      : html`<input type="password" name="value" autocomplete="new-password" spellcheck="false" aria-label="${p(S.newValue)}">`;
    const form = html`<form method="post" action="/cai-dat/khoa" class="card">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="name" value="${name}">
<strong>${t(secretLabel(name))}</strong> <code>${name}</code> — <span class="${st.level === "bad" ? "fix" : ""}">${t(st.text)}</span>
<div class="row">${field}${WITH_EXPIRY.has(name) ? html`<label>${t(S.expiresAt)} <input type="date" name="expiresAt"></label>` : ""}<button type="submit">${t(st.level === "ok" ? S.replaceKey : S.saveKey)}</button></div>
</form>`;
    // The release repository is public: the token is only for a private one, so it stays folded away until it is needed.
    rows.push(PRIVATE_REPO_ONLY.has(name) && st.level === "off"
      ? html`<details class="card"><summary>${t(S.privateRepo)}</summary><p>${t(S.privateRepoNote)}</p>${form}</details>`
      : form);
  }
  return html`<h2>${t(S.keysHeading)}</h2>
<p class="muted">${t(S.keysIntro)}</p>${rows}
<form method="post" action="/cai-dat/thu-bao-dong" class="card">${hiddenCsrf(ctx.csrf)}<p>${t(S.testAlertIntro)}</p><div class="row"><button type="submit">${t(S.testAlert)}</button></div></form>`;
}

function overridesSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const { settings } = ctx.deps.bot.services;
  const list = settings.overrides();
  const hidden = settings.hiddenDefaults();
  const problems = settings.validateOverrides();
  const named = (scope: string, path: string, classId: string): T => (classId ? S.ofClass(nameOf(ctx, scope, path), classId) : nameOf(ctx, scope, path));
  return html`<h2>${t(S.overridesHeading)}</h2>
${problems.map((x) => html`<div class="light bad"><span class="mark">✖</span><div>${t({ vi: x.messageVi, en: x.messageEn })}</div></div>`)}
${hidden.map((h) => html`<div class="light warn"><span class="mark">⚠</span><div>${t(S.newDefault(nameOf(ctx, h.scope, h.path), h.classId || undefined, JSON.stringify(h.default), JSON.stringify(h.override)))}</div></div>`)}
${list.length === 0 ? html`<p>${t(S.noOverrides)}</p>` : html`<table><tr><th>${t(S.colSetting)}</th><th>${t(S.colValue)}</th><th>${t(S.colWho)}</th><th></th></tr>
${list.map((o) => html`<tr><td>${t(named(o.scope, o.path, o.classId))}</td><td><code>${JSON.stringify(o.value)}</code></td><td>${o.setBy === "admin-page" ? t(S.byDashboard) : o.setBy}, ${formatVn(o.setAt, ctx.lang)}${o.reason ? html`<br>${t(knownReason(o.reason))}` : ""}</td>
<td>${resetCell(ctx, o.scope, o.path, o.classId)}</td></tr>`)}</table>`}`;
}

/** A reason the dashboard itself stored (in Vietnamese), shown in the reader's language; any other reason as it is. */
function knownReason(reason: string): T {
  return [S.auditReason, S.byDashboard, FEATURES.auditReason].find((x) => x.vi === reason) ?? same(reason);
}

/** How the page may treat a stored override: by the edit class of its field (anything unlabelled is Tri's). */
function editOf(ctx: PageCtx, scope: string, path: string): SettingField["edit"] {
  try {
    return ctx.deps.bot.services.settings.fields(scope).find((f) => f.path === path)?.edit ?? "hidden";
  } catch {
    return "hidden";
  }
}

function resetCell(ctx: PageCtx, scope: string, path: string, classId: string): Safe {
  const { t } = ctx;
  const edit = editOf(ctx, scope, path);
  if (edit === "readonly" || edit === "hidden") return html`<small>${t(S.triOnly)}</small>`;
  const confirm = edit === "confirm" ? html`<label>${t(S.confirmWord)} <input type="text" name="typed" autocomplete="off"></label>` : "";
  return html`<form method="post" action="/cai-dat/dat-lai">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="scope" value="${scope}"><input type="hidden" name="path" value="${path}"><input type="hidden" name="classId" value="${classId}">${confirm}<button type="submit" class="secondary">${t(S.reset)}</button></form>`;
}

/** Typed to confirm a change of a `confirm` field (rate limits, quiet hours), in either language, like KHOI PHUC / RESTORE. */
const CONFIRM_WORDS = new Set(["thay doi", "change"]);
const confirmed = (ctx: PageCtx): boolean => CONFIRM_WORDS.has(foldVi(ctx.form.get("typed") ?? ""));
/** Secrets live in the key store, never in settings; a field that looks like one is still never shown or edited here. */
const SECRETISH = /(token|password|passphrase|secret|apikey)$/i;
const show = (v: unknown): string => (v === undefined ? "" : JSON.stringify(v) ?? "");

const scopeTitle = (ctx: PageCtx, scope: string): T => SCOPE[scope] ?? ctx.deps.featureInfo?.(scope)?.title ?? same(scope);

/** The fields of a scope the page shows: only those the scope labelled (an allowlist). */
function shownFields(ctx: PageCtx, scope: string): SettingField[] {
  return ctx.deps.bot.services.settings.fields(scope).filter((f) => f.edit !== "hidden" && f.labelVi !== undefined && !SECRETISH.test(f.path.split(".").at(-1) ?? ""));
}

const labelOf = (f: Pick<SettingField, "labelVi" | "labelEn" | "path">): T => ({ vi: f.labelVi ?? f.path, en: f.labelEn ?? f.labelVi ?? f.path });

/** "Phòng điều khiển: Giờ gửi tin buổi sáng…" for a labelled field, the code otherwise (Tri's own overrides). */
function nameOf(ctx: PageCtx, scope: string, path: string): T {
  let field: SettingField | undefined;
  try {
    field = ctx.deps.bot.services.settings.fields(scope).find((f) => f.path === path);
  } catch {
    field = undefined;
  }
  if (!field?.labelVi) return same(`${scope}.${path}`);
  const s = scopeTitle(ctx, scope);
  const l = labelOf(field);
  return { vi: `${s.vi}: ${l.vi}`, en: `${s.en}: ${l.en}` };
}

/** A value in words: on/off, an enum's name in both languages, lists as JSON. */
function valueOf(f: Pick<SettingField, "kind" | "optionsVi" | "optionsEn">, v: unknown): T {
  if (v === undefined) return S.notSet;
  if (f.kind === "boolean") return v === true ? S.on : S.off;
  if (f.kind === "enum" && typeof v === "string") return { vi: f.optionsVi?.[v] ?? v, en: f.optionsEn?.[v] ?? v };
  if (typeof v === "string" || typeof v === "number") return same(String(v));
  return same(show(v));
}

function fieldInput(ctx: PageCtx, f: SettingField): Safe {
  const { p } = ctx;
  const v = f.value;
  const label = p(labelOf(f));
  switch (f.kind) {
    case "number":
      return html`<input type="number" name="value" value="${typeof v === "number" ? String(v) : ""}" step="any" aria-label="${label}">`;
    case "time":
      return html`<input type="time" name="value" value="${typeof v === "string" ? v : ""}" aria-label="${label}">`;
    case "boolean":
      return html`<select name="value" aria-label="${label}"><option value="true"${v === true ? " selected" : ""}>${p(S.on)}</option><option value="false"${v === true ? "" : " selected"}>${p(S.off)}</option></select>`;
    case "enum":
      return html`<select name="value" aria-label="${label}">${(f.options ?? []).map((o) => html`<option value="${o}"${o === v ? " selected" : ""}>${p(valueOf(f, o))}</option>`)}</select>`;
    case "string":
      return html`<input type="text" name="value" maxlength="${f.maxLength ?? 500}" value="${typeof v === "string" ? v : ""}" aria-label="${label}">`;
    default:
      return html`<textarea name="value" rows="${Math.min(12, Math.max(2, Math.ceil(show(v).length / 60)))}" spellcheck="false" aria-label="${label}">${v === undefined ? "" : JSON.stringify(v, null, 2)}</textarea>`;
  }
}

function fieldCell(ctx: PageCtx, scope: string, f: SettingField): Safe {
  const { t } = ctx;
  if (f.edit === "readonly") return html`<code>${t(valueOf(f, f.value))}</code><br><small>${t(S.readonly)}</small>`;
  const confirm = f.edit === "confirm"
    ? html`<label>${t(S.confirmWord)} <input type="text" name="typed" autocomplete="off"></label><small>${t(S.confirmLimitNote)}</small>`
    : "";
  return html`<form method="post" action="/cai-dat/sua">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="scope" value="${scope}"><input type="hidden" name="path" value="${f.path}"><div class="row">${fieldInput(ctx, f)}<button type="submit" class="secondary">${t(S.save)}</button></div>${confirm}</form>`;
}

function editorSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const { settings } = ctx.deps.bot.services;
  const scopes = settings.scopeNames().flatMap((scope) => {
    const fields = shownFields(ctx, scope);
    if (fields.length === 0) return [];
    const rows = fields.map((f) => html`<tr><td>${t(labelOf(f))}${f.overridden ? html`<br><small>${t(S.overridden)}</small>` : ""}</td>
<td>${fieldCell(ctx, scope, f)}</td>
<td>${t(valueOf(f, f.default))}</td></tr>`);
    return [html`<details><summary>${t(scopeTitle(ctx, scope))}</summary>
<table><tr><th>${t(S.colSetting)}</th><th>${t(S.colValue)}</th><th>${t(S.colDefault)}</th></tr>${rows}</table></details>`];
  });
  const audit = new AuditLog(ctx.deps.bot.services.db).list({ action: AUDIT_ACTION, limit: 10 });
  return html`<h2>${t(S.editorHeading)}</h2>
<p>${t(S.editorIntro)}</p>
${scopes}
${audit.length === 0 ? "" : html`<h3>${t(S.history)}</h3><table><tr><th>${t(S.colAt)}</th><th>${t(S.colSetting)}</th><th>${t(S.colChange)}</th><th>${t(S.colBy)}</th></tr>
${audit.map((a) => {
    const x = a.args as { scope?: string; path?: string; old?: unknown; new?: unknown };
    const f = (() => {
      try {
        return settings.fields(x.scope ?? "").find((y) => y.path === x.path);
      } catch {
        return undefined;
      }
    })();
    const val = (v: unknown): T => (f ? valueOf(f, v) : same(show(v)));
    return html`<tr><td>${formatVn(a.at, ctx.lang)}</td><td>${t(nameOf(ctx, x.scope ?? "", x.path ?? ""))}</td><td><code>${t(val(x.old))}</code> → <code>${t(x.new === null ? S.defaultValue : val(x.new))}</code></td><td>${a.actor === "admin-page" ? t(S.byDashboard) : a.actor}</td></tr>`;
  })}</table>`}`;
}

/** The form value as the setting's kind; the schema then decides whether it is allowed. */
function parseValue(f: SettingField, raw: string): { ok: true; value: unknown } | { ok: false; why: T } {
  const v = raw.trim();
  switch (f.kind) {
    case "number": {
      const n = Number(v.replace(",", "."));
      return v !== "" && Number.isFinite(n) ? { ok: true, value: n } : { ok: false, why: S.badNumber(v) };
    }
    case "boolean":
      return v === "true" || v === "false" ? { ok: true, value: v === "true" } : { ok: false, why: S.badBoolean };
    case "enum":
      return (f.options ?? []).includes(v) ? { ok: true, value: v } : { ok: false, why: S.badEnum };
    case "json":
      try {
        return { ok: true, value: JSON.parse(v) as unknown };
      } catch {
        return { ok: false, why: S.badJson };
      }
    default: {
      const max = f.maxLength ?? 500;
      return v.length <= max ? { ok: true, value: v } : { ok: false, why: S.tooLong(max) };
    }
  }
}

type Person = { id: string; name: string };

async function controlMembers(ctx: PageCtx): Promise<{ people: Person[]; error?: T } | undefined> {
  const id = ctx.deps.bot.services.machine.controlGroupId;
  if (!id) return undefined;
  try {
    const m = await ctx.deps.channel.groupMembers(id);
    return { people: m.filter((x) => !x.isSelf).map((x) => ({ id: x.id, name: x.displayName || personName(ctx, x.id) })) };
  } catch (err) {
    ctx.log.warn({ err }, "control group members unavailable");
    const known = ctx.deps.bot.services.directory.membersOf(id).map((x) => ({ id: x.personZaloId, name: x.personZaloId }));
    return { people: known, error: S.membersFallback };
  }
}

/** Everyone who holds the management role (bql), whether or not they are in the control group. */
function bqlHolders(ctx: PageCtx): string[] {
  return (ctx.deps.bot.services.db.prepare("SELECT DISTINCT person_zalo_id AS id FROM dir_roles WHERE role = 'bql' ORDER BY person_zalo_id").all() as { id: string }[]).map((r) => r.id);
}

/** The name a person last wrote under, from the archive; their id when the bot never saw them write. */
function personName(ctx: PageCtx, id: string): string {
  const r = ctx.deps.bot.services.db.prepare("SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(id) as { n: string } | undefined;
  return r?.n ?? id;
}

async function peopleSection(ctx: PageCtx): Promise<Safe> {
  const { t } = ctx;
  const { machine, directory } = ctx.deps.bot.services;
  const m = await controlMembers(ctx);
  const admins = machine.admins;
  const adminBlock = html`<h3>${t(S.admins)}</h3>${admins.length === 0 ? html`<p>${t(S.noneYet)}</p>` : html`<ul>${admins.map((a) => html`<li>${a}</li>`)}</ul>`}`;
  const holders = bqlHolders(ctx);
  const inGroup = new Set((m?.people ?? []).map((x) => x.id));
  // Holders outside the control group stay visible so their role can be taken away (a person who left, a wrong pin).
  const strays = holders.filter((id) => !inGroup.has(id));
  const strayRows = strays.map((id) => html`<tr><td>${personName(ctx, id)} <small>(${t(PICK.notInGroup)})</small><input type="hidden" name="holder" value="${id}"></td><td><label><input type="checkbox" name="bql" value="${id}" checked> ${t(S.isManagement)}</label></td></tr>`);
  if (!m) {
    return html`<h2>${t(S.peopleHeading)}</h2><p>${t(S.noControl)}</p>${strays.length === 0 ? "" : html`<p>${t(PICK.holdersIntro)}</p>
<form method="post" action="/cai-dat/nguoi">${hiddenCsrf(ctx.csrf)}<table><tr><th>${t(S.colName)}</th><th>${t(S.colManagement)}</th></tr>${strayRows}</table><button type="submit">${t(S.saveRoles)}</button></form>`}${adminBlock}`;
  }
  return html`<h2>${t(S.peopleHeading)}</h2>
<p>${t(S.peopleIntro)}</p>
${holders.length === 0 ? html`<p class="fix">${t(PICK.noManagement)}</p>` : ""}
${m.error ? html`<p class="fix">${t(m.error)}</p>` : ""}
<form method="post" action="/cai-dat/nguoi">${hiddenCsrf(ctx.csrf)}
<table><tr><th>${t(S.colName)}</th><th>${t(S.colManagement)}</th></tr>
${m.people.map((x) => html`<tr><td>${x.name}<input type="hidden" name="member" value="${x.id}"></td><td><label><input type="checkbox" name="bql" value="${x.id}"${directory.hasRole(x.id, "bql") ? " checked" : ""}> ${t(S.isManagement)}</label></td></tr>`)}
${strays.length === 0 ? "" : html`<tr><td colspan="2"><small>${t(PICK.holdersIntro)}</small></td></tr>${strayRows}`}
</table><button type="submit">${t(S.saveRoles)}</button></form>
${adminBlock}`;
}

/** Kinds of group with parents or students in them: never the control or the test group. */
const FAMILY_KINDS = new Set(["main", "private", "one_to_one"]);
/**
 * What the bot takes a group to be: the directory's kind, or, while the directory does not know the group yet (before
 * the first group sync), what the pack's name rules read its name as ("chưa rõ loại" when neither knows).
 */
const kindOf = (ctx: PageCtx, id: string, name?: string): { kind: string; label: T } => {
  let kind: string = ctx.deps.bot.services.directory.group(id)?.kind ?? "unknown";
  if (kind === "unknown" && name !== undefined && ctx.deps.recognizeKind) kind = ctx.deps.recognizeKind(name);
  return { kind, label: STATUS.kind[kind] ?? STATUS.kind.unknown ?? same(kind) };
};

async function groupsSection(ctx: PageCtx): Promise<Safe> {
  const { t, p } = ctx;
  const { machine } = ctx.deps.bot.services;
  let groups: { id: string; name: string; label: string }[] = [];
  let error: T | undefined;
  try {
    groups = (await ctx.deps.channel.listGroups())
      .filter((g) => !FAMILY_KINDS.has(kindOf(ctx, g.id, g.name).kind))
      .map((g) => ({ id: g.id, name: g.name, label: p(PICK.option(g.name, g.memberCount, kindOf(ctx, g.id, g.name).label)) }));
  } catch (err) {
    ctx.log.warn({ err }, "group list unavailable");
    error = S.groupsUnavailable;
  }
  const picker = (field: string, current: string | undefined): Safe => html`<select id="${field}" name="${field}"><option value="">${p(S.notChosen)}</option>
${groups.map((g) => html`<option value="${g.id}"${g.id === current ? " selected" : ""}>${g.label}</option>`)}
${current && !groups.some((g) => g.id === current) ? html`<option value="${current}" selected>${p(S.currentGroup(current))}</option>` : ""}</select>`;
  const allow = machine.testAllowList;
  return html`<h2>${t(S.groupsHeading)}</h2>
<p>${t(S.groupsIntro)}</p>
<p>${t(PICK.onlySafe)}</p>
${error ? html`<p class="fix">${t(error)}</p>` : ""}
<form method="post" action="/cai-dat/nhom">${hiddenCsrf(ctx.csrf)}
<label for="controlGroupId">${t(S.controlGroup)}</label>${picker("controlGroupId", machine.controlGroupId)}
<label for="testGroupId">${t(S.testGroup)}</label>${picker("testGroupId", machine.testGroupId)}
<label>${t(S.confirmWord)} <input type="text" name="typed" autocomplete="off"></label>
<div class="row"><button type="submit"${groups.length === 0 ? " disabled" : ""}>${t(S.saveGroups)}</button></div></form>
<h3>${t(S.allowHeading)}</h3>
<p>${ctx.tb(machine.testMode ? S.testModeOn : S.testModeOff)}</p>
${allow.length === 0 ? html`<p>${t(S.noExtra)}</p>` : html`<ul>${allow.map((a) => html`<li>${a}</li>`)}</ul>`}`;
}

const settingsMain: Page = {
  title: LAYOUT.nav.settings,
  async get(ctx) {
    return { body: html`${await keysSection(ctx)}${overridesSection(ctx)}${editorSection(ctx)}${await groupsSection(ctx)}${await peopleSection(ctx)}` };
  },
};

const saveKey: Page = {
  title: settingsMain.title,
  async post(ctx) {
    const name = ctx.form.get("name") ?? "";
    const value = (ctx.form.get("value") ?? "").trim();
    if (!SECRET_NAMES.includes(name)) {
      ctx.flash(S.badKeyName, true);
      return { redirect: "/cai-dat" };
    }
    if (value === "" || value.length > MAX_SECRET_CHARS) {
      ctx.flash(S.noKeyValue, true);
      return { redirect: "/cai-dat" };
    }
    // A key pasted into the wrong row is refused before it overwrites a working one.
    const bad = secretShapeProblem(name, value);
    if (bad !== undefined) {
      ctx.flash(bad, true);
      return { redirect: "/cai-dat" };
    }
    let expiresAt: string | undefined;
    const exp = ctx.form.get("expiresAt") ?? "";
    if (WITH_EXPIRY.has(name) && exp !== "") {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(exp) ? new Date(`${exp}T23:59:59+07:00`) : undefined;
      if (!d || Number.isNaN(d.getTime())) {
        ctx.flash(S.badExpiry, true);
        return { redirect: "/cai-dat" };
      }
      expiresAt = d.toISOString();
    }
    try {
      await ctx.deps.secrets.set(name, value, expiresAt ? { expiresAt } : undefined);
      ctx.log.info({ name }, "secret saved from the admin page");
      ctx.flash(S.keySaved(secretLabel(name)));
    } catch (err) {
      ctx.log.error({ name, err }, "secret could not be saved");
      ctx.flash(S.keyFailed, true);
      return { redirect: "/cai-dat" };
    }
    // An alert key is proven at once with a real send, so a wrong one is caught now and not on the night it is needed.
    if (name === "TELEGRAM_BOT_TOKEN" || name === "TELEGRAM_CHAT_ID") await flashTelegramTest(ctx);
    if (name === "HEALTHCHECK_URL") {
      const r = await (ctx.deps.remotePing ?? ((u: string) => pingRemoteCheck(u)))(value);
      if (r.ok) ctx.flash(S.pingSent);
      else ctx.flash(S.pingFailed(r.detail), true);
    }
    return { redirect: "/cai-dat" };
  },
};

async function flashTelegramTest(ctx: PageCtx): Promise<void> {
  const [r] = await ctx.deps.bot.services.alerts.sendTest("telegram");
  if (r?.result === "sent") ctx.flash(S.testAlertSent);
  else if (r?.result === "failed") ctx.flash(S.testAlertFailed(r.error), true);
  else ctx.flash(S.testAlertSkipped, true);
}

const testAlert: Page = {
  title: settingsMain.title,
  async post(ctx) {
    await flashTelegramTest(ctx);
    return { redirect: "/cai-dat" };
  },
};

const resetOverride: Page = {
  title: settingsMain.title,
  post(ctx) {
    const scope = ctx.form.get("scope") ?? "";
    const path = ctx.form.get("path") ?? "";
    const classId = ctx.form.get("classId") ?? "";
    const { services } = ctx.deps.bot;
    if (!services.settings.overrides().some((o) => o.scope === scope && o.path === path && o.classId === classId)) {
      ctx.flash(S.notFound, true);
      return { redirect: "/cai-dat" };
    }
    const edit = editOf(ctx, scope, path);
    if (edit === "readonly" || edit === "hidden") {
      ctx.flash(S.notReset(nameOf(ctx, scope, path)), true);
      return { redirect: "/cai-dat" };
    }
    if (edit === "confirm" && !confirmed(ctx)) {
      ctx.flash(S.resetNeedsWord(nameOf(ctx, scope, path)), true);
      return { redirect: "/cai-dat" };
    }
    resetStored(services, ctx.clock, { scope, path, classId, actor: "admin-page", reason: S.byDashboard.vi });
    ctx.log.info({ scope, path, classId }, "setting reset from the admin page");
    ctx.flash(S.resetDone(nameOf(ctx, scope, path)));
    return { redirect: "/cai-dat" };
  },
};

const editSetting: Page = {
  title: settingsMain.title,
  post(ctx) {
    const scope = ctx.form.get("scope") ?? "";
    const path = ctx.form.get("path") ?? "";
    const { settings, scheduler } = ctx.deps.bot.services;
    let field: SettingField | undefined;
    try {
      field = shownFields(ctx, scope).find((f) => f.path === path);
    } catch {
      field = undefined;
    }
    if (!field) {
      ctx.flash(S.notFound, true);
      return { redirect: "/cai-dat" };
    }
    const name = nameOf(ctx, scope, path);
    if (field.edit === "readonly") {
      ctx.flash(S.readonlyRefused(name), true);
      return { redirect: "/cai-dat" };
    }
    if (field.edit === "confirm" && !confirmed(ctx)) {
      ctx.flash(S.saveNeedsWord(name), true);
      return { redirect: "/cai-dat" };
    }
    const parsed = parseValue(field, ctx.form.get("value") ?? "");
    if (!parsed.ok) {
      ctx.flash(S.badValue(name, parsed.why), true);
      return { redirect: "/cai-dat" };
    }
    if (show(parsed.value) === show(field.value)) {
      ctx.flash(COMMON.nothingChanged);
      return { redirect: "/cai-dat" };
    }
    try {
      settings.setOverride(scope, path, parsed.value, "admin-page", S.auditReason.vi);
    } catch (err) {
      if (!(err instanceof SettingsError)) throw err;
      ctx.flash(S.badValue(name, { vi: err.messageVi, en: err.messageEn }), true);
      return { redirect: "/cai-dat" };
    }
    audit(ctx, scope, path, field.value, parsed.value);
    // A changed time (for example a digest time) moves the next run of its job.
    scheduler.regenerate();
    ctx.log.info({ scope, path }, "setting changed from the admin page");
    ctx.flash(S.saved(name));
    return { redirect: "/cai-dat" };
  },
};

const savePeople: Page = {
  title: settingsMain.title,
  async post(ctx) {
    const m = (await controlMembers(ctx)) ?? { people: [] };
    const shown = new Set(ctx.form.getAll("member"));
    const allowed = new Set(m.people.map((x) => x.id));
    const ticked = new Set(ctx.form.getAll("bql"));
    const { directory } = ctx.deps.bot.services;
    let changed = 0;
    for (const id of shown) {
      if (!allowed.has(id)) continue;
      const want = ticked.has(id);
      if (want === directory.hasRole(id, "bql")) continue;
      if (want) directory.grantRole(id, "bql");
      else directory.revokeRole(id, "bql");
      changed++;
    }
    // A holder outside the control group can only lose the role here.
    for (const id of new Set(ctx.form.getAll("holder"))) {
      if (allowed.has(id) || ticked.has(id) || !directory.hasRole(id, "bql")) continue;
      directory.revokeRole(id, "bql");
      changed++;
    }
    ctx.flash(changed === 0 ? COMMON.nothingChanged : S.rolesSaved(changed));
    return { redirect: "/cai-dat" };
  },
};

/** After the control pin moved: names the management holders who are not in the new group (only from a member list that was read). */
async function flashStrays(ctx: PageCtx, control: string): Promise<void> {
  let inGroup: Set<string>;
  try {
    const members = await ctx.deps.channel.groupMembers(control);
    if (members.length === 0) return;
    inGroup = new Set(members.map((x) => x.id));
  } catch {
    return;
  }
  const strays = bqlHolders(ctx).filter((id) => !inGroup.has(id));
  if (strays.length > 0) ctx.flash(PICK.strays(strays.length, strays.map((id) => personName(ctx, id)).join(", ")));
}

const saveGroups: Page = {
  title: settingsMain.title,
  async post(ctx) {
    const control = ctx.form.get("controlGroupId") ?? "";
    const test = ctx.form.get("testGroupId") ?? "";
    if (control !== "" && control === test) {
      ctx.flash(S.sameGroup, true);
      return { redirect: "/cai-dat" };
    }
    const { machine } = ctx.deps.bot.services;
    if (control === (machine.controlGroupId ?? "") && test === (machine.testGroupId ?? "")) {
      ctx.flash(COMMON.nothingChanged);
      return { redirect: "/cai-dat" };
    }
    let listed: Map<string, { name: string; memberCount: number }>;
    try {
      listed = new Map((await ctx.deps.channel.listGroups()).map((g) => [g.id, { name: g.name, memberCount: g.memberCount }]));
    } catch {
      ctx.flash(S.groupsNotRead, true);
      return { redirect: "/cai-dat" };
    }
    for (const id of [control, test]) {
      if (id !== "" && !listed.has(id) && id !== machine.controlGroupId && id !== machine.testGroupId) {
        ctx.flash(S.groupNotListed, true);
        return { redirect: "/cai-dat" };
      }
      // A group with parents or students is never pinned, whatever the form says.
      const k = id === "" ? undefined : kindOf(ctx, id, listed.get(id)?.name);
      if (k && FAMILY_KINDS.has(k.kind)) {
        ctx.flash(PICK.refused(listed.get(id)?.name ?? ctx.deps.bot.services.directory.group(id)?.name ?? id, k.label), true);
        return { redirect: "/cai-dat" };
      }
    }
    if (!confirmed(ctx)) {
      ctx.flash(PICK.needsWord, true);
      return { redirect: "/cai-dat" };
    }
    const controlChanged = control !== "" && control !== machine.controlGroupId;
    try {
      updateMachineYaml(ctx.deps.dataDir, { controlGroupId: control || undefined, testGroupId: test || undefined });
    } catch (err) {
      ctx.log.error({ err }, "machine.yaml could not be written");
      ctx.flash(S.machineYamlFailed, true);
      return { redirect: "/cai-dat" };
    }
    // The bot reads these from the same object on every message, so both apply now. Only the test-mode allow-list is
    // built at start-up, so with test mode on the test group joins it after a restart.
    if (test) machine.testGroupId = test;
    else delete machine.testGroupId;
    if (control) machine.controlGroupId = control;
    else delete machine.controlGroupId;
    const chosen = (id: string): T => {
      const g = listed.get(id);
      return id === "" ? S.notChosen : g ? PICK.chosen(g.name, g.memberCount) : same(`“${ctx.deps.bot.services.directory.group(id)?.name ?? id}”`);
    };
    ctx.flash(PICK.saved(chosen(control), chosen(test)));
    if (machine.testMode && test !== "") ctx.flash(PICK.testModeRestart);
    if (controlChanged) await flashStrays(ctx, control);
    return { redirect: "/cai-dat" };
  },
};

export const settingsRoutes: Record<string, Page> = {
  "/cai-dat": settingsMain,
  "/cai-dat/khoa": saveKey,
  "/cai-dat/thu-bao-dong": testAlert,
  "/cai-dat/dat-lai": resetOverride,
  "/cai-dat/sua": editSetting,
  "/cai-dat/nguoi": savePeople,
  "/cai-dat/nhom": saveGroups,
};
