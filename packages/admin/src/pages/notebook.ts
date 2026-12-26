import { randomUUID } from "node:crypto";
import type { Page, PageCtx, PageResult } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { same, type T } from "../i18n.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { COMMON, NOTEBOOK as S } from "../strings.js";

/**
 * "Sổ tay của Vinh": the questions he waits on, what he remembers (with who, when and an undo), and what to fix. The page
 * reads the notebook's tables and changes them only through the feature's own actions on the command bus (audited).
 */
const PATH = "/so-tay";

type QuestionRow = { id: number; text_json: string; thread_id: string; person_id: string | null; class_id: string | null; state: string; asked_at: string | null; created_at: string; follow_ups: number; escalated_at: string | null };
type MemoryRow = { id: number; kind: string; class_id: string | null; person_id: string | null; student_id: string | null; text: string; value_json: string | null; by_id: string; by_role: string; at: string; until_at: string | null };
type FactRow = { id: number; text: string; class_id: string | null; level: string | null; audience: string; expires_at: string | null; by: string; created_at: string };
type NoteRow = { id: number; kind: string; what: string; instead: string; excerpt: string; class_id: string | null; times: number; status: string; comment: string; created_at: string; last_at: string };

function rows<R>(ctx: PageCtx, sql: string, ...p: unknown[]): R[] {
  return ctx.deps.bot.services.db.prepare(sql).all(...p) as R[];
}

const loaded = (ctx: PageCtx): boolean => rows(ctx, "SELECT 1 FROM sqlite_master WHERE name = 'f_notebook_memories'").length > 0;

/** The name this person last wrote under, else their id. */
function nameOf(ctx: PageCtx, id: string): string {
  return rows<{ n: string }>(ctx, "SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1", id)[0]?.n ?? id;
}
const threadName = (ctx: PageCtx, id: string): string => ctx.deps.bot.services.directory.group(id)?.name ?? nameOf(ctx, id);
const kindName = (k: string, of: Record<string, T>): T => of[k] ?? same(k);

function questionsPart(ctx: PageCtx): Safe {
  const { t } = ctx;
  const list = rows<QuestionRow>(ctx, "SELECT * FROM f_notebook_questions WHERE state IN ('queued', 'open', 'draft') ORDER BY id DESC LIMIT 100");
  if (list.length === 0) return html`<p class="muted">${t(S.noQuestions)}</p>`;
  return html`<table><tr><th>${t(S.colQuestion)}</th><th>${t(S.colWhere)}</th><th>${t(S.colWhen)}</th></tr>
${list.map((q) => {
    const question = (JSON.parse(q.text_json) as { question: T }).question;
    const state = q.state === "queued" ? S.queued : q.state === "draft" ? S.draft : q.escalated_at !== null ? S.escalated : S.reminded(q.follow_ups);
    return html`<tr><td>${t(question)}</td><td>${threadName(ctx, q.thread_id)}${q.person_id !== null && q.person_id !== q.thread_id ? html`<br><small>${nameOf(ctx, q.person_id)}</small>` : ""}</td><td>${formatVn(q.asked_at ?? q.created_at, ctx.lang)}<br><small>${t(state)}</small></td></tr>`;
  })}</table>`;
}

const form = (ctx: PageCtx, path: string, id: number, body: Safe): Safe =>
  html`<form method="post" action="${PATH}/${path}">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="id" value="${id}"><input type="hidden" name="nonce" value="${randomUUID()}">${body}</form>`;

function scopeOf(ctx: PageCtx, m: MemoryRow): Safe {
  const student = m.student_id === null ? undefined : rows<{ name: string }>(ctx, "SELECT name FROM p_linglot_students WHERE id = ?", m.student_id)[0]?.name;
  const parts = [student, m.class_id ?? undefined, m.person_id !== null ? nameOf(ctx, m.person_id) : undefined].filter((x) => x !== undefined);
  return parts.length === 0 ? ctx.t(S.everyClass) : html`${parts.join(", ")}`;
}

/** Who said it and when, and the last moment it holds (`end` is the start of the day after). */
const said = (ctx: PageCtx, by: string, at: string, end: string | null): Safe =>
  html`<p class="note">${ctx.t(S.saidBy(by === "bot" ? "Vinh" : by === "admin-page" ? ctx.p(S.thisPage) : nameOf(ctx, by), formatVn(at, ctx.lang)))}${end !== null ? html` ${ctx.t(S.until(formatVn(new Date(Date.parse(end) - 60_000).toISOString(), ctx.lang)))}` : ""}</p>`;

