import { AuditLog, foldVi, SettingsError, type SettingField } from "@linglot/core";
import { KNOWN_SECRET_NAMES, pingRemoteCheck, secretShapeProblem } from "@linglot/host";
import { randomBytes } from "node:crypto";
import type { Page, PageCtx } from "../ctx.js";
import { html, raw, type Safe } from "../html.js";
import { join, perLang, same, type T } from "../i18n.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { updateMachineYaml } from "../machine-yaml.js";
import { auditSettingChange as audit, resetOverride as resetStored, SETTINGS_AUDIT_ACTION as AUDIT_ACTION } from "../settings-audit.js";
import { COMMON, FEATURES, LAYOUT, LOGIN, SETUP, PICK, SCOPE, SECRET_LABEL, SETTINGS as S, STATUS } from "../strings.js";
import { passwordProblem } from "../password.js";
import { RELAY_KEY, RELAY_PATH } from "../relay.js";
import { PASSWORD_PROBLEM } from "./login.js";

const WITH_EXPIRY = new Set(["GITHUB_READ_TOKEN"]);
const PRIVATE_REPO_ONLY = new Set(["GITHUB_READ_TOKEN"]);
const MULTILINE = new Set(["GOOGLE_SA_JSON"]);
const MAX_SECRET_CHARS = 20_000;
const SECRET_NAMES: readonly string[] = KNOWN_SECRET_NAMES;
const secretLabel = (name: string): T => SECRET_LABEL[name] ?? same(name);

async function secretStatus(ctx: PageCtx, name: string): Promise<{ text: T; when?: T; level: "ok" | "off" | "bad" }> {
  try {
    const m = await ctx.deps.secrets.meta(name);
    if (!m) return { text: S.secretNone, level: "off" };
    if (m.unreadable) return { text: S.secretBad, level: "bad" };
    return { text: S.secretSet, when: perLang((l) => S.secretSetAt(formatVn(m.setAt, l), m.expiresAt?.slice(0, 10))), level: "ok" };
  } catch {
    return { text: S.secretBad, level: "bad" };
  }
}