/** What is so at the centre, for a level or for a class: he answers from it. */
function factsPart(ctx: PageCtx): Safe {
  const { t, p } = ctx;
  const list = rows<FactRow>(ctx, `SELECT id, text, class_id, level, audience, expires_at, "by", created_at FROM p_linglot_notes WHERE forgotten_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC LIMIT 300`, ctx.clock.now().toISOString());
  if (list.length === 0) return html`<p class="muted">${t(S.noFacts)}</p>`;
  return html`${list.map((n) => html`<section class="card"><p><strong>${n.class_id ?? n.level ?? t(S.everyClass)}</strong> · ${t(n.audience === "family" ? S.forFamilies : S.forStaff)}</p>
<p>${n.text}</p>
${said(ctx, n.by, n.created_at, n.expires_at)}
<div class="row">${form(ctx, "bo", n.id, html`<input type="hidden" name="fact" value="yes"><button type="submit" class="small secondary">${t(S.drop)}</button>`)}</div>
<details><summary>${t(S.edit)}</summary>${form(ctx, "sua", n.id, html`<textarea name="text" rows="2" maxlength="1000" aria-label="${p(S.edit)}">${n.text}</textarea><p class="note">${t(S.editFact)}</p><div class="row"><select name="fact" aria-label="${p(S.whoHears)}">${(["family", "staff"] as const).map((a) => html`<option value="${a}"${a === n.audience ? " selected" : ""}>${p(a === "family" ? S.forFamilies : S.forStaff)}</option>`)}</select><button type="submit" class="small">${t(S.save)}</button></div>`)}</details></section>`)}`;
}

function memoriesPart(ctx: PageCtx): Safe {
  const { t, p } = ctx;
  const list = rows<MemoryRow>(ctx, "SELECT * FROM f_notebook_memories WHERE ended_at IS NULL AND (until_at IS NULL OR until_at > ?) ORDER BY kind = 'rule' DESC, at DESC LIMIT 300", ctx.clock.now().toISOString());
  if (list.length === 0) return html`<p class="muted">${t(S.noMemories)}</p>`;
  return html`${list.map((m) => {
    const isSetting = (m.value_json ?? "").includes('"changes"');
    return html`<section class="card"><p><strong>${t(isSetting ? S.setting : kindName(m.kind, S.memoryKinds))}</strong> · ${scopeOf(ctx, m)}</p>
<p>${m.text}</p>
${said(ctx, m.by_id, m.at, m.until_at)}
<div class="row">${form(ctx, "bo", m.id, html`<button type="submit" class="small secondary">${t(isSetting ? S.undo : S.drop)}</button>`)}</div>
<details><summary>${t(S.edit)}</summary>${form(ctx, "sua", m.id, html`<textarea name="text" rows="2" maxlength="500" aria-label="${p(S.edit)}">${m.text}</textarea>${isSetting ? html`<p class="note">${t(S.editSetting)}</p>` : ""}<div class="row"><button type="submit" class="small">${t(S.save)}</button></div>`)}</details></section>`;
  })}`;
}

function notesPart(ctx: PageCtx): Safe {
  const { t, p } = ctx;
  const list = rows<NoteRow>(ctx, "SELECT * FROM f_notebook_notes ORDER BY status = 'done', status = 'new' DESC, kind = 'tool', times DESC, last_at DESC LIMIT 200");
  if (list.length === 0) return html`<p class="muted">${t(S.noNotes)}</p>`;
  return html`<form method="post" action="${PATH}/chep">${hiddenCsrf(ctx.csrf)}<div class="row"><button type="submit" class="secondary">${t(S.copy)}</button></div></form>
${list.map((n) => {
    const people = rows<{ person_id: string; tell: string }>(ctx, "SELECT person_id, tell FROM f_notebook_note_people WHERE note_id = ?", n.id);
    const told = people.filter((x) => x.tell === "told").length;
    return html`<section class="card"><p><strong>${t(kindName(n.kind, S.noteKinds))}</strong>${n.times > 1 ? html` · ${t(S.times(n.times))}` : ""}${n.class_id !== null ? html` · ${n.class_id}` : ""} · <span class="pill${n.status === "done" ? " ok" : n.status === "doing" ? " warn" : ""}">${t(kindName(n.status, S.statuses))}</span></p>
<p>${n.what}</p>
${n.instead !== "" ? html`<p class="note">${t(S.instead)} ${n.instead}</p>` : ""}
<p class="note">${formatVn(n.last_at, ctx.lang)}${people.length > 0 ? html` · ${people.map((x) => nameOf(ctx, x.person_id)).join(", ")}` : ""}${told > 0 ? html` · ${t(S.told(told))}` : ""}</p>
${n.excerpt !== "" ? html`<details><summary>${t(S.excerpt)}</summary><pre>${n.excerpt}</pre></details>` : ""}
${n.status !== "done" && (n.kind === "rule" || n.kind === "wrong-answer") ? html`<details><summary>${t(S.apply)}</summary>${form(ctx, "lam-theo", n.id, html`<textarea name="text" rows="2" maxlength="500" aria-label="${p(S.apply)}">${n.what}</textarea><p class="note">${t(S.applyNote)}</p><div class="row"><button type="submit" class="small">${t(S.apply)}</button></div>`)}</details>` : ""}
${form(ctx, "viec", n.id, html`<div class="row"><select name="status" aria-label="${p(S.status)}">${(["new", "doing", "done"] as const).map((s) => html`<option value="${s}"${s === n.status ? " selected" : ""}>${p(S.statuses[s] as T)}</option>`)}</select>
<input type="text" name="comment" maxlength="1000" value="${n.comment}" placeholder="${p(S.comment)}" aria-label="${p(S.comment)}"><button type="submit" class="small">${t(S.save)}</button></div>
${n.status !== "done" && n.kind !== "tool" && people.length > 0 ? html`<label><input type="checkbox" name="tell" value="yes"> ${t(S.tell)}</label>` : ""}`)}</section>`;
  })}`;
}

const page: Page = {
  title: S.heading,
  get(ctx) {
    const { t } = ctx;
    if (!loaded(ctx)) return { body: html`<h2>${t(S.heading)}</h2><p class="muted">${t(S.notLoaded)}</p>` };
    return {
      body: html`<h2>${t(S.heading)}</h2><p>${t(S.intro)}</p>
<section class="part" id="can-sua"><h3>${t(S.toFix)}</h3><p class="note">${t(S.toFixNote)}</p>${notesPart(ctx)}</section>
<section class="part" id="cho-tra-loi"><h3>${t(S.waiting)}</h3>${questionsPart(ctx)}</section>
<section class="part" id="thong-tin"><h3>${t(S.facts)}</h3><p class="note">${t(S.factsNote)}</p>${factsPart(ctx)}</section>
<section class="part" id="dang-nho"><h3>${t(S.remembered)}</h3>${memoriesPart(ctx)}</section>`,
    };
  },
};

/** Runs one of the feature's dashboard actions; true when it did something. */
async function act(ctx: PageCtx, action: string, args: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown }> {
  const nonce = (ctx.form.get("nonce") ?? "").slice(0, 64) || randomUUID();
  const out = await ctx.deps.bot.services.commands.run({ action, args: { ...args, nonce }, requester: { kind: "admin-page" }, reason: "notebook page" });
  const data = out.result?.data as { ok?: boolean } | undefined;
  return { ok: (out.status === "done" || out.status === "duplicate") && data?.ok !== false, data };
}

const button = (action: string, args: (ctx: PageCtx) => Record<string, unknown>, said: T): Page => ({
  title: S.heading,
  async post(ctx): Promise<PageResult> {
    const id = Number(ctx.form.get("id"));
    const r = Number.isInteger(id) && id > 0 ? await act(ctx, action, { id, ...args(ctx) }) : { ok: false };
    ctx.flash(r.ok ? said : COMMON.badRequest, !r.ok);
    return { redirect: PATH };
  },
});

const copy: Page = {
  title: S.copy,
  async post(ctx) {
    const { t, p } = ctx;
    const r = await act(ctx, "notebook.copy", {});
    const text = (r.data as { text?: string } | undefined)?.text ?? "";
    return {
      title: S.copy,
      body: html`<h2>${t(S.copy)}</h2><p>${t(text === "" ? S.copyNothing : S.copyNote)}</p>
${text === "" ? "" : html`<textarea id="chep" rows="16" readonly aria-label="${p(S.copy)}">${text}</textarea><div class="row"><button type="button" data-copy="chep">${t(S.copyButton)}</button></div>`}
<p><a href="${PATH}">${t(S.back)}</a></p>`,
    };
  },
};

export const notebookRoutes: Record<string, Page> = {
  [PATH]: page,
  [`${PATH}/bo`]: button("notebook.drop", (ctx) => ({ fact: ctx.form.get("fact") === "yes" }), S.dropped),
  [`${PATH}/sua`]: button("notebook.reword", (ctx) => ({ text: ctx.form.get("text") ?? "", ...(ctx.form.has("fact") ? { fact: ctx.form.get("fact") } : {}) }), S.saved),
  [`${PATH}/lam-theo`]: button("notebook.apply", (ctx) => ({ text: ctx.form.get("text") ?? "" }), S.applied),
  [`${PATH}/viec`]: button("notebook.decide", (ctx) => ({ status: ctx.form.get("status") ?? "", comment: ctx.form.get("comment") ?? "", tell: ctx.form.get("tell") === "yes" }), S.saved),
  [`${PATH}/chep`]: copy,
};