/** The keys most machines need, shown first; every other key waits under “Khoá khác” until Tri asks for it. */
const ESSENTIAL_KEYS: readonly string[] = ["AI_OPENROUTER_KEY", "AI_GEMINI_KEY", "AI_GEMINI_FREE_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "HEALTHCHECK_URL"];

/** One key: its name and state on the left, the write-only box and the button on the right. */
async function keyRow(ctx: PageCtx, name: string): Promise<{ row: Safe; level: "ok" | "off" | "bad" }> {
  const { t, p } = ctx;
  const st = await secretStatus(ctx, name);
  if (name === RELAY_KEY) {
    // Made here, never typed: the person carries it to the Zoom tool once.
    const row = html`<li class="key"><form method="post" action="/cai-dat/khoa-diem-danh">
${hiddenCsrf(ctx.csrf)}<div class="name"><strong>${t(secretLabel(name))}</strong><span class="pill ${st.level}">${t(st.text)}</span>${st.when ? html`<span class="meta">${t(st.when)}</span> ` : ""}<small><code>${name}</code></small></div>
<div class="entry"><button type="submit"${st.level === "ok" ? raw(' class="secondary"') : ""}>${t(st.level === "ok" ? S.relayRemake : S.relayMake)}</button></div>
</form></li>`;
    return { row, level: st.level };
  }
  const field = MULTILINE.has(name)
    ? html`<textarea name="value" rows="3" autocomplete="off" spellcheck="false" aria-label="${p(join(secretLabel(name), S.newValue))}"></textarea>`
    : html`<input type="password" name="value" autocomplete="new-password" spellcheck="false" aria-label="${p(join(secretLabel(name), S.newValue))}">`;
  const row = html`<li class="key"><form method="post" action="/cai-dat/khoa">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="name" value="${name}">
<div class="name"><strong>${t(secretLabel(name))}</strong><span class="pill ${st.level}">${t(st.text)}</span>${st.when ? html`<span class="meta">${t(st.when)}</span> ` : ""}<small><code>${name}</code></small>${PRIVATE_REPO_ONLY.has(name) ? html`<p class="note">${t(S.privateRepoNote)}</p>` : ""}</div>
<div class="entry">${field}${WITH_EXPIRY.has(name) ? html`<label>${t(S.expiresAt)} <input type="date" name="expiresAt"></label>` : ""}<button type="submit"${st.level === "ok" ? raw(' class="secondary"') : ""}>${t(st.level === "ok" ? S.replaceKey : S.saveKey)}</button></div>
</form></li>`;
  return { row, level: st.level };
}

async function keysSection(ctx: PageCtx): Promise<Safe> {
  const { t } = ctx;
  const essential: Safe[] = [];
  const others: Safe[] = [];
  let otherBad = false;
  for (const name of KNOWN_SECRET_NAMES) {
    const r = await keyRow(ctx, name);
    if (ESSENTIAL_KEYS.includes(name)) essential.push(r.row);
    else {
      others.push(r.row);
      if (r.level === "bad") otherBad = true;
    }
  }
  // An unreadable key among the others is a problem: the fold opens so it is not hidden.
  return html`<section id="khoa" class="part"><h2>${t(S.keysHeading)}</h2>
<p class="note">${t(S.keysIntro)}</p>
<ul class="keys">${essential}
<li><form method="post" action="/cai-dat/thu-bao-dong">${hiddenCsrf(ctx.csrf)}<div class="row"><button type="submit" class="secondary">${t(S.testAlert)}</button><span class="note">${t(S.testAlertIntro)}</span></div></form></li></ul>
<details class="fold"${otherBad ? raw(" open") : ""}><summary>${t(S.otherKeys)}${otherBad ? html` <span class="pill bad">${t(S.otherKeysBad)}</span>` : ""}</summary>
<p class="note">${t(S.otherKeysIntro)}</p>
<ul class="keys">${others}</ul></details></section>`;
}

/** Problems with stored settings and defaults that changed under an override: shown open, they need someone. */
function overrideNotices(ctx: PageCtx): Safe {
  const { t } = ctx;
  const { settings } = ctx.deps.bot.services;
  const hidden = settings.hiddenDefaults();
  // A setting or feature this version no longer has is ignored by the bot and needs nobody.
  const problems = settings.validateOverrides().filter((x) => x.problem !== "unknown-scope" && x.problem !== "unknown-path");
  return html`${problems.map((x) => html`<div class="light bad"><span class="mark">✖</span><div>${t({ vi: x.messageVi, en: x.messageEn })}</div></div>`)}
${hidden.map((h) => html`<div class="light warn"><span class="mark">⚠</span><div>${t(S.newDefault(nameOf(ctx, h.scope, h.path), h.classId || undefined, JSON.stringify(h.default), JSON.stringify(h.override)))}</div></div>`)}`;
}

/** Every setting this computer changed from its default, folded: who changed it, when, and the reset. */
function overridesFold(ctx: PageCtx): Safe {
  const { t } = ctx;
  const list = ctx.deps.bot.services.settings.overrides();
  const named = (scope: string, path: string, classId: string): T => (classId ? S.ofClass(nameOf(ctx, scope, path), classId) : nameOf(ctx, scope, path));
  return html`<details class="fold"><summary>${t(S.overridesCount(list.length))}</summary>
${list.length === 0 ? html`<p class="muted">${t(S.noOverrides)}</p>` : html`<div class="scroll"><table><tr><th>${t(S.colSetting)}</th><th>${t(S.colValue)}</th><th>${t(S.colWho)}</th><th></th></tr>
${list.map((o) => html`<tr><td>${t(named(o.scope, o.path, o.classId))}</td><td><code>${JSON.stringify(o.value)}</code></td><td>${o.setBy === "admin-page" ? t(S.byDashboard) : o.setBy}, ${formatVn(o.setAt, ctx.lang)}${o.reason ? html`<br>${t(knownReason(o.reason))}` : ""}</td>
<td>${resetCell(ctx, o.scope, o.path, o.classId)}</td></tr>`)}</table></div>`}</details>`;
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

/** "Phòng điều khiển: Thông báo được gửi tới…" for a labelled field, the code otherwise (Tri's own overrides). */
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

/** The labelled settings, one fold per part of the bot, and the last changes. */
function editorFold(ctx: PageCtx): Safe {
  const { t } = ctx;
  const { settings } = ctx.deps.bot.services;
  const scopes = settings.scopeNames().flatMap((scope) => {
    const fields = shownFields(ctx, scope);
    if (fields.length === 0) return [];
    const rows = fields.map((f) => html`<tr><td>${t(labelOf(f))}${f.overridden ? html`<br><small>${t(S.overridden)}</small>` : ""}</td>
<td>${fieldCell(ctx, scope, f)}</td>
<td>${t(valueOf(f, f.default))}</td></tr>`);
    return [html`<details><summary>${t(scopeTitle(ctx, scope))}</summary>
<div class="scroll"><table><tr><th>${t(S.colSetting)}</th><th>${t(S.colValue)}</th><th>${t(S.colDefault)}</th></tr>${rows}</table></div></details>`];
  });
  return html`<details class="fold"><summary>${t(S.editorHeading)}</summary>
<p class="note">${t(S.editorIntro)}</p>
${scopes}</details>`;
}

function historyFold(ctx: PageCtx): Safe {
  const { t } = ctx;
  const { settings } = ctx.deps.bot.services;
  const audit = new AuditLog(ctx.deps.bot.services.db).list({ action: AUDIT_ACTION, limit: 10 });
  if (audit.length === 0) return html``;
  return html`<details class="fold"><summary>${t(S.history)}</summary><div class="scroll"><table><tr><th>${t(S.colAt)}</th><th>${t(S.colSetting)}</th><th>${t(S.colChange)}</th><th>${t(S.colBy)}</th></tr>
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
  })}</table></div></details>`;
}

function advancedSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  return html`<section id="nang-cao" class="part"><h2>${t(S.advancedHeading)}</h2>
<p class="note">${t(S.advancedIntro)}</p>
${overrideNotices(ctx)}
${editorFold(ctx)}
${overridesFold(ctx)}
${historyFold(ctx)}</section>`;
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

export async function controlMembers(ctx: PageCtx): Promise<{ people: Person[]; error?: T } | undefined> {
  const id = ctx.deps.bot.services.machine.controlGroupId;
  if (!id) return undefined;
  try {
    const m = await ctx.deps.channel.groupMembers(id);
    return { people: m.filter((x) => !x.isSelf).map((x) => ({ id: x.id, name: x.displayName || personName(ctx, x.id) })) };
  } catch (err) {
    ctx.log.warn({ err }, "control group members unavailable");
    const known = ctx.deps.bot.services.directory.membersOf(id).map((x) => ({ id: x.personZaloId, name: personName(ctx, x.personZaloId) }));
    return { people: known, error: S.membersFallback };
  }
}

/** Everyone who holds the management role (bql), whether or not they are in the control group. */
export const bqlHolders = (ctx: PageCtx): string[] => holdersOf(ctx, "bql");

function holdersOf(ctx: PageCtx, role: string): string[] {
  return (ctx.deps.bot.services.db.prepare("SELECT DISTINCT person_zalo_id AS id FROM dir_roles WHERE role = ? ORDER BY person_zalo_id").all(role) as { id: string }[]).map((r) => r.id);
}

/** The name a person last wrote under, from the archive; their id when the bot never saw them write. */
function personName(ctx: PageCtx, id: string): string {
  const r = ctx.deps.bot.services.db.prepare("SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(id) as { n: string } | undefined;
  return r?.n ?? id;
}

/**
 * A person as the page shows them: their name (from the control group's member list, else the name they last wrote
 * under) with the Zalo ID small beside it, or the ID with "chưa biết tên" when the bot has never seen a name.
 */
function personCell(ctx: PageCtx, id: string, known: ReadonlyMap<string, string>): Safe {
  const name = known.get(id) || personName(ctx, id);
  if (name === id) return html`<span class="person">${id} <small>(${ctx.t(S.unknownName)})</small></span>`;
  return html`<span class="person">${name}<small>${id}</small></span>`;
}

async function peopleSection(ctx: PageCtx): Promise<Safe> {
  const { t } = ctx;
  const { machine, directory } = ctx.deps.bot.services;
  const m = await controlMembers(ctx);
  const admins = machine.admins;
  const names = new Map((m?.people ?? []).map((x) => [x.id, x.name] as const));
  const adminBlock = html`<div class="panel"><h3>${t(S.admins)}</h3>${admins.length === 0 ? html`<p class="muted">${t(S.noneYet)}</p>` : html`<ul>${admins.map((a) => html`<li>${personCell(ctx, a, names)}</li>`)}</ul>`}</div>`;
  const holders = bqlHolders(ctx);
  const inGroup = new Set((m?.people ?? []).map((x) => x.id));
  // Holders outside the control group stay visible so their role can be taken away (a person who left, a wrong pin).
  const strays = holders.filter((id) => !inGroup.has(id));
  const strayRows = strays.map((id) => html`<tr><td>${personName(ctx, id)} <small>(${t(PICK.notInGroup)})</small><input type="hidden" name="holder" value="${id}"></td><td><label><input type="checkbox" name="bql" value="${id}" checked> ${t(S.isManagement)}</label></td></tr>`);
  if (!m) {
    return html`<div class="panel"><h3>${t(S.peopleHeading)}</h3><p>${t(S.noControl)}</p>${strays.length === 0 ? "" : html`<p>${t(PICK.holdersIntro)}</p>
<form method="post" action="/cai-dat/nguoi">${hiddenCsrf(ctx.csrf)}<table><tr><th>${t(S.colName)}</th><th>${t(S.colManagement)}</th></tr>${strayRows}</table><button type="submit">${t(S.saveRoles)}</button></form>`}</div>${adminBlock}`;
  }
  return html`<div class="panel"><h3>${t(S.peopleHeading)}</h3>
<p class="note">${t(S.peopleIntro)}</p>
${holders.length === 0 ? html`<p class="fix">${t(PICK.noManagement)}</p>` : ""}
${m.error ? html`<p class="fix">${t(m.error)}</p>` : ""}
<form method="post" action="/cai-dat/nguoi">${hiddenCsrf(ctx.csrf)}
<table><tr><th>${t(S.colName)}</th><th>${t(S.colManagement)}</th><th>${t(S.colOwner)}</th></tr>
${m.people.map((x) => html`<tr><td>${x.name}<input type="hidden" name="member" value="${x.id}"></td><td><label><input type="checkbox" name="bql" value="${x.id}"${directory.hasRole(x.id, "bql") ? " checked" : ""}> ${t(S.isManagement)}</label></td>
<td><label><input type="radio" name="owner" value="${x.id}"${directory.hasRole(x.id, "owner") ? " checked" : ""}> ${t(S.isOwner)}</label></td></tr>`)}
${strays.length === 0 ? "" : html`<tr><td colspan="3"><small>${t(PICK.holdersIntro)}</small></td></tr>${strayRows}`}
</table><button type="submit">${t(S.saveRoles)}</button></form></div>
${adminBlock}`;
}

/** Kinds of group that belong to a class (its families, its teachers): never the control or the test group. */
const FAMILY_KINDS = new Set(["main", "private", "one_to_one", "teachers"]);
/**
 * What the bot takes a group to be: the directory's kind, or, while the directory does not know the group yet (before
 * the first group sync), what the pack's name rules read its name as ("chưa rõ loại" when neither knows).
 */
const kindOf = (ctx: PageCtx, id: string, name?: string): { kind: string; label: T } => {
  let kind: string = ctx.deps.bot.services.directory.group(id)?.kind ?? "unknown";
  if (kind === "unknown" && name !== undefined && ctx.deps.recognizeKind) kind = ctx.deps.recognizeKind(name);
  return { kind, label: STATUS.kind[kind] ?? STATUS.kind.unknown ?? same(kind) };
};

/** The groups that may be pinned (never a family group), each labelled with its members and kind; or why there are none. */
export async function safeGroups(ctx: PageCtx): Promise<{ groups: { id: string; name: string; label: string }[]; error?: T }> {
  try {
    const groups = (await ctx.deps.channel.listGroups())
      .filter((g) => !FAMILY_KINDS.has(kindOf(ctx, g.id, g.name).kind))
      .map((g) => ({ id: g.id, name: g.name, label: ctx.p(PICK.option(g.name, g.memberCount, kindOf(ctx, g.id, g.name).label)) }));
    return { groups };
  } catch (err) {
    ctx.log.warn({ err }, "group list unavailable");
    return { groups: [], error: S.groupsUnavailable };
  }
}

/** A `<select>` of those groups, with the current one kept even when Zalo no longer lists it. */
export function groupPicker(ctx: PageCtx, groups: { id: string; label: string }[], field: string, current: string | undefined): Safe {
  const { p } = ctx;
  return html`<select id="${field}" name="${field}"><option value="">${p(S.notChosen)}</option>
${groups.map((g) => html`<option value="${g.id}"${g.id === current ? " selected" : ""}>${g.label}</option>`)}
${current && !groups.some((g) => g.id === current) ? html`<option value="${current}" selected>${p(S.currentGroup(current))}</option>` : ""}</select>`;
}

async function groupsSection(ctx: PageCtx): Promise<Safe> {
  const { t } = ctx;
  const { machine } = ctx.deps.bot.services;
  const { groups, error } = await safeGroups(ctx);
  const picker = (field: string, current: string | undefined): Safe => groupPicker(ctx, groups, field, current);
  const allow = machine.testAllowList;
  return html`<div class="panel"><h3>${t(S.groupsHeading)}</h3>
<p>${t(S.groupsIntro)}</p>
<p class="note">${t(PICK.onlySafe)}</p>
${error ? html`<p class="fix">${t(error)}</p>` : ""}
<form method="post" action="/cai-dat/nhom">${hiddenCsrf(ctx.csrf)}
<label for="controlGroupId">${t(S.controlGroup)}</label>${picker("controlGroupId", machine.controlGroupId)}
<label for="testGroupId">${t(S.testGroup)}</label>${picker("testGroupId", machine.testGroupId)}
<label>${t(S.confirmWord)} <input type="text" name="typed" autocomplete="off"></label>
<div class="row"><button type="submit"${groups.length === 0 ? " disabled" : ""}>${t(S.saveGroups)}</button></div></form>
</div>
<details class="fold"><summary>${t(S.allowHeading)}</summary>
<p>${ctx.tb(machine.testMode ? S.testModeOn : S.testModeOff)}</p>
${allow.length === 0 ? html`<p class="muted">${t(S.noExtra)}</p>` : html`<ul>${allow.map((a) => html`<li>${a}</li>`)}</ul>`}</details>`;
}

/** The dashboard password: set the first one, or change it (the current one is asked for). */
function passwordSection(ctx: PageCtx): Safe {
  const { t } = ctx;
  const isSet = ctx.auth.passwords.isSet();
  return html`<section id="mat-khau" class="part"><h2>${t(LOGIN.sectionHeading)}</h2>
<p class="note">${t(isSet ? LOGIN.sectionIntroSet : LOGIN.sectionIntroNone)}</p>
<form method="post" action="/cai-dat/mat-khau">${hiddenCsrf(ctx.csrf)}
${isSet ? html`<label for="pwNow">${t(LOGIN.current)}</label><input id="pwNow" type="password" name="current" autocomplete="current-password">` : ""}
<label for="pwNew">${t(LOGIN.newPassword)}</label><input id="pwNew" type="password" name="password" autocomplete="new-password">
<label for="pwAgain">${t(LOGIN.again)}</label><input id="pwAgain" type="password" name="again" autocomplete="new-password">
<div class="row"><button type="submit">${t(isSet ? LOGIN.change : LOGIN.setFirst)}</button></div></form></section>`;
}

/**
 * Sets or changes the dashboard password (`back` may send the person to the setup page instead of Cài đặt). A change
 * needs the current password, counted by the same limit as signing in; this browser gets a new session at once.
 */
export function savePasswordFrom(ctx: PageCtx, back: string): { redirect: string; cookies?: string[] } {
  const { passwords, limit, address } = ctx.auth;
  const now = ctx.clock.now();
  if (passwords.isSet()) {
    const blocked = limit.blockedUntil(address, now);
    if (blocked) {
      ctx.flash(LOGIN.wait(formatVn(blocked, "vi").slice(0, 5)), true);
      return { redirect: back };
    }
    if (!limit.take(now)) {
      ctx.flash(LOGIN.busy, true);
      return { redirect: back };
    }
    if (!passwords.verify(ctx.form.get("current") ?? "")) {
      limit.failed(address, now);
      ctx.flash(LOGIN.wrongCurrent, true);
      return { redirect: back };
    }
  }
  const pw = ctx.form.get("password") ?? "";
  const problem = passwordProblem(pw, ctx.form.get("again") ?? "");
  if (problem) {
    ctx.flash(PASSWORD_PROBLEM[problem], true);
    return { redirect: back };
  }
  passwords.set(pw, now);
  ctx.log.info({}, "dashboard password set from the admin page");
  ctx.flash(LOGIN.saved);
  return { redirect: back, cookies: ctx.auth.sessionCookies() };
}

const savePassword: Page = {
  title: LAYOUT.nav.settings,
  post: (ctx) => savePasswordFrom(ctx, "/cai-dat#mat-khau"),
};

const settingsMain: Page = {
  title: LAYOUT.nav.settings,
  async get(ctx) {
    const { t } = ctx;
    const parts: [string, T][] = [["khoa", S.partKeys], ["nhom", S.partGroups], ["mat-khau", LOGIN.sectionHeading], ["nang-cao", S.advancedHeading]];
    return {
      body: html`<h2>${t(LAYOUT.nav.settings)}</h2>
<p class="note"><a href="/thiet-lap">${t(SETUP.reopen)}</a>. ${t(SETUP.reopenNote)}</p>
<nav class="subnav" aria-label="${ctx.p(S.partsLabel)}">${parts.map(([id, label]) => html`<a href="#${id}">${t(label)}</a>`)}</nav>
${await keysSection(ctx)}
<section id="nhom" class="part"><h2>${t(S.partGroups)}</h2>${await groupsSection(ctx)}${await peopleSection(ctx)}</section>
${passwordSection(ctx)}
${advancedSection(ctx)}`,
    };
  },
};

/** Makes the Zoom tool's key, stores it and shows it on this one page, never again. */
const makeRelayKey: Page = {
  title: LAYOUT.nav.settings,
  async post(ctx) {
    const { t } = ctx;
    const key = randomBytes(32).toString("base64url");
    await ctx.deps.secrets.set(RELAY_KEY, key);
    ctx.log.info({ name: RELAY_KEY }, "the attendance key was made on the admin page");
    return {
      body: html`<h2>${t(S.relayMadeHeading)}</h2><p>${t(S.relayMadeIntro)}</p>
<ul class="keys"><li><strong>STAFF_KEY</strong><p><code>${key}</code></p></li><li><strong>STAFF_URL</strong><p>${t(S.relayAddress)} <code>${RELAY_PATH}</code></p></li></ul>
<p class="note">${t(S.relayMadeNote)}</p><p><a href="/cai-dat#khoa">${t(S.relayBack)}</a></p>`,
    };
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

export async function flashTelegramTest(ctx: PageCtx): Promise<void> {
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
    // A changed time (for example a reminder time) moves the next run of its job.
    scheduler.regenerate();
    ctx.log.info({ scope, path }, "setting changed from the admin page");
    ctx.flash(S.saved(name));
    return { redirect: "/cai-dat" };
  },
};

const savePeople: Page = {
  title: settingsMain.title,
  async post(ctx) {
    const changed = await saveRoles(ctx);
    ctx.flash(changed === 0 ? COMMON.nothingChanged : S.rolesSaved(changed));
    return { redirect: "/cai-dat" };
  },
};

/** Applies the management ticks of a people form (members of the control group, and holders outside it); returns how many changed. */
export async function saveRoles(ctx: PageCtx): Promise<number> {
  const m = (await controlMembers(ctx)) ?? { people: [] };
  const shown = new Set(ctx.form.getAll("member"));
  const allowed = new Set(m.people.map((x) => x.id));
  const ticked = new Set(ctx.form.getAll("bql"));
  const { directory } = ctx.deps.bot.services;
  const dropManagement = (id: string): void => {
    directory.revokeRole(id, "bql");
    directory.revokeRole(id, "owner");
  };
  let changed = 0;
  for (const id of shown) {
    if (!allowed.has(id)) continue;
    const want = ticked.has(id);
    if (want === directory.hasRole(id, "bql")) continue;
    if (want) directory.grantRole(id, "bql");
    else dropManagement(id);
    changed++;
  }
  // A holder outside the control group can only lose the role here.
  for (const id of new Set(ctx.form.getAll("holder"))) {
    if (allowed.has(id) || ticked.has(id) || !directory.hasRole(id, "bql")) continue;
    dropManagement(id);
    changed++;
  }
  // The owner (one person, also management): their answer counts when two people answer an approval differently.
  const owner = ctx.form.get("owner");
  if (owner !== null && allowed.has(owner) && ticked.has(owner) && !directory.hasRole(owner, "owner")) {
    for (const id of holdersOf(ctx, "owner")) directory.revokeRole(id, "owner");
    directory.grantRole(owner, "owner");
    changed++;
  }
  return changed;
}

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
    await applyGroups(ctx, { requireWord: true });
    return { redirect: "/cai-dat" };
  },
};

/**
 * Pins the control and test groups from the form (`controlGroupId`, `testGroupId`), with every check the page makes:
 * never one group for both, only a group Zalo lists, never a family group, and the typed word when `requireWord`
 * (the setup page's first choice has nothing to protect yet). Says what happened in a flash; true when saved.
 */
export async function applyGroups(ctx: PageCtx, o: { requireWord: boolean }): Promise<boolean> {
  const control = ctx.form.get("controlGroupId") ?? "";
  const test = ctx.form.get("testGroupId") ?? "";
  const fail = (x: T): false => {
    ctx.flash(x, true);
    return false;
  };
  if (control !== "" && control === test) return fail(S.sameGroup);
  const { machine } = ctx.deps.bot.services;
  if (control === (machine.controlGroupId ?? "") && test === (machine.testGroupId ?? "")) {
    ctx.flash(COMMON.nothingChanged);
    return false;
  }
  let listed: Map<string, { name: string; memberCount: number }>;
  try {
    listed = new Map((await ctx.deps.channel.listGroups()).map((g) => [g.id, { name: g.name, memberCount: g.memberCount }]));
  } catch {
    return fail(S.groupsNotRead);
  }
  for (const id of [control, test]) {
    if (id !== "" && !listed.has(id) && id !== machine.controlGroupId && id !== machine.testGroupId) {
      return fail(S.groupNotListed);
    }
    // A group with parents or students is never pinned, whatever the form says.
    const k = id === "" ? undefined : kindOf(ctx, id, listed.get(id)?.name);
    if (k && FAMILY_KINDS.has(k.kind)) {
      return fail(PICK.refused(listed.get(id)?.name ?? ctx.deps.bot.services.directory.group(id)?.name ?? id, k.label));
    }
  }
  if (o.requireWord && !confirmed(ctx)) return fail(PICK.needsWord);
  const controlChanged = control !== "" && control !== machine.controlGroupId;
  try {
    updateMachineYaml(ctx.deps.dataDir, { controlGroupId: control || undefined, testGroupId: test || undefined });
  } catch (err) {
    ctx.log.error({ err }, "machine.yaml could not be written");
    return fail(S.machineYamlFailed);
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
  return true;
}

export const settingsRoutes: Record<string, Page> = {
  "/cai-dat": settingsMain,
  "/cai-dat/khoa": saveKey,
  "/cai-dat/khoa-diem-danh": makeRelayKey,
  "/cai-dat/thu-bao-dong": testAlert,
  "/cai-dat/dat-lai": resetOverride,
  "/cai-dat/sua": editSetting,
  "/cai-dat/nguoi": savePeople,
  "/cai-dat/nhom": saveGroups,
  "/cai-dat/mat-khau": savePassword,
};
