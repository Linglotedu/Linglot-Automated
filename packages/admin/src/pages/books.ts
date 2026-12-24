import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { KEPT_MEDIA } from "@linglot/core";
import type { Page, PageCtx, PageResult } from "../ctx.js";
import type { AdminDeps } from "../deps.js";
import { html, type Safe } from "../html.js";
import type { T } from "../i18n.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { BOOKS as S, COMMON } from "../strings.js";

/**
 * "Sách": the centre's books Vinh has, page by page. The page reads the library's tables and pictures, and changes them only
 * through the feature's own actions on the command bus (audited). A book comes in with `bot.mjs load-book`, never here.
 */
const PATH = "/sach";

type BookRow = { id: string; book_id: string; title: string; at: string; pages: number; first: number | null; last: number | null };
type KeyRow = { book_id: string; page: number; items_json: string };

type Db = AdminDeps["bot"]["services"]["db"];
const rows = <R>(db: Db, sql: string, ...p: unknown[]): R[] => db.prepare(sql).all(...p) as R[];
const kept = (deps: AdminDeps, ...parts: string[]): string => join(deps.dataDir, "media", KEPT_MEDIA, "books", ...parts);
const loaded = (db: Db): boolean => rows(db, "SELECT 1 FROM sqlite_master WHERE name = 'p_linglot_library'").length > 0;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

const booksOf = (db: Db): BookRow[] =>
  rows(db, `SELECT l.id, l.book_id, l.title, l.at,
    (SELECT COUNT(*) FROM p_linglot_library_pages p WHERE p.library_id = l.id) AS pages,
    (SELECT MIN(page) FROM p_linglot_library_pages p WHERE p.library_id = l.id) AS first,
    (SELECT MAX(page) FROM p_linglot_library_pages p WHERE p.library_id = l.id) AS last
    FROM p_linglot_library l WHERE l.state = 'ready' ORDER BY l.title, l.at`);

/** `book`: its own; null: it is on that of its level. */
const classesOf = (ctx: PageCtx): { id: string; level: string; book: string | null }[] =>
  rows(ctx.deps.bot.services.db, "SELECT c.id, c.level, b.book_id AS book FROM p_linglot_classes c LEFT JOIN p_linglot_class_books b ON b.class_id = c.id WHERE c.status = 'active' ORDER BY c.id");

/** A volume's answers as they were loaded with it; a workbook's are the class keys, which teachers correct. */
const keysOf = (db: Db, b: BookRow, classKeys: readonly KeyRow[]): readonly KeyRow[] =>
  /work ?book/iu.test(b.title)
    ? classKeys.filter((k) => same(k.book_id, b.book_id))
    : rows(db, "SELECT p.page, k.items_json FROM p_linglot_library_keys k JOIN p_linglot_library_pages p ON p.library_id = k.library_id AND p.idx = k.idx WHERE k.library_id = ? AND k.items_json <> '[]' ORDER BY p.page", b.id);

function keysPart(ctx: PageCtx, keys: readonly KeyRow[]): Safe | string {
  if (keys.length === 0) return "";
  return html`<details><summary>${ctx.t(S.keys(keys.length))}</summary>${keys.map((k) => {
    const items = JSON.parse(k.items_json) as { exercise: string; item: string; answers: string[] }[];
    return html`<p><strong>${ctx.t(S.page(k.page))}</strong><br>${items.map((i) => `${i.exercise}.${i.item} ${i.answers.join(" / ")}`).join("; ")}</p>`;
  })}</details>`;
}

function bookCard(ctx: PageCtx, b: BookRow, keys: readonly KeyRow[]): Safe {
  const { t, p } = ctx;
  const form = (path: string, body: Safe): Safe => html`<form method="post" action="${PATH}/${path}">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="id" value="${b.id}"><input type="hidden" name="nonce" value="${randomUUID()}">${body}</form>`;
  return html`<section class="card"><p><strong>${b.title}</strong> · <span class="pill ok">${t(S.pages(b.pages, b.first ?? 0, b.last ?? 0))}</span></p>
<p class="note">${formatVn(b.at, ctx.lang)}</p>
<p><a href="${PATH}?xem=${b.id}&amp;trang=${b.first ?? 1}">${t(S.look)}</a></p>
${keysPart(ctx, keysOf(ctx.deps.bot.services.db, b, keys))}
<details><summary>${t(S.change)}</summary>${form("sua", html`<label>${t(S.title)} <input type="text" name="ten" maxlength="120" required value="${b.title}"></label><div class="row"><button type="submit" class="small">${t(S.save)}</button></div>`)}
${form("xoa", html`<label><input type="checkbox" name="chac" value="yes" required> ${t(S.sure)}</label><div class="row"><button type="submit" class="small secondary" aria-label="${p(S.remove)}">${t(S.remove)}</button></div>`)}</details></section>`;
}

/** Each class with the book it works from, to be changed there. */
function classesPart(ctx: PageCtx, books: readonly BookRow[], keys: readonly KeyRow[]): Safe {
  const { t, p } = ctx;
  const classes = classesOf(ctx);
  if (classes.length === 0) return html`<p class="muted">${t(S.noClasses)}</p>`;
  const usual = ctx.deps.bot.services.settings.effective<{ books: Record<string, string> }>("answer-keys").books;
  const byLevel = (level: string): T => (usual[level] === undefined ? S.noBook : S.byLevel(usual[level]));
  const names = [...new Map([...books.map((b) => b.book_id), ...keys.map((k) => k.book_id), ...classes.flatMap((c) => (c.book === null ? [] : [c.book]))].map((b) => [b.trim().toLowerCase(), b])).values()].sort();
  return html`<p class="note">${t(S.byClassNote)}</p><table><tr><th>${t(S.colClass)}</th><th>${t(S.colBook)}</th></tr>${classes.map((c) => html`<tr><td>${c.id}</td><td><form method="post" action="${PATH}/lop">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="lop" value="${c.id}"><input type="hidden" name="nonce" value="${randomUUID()}"><div class="row"><select name="sach" aria-label="${p(S.colBook)} ${c.id}"><option value="">${p(byLevel(c.level))}</option>${names.map((b) => html`<option value="${b}"${c.book !== null && same(c.book, b) ? " selected" : ""}>${b}</option>`)}</select><button type="submit" class="small">${t(S.save)}</button></div></form></td></tr>`)}</table>`;
}

/** One page of a book, large, with the pages before and after it. */
function viewer(ctx: PageCtx, b: BookRow): PageResult {
  const { t, p } = ctx;
  const pages = rows<{ page: number }>(ctx.deps.bot.services.db, "SELECT page FROM p_linglot_library_pages WHERE library_id = ? ORDER BY page", b.id).map((r) => r.page);
  const asked = Number(ctx.query.get("trang"));
  const page = pages.includes(asked) ? asked : undefined;
  const link = (n: number | undefined, label: T): Safe | string => (n === undefined ? "" : html`<a href="${PATH}?xem=${b.id}&amp;trang=${n}">${t(label)}</a>`);
  return {
    body: html`<h2>${b.title}</h2><p><a href="${PATH}">${t(S.back)}</a></p>
<form method="get" action="${PATH}"><input type="hidden" name="xem" value="${b.id}"><div class="row"><label>${t(S.pageNumber)} <input type="number" name="trang" min="1" value="${Number.isInteger(asked) ? asked : ""}"></label><button type="submit" class="small">${t(COMMON.open)}</button></div></form>
<div class="row">${link(pages.findLast((n) => n < asked), S.before)} ${link(pages.find((n) => n > asked), S.after)}</div>
${page === undefined ? html`<p class="muted">${t(S.noPage)}</p>` : html`<p><img src="${PATH}/trang?id=${b.id}&amp;trang=${page}" alt="${p(S.page(page))}"></p>`}`,
  };
}

const page: Page = {
  title: S.heading,
  get(ctx) {
    const { t } = ctx;
    const { db } = ctx.deps.bot.services;
    if (!loaded(db)) return { body: html`<h2>${t(S.heading)}</h2><p class="muted">${t(S.notLoaded)}</p>` };
    const books = booksOf(db);
    const seen = books.find((b) => b.id === ctx.query.get("xem"));
    if (seen !== undefined) return viewer(ctx, seen);
    const keys = rows<KeyRow>(db, "SELECT book_id, page, items_json FROM p_linglot_answer_keys WHERE state = 'approved' AND items_json <> '[]' ORDER BY book_id, page");
    const without = [...new Set(keys.map((k) => k.book_id))].filter((id) => !books.some((b) => same(b.book_id, id)));
    return {
      body: html`<h2>${t(S.heading)}</h2><p>${t(S.intro)}</p>
<section class="part"><h3>${t(S.kept)}</h3>${books.length === 0 ? html`<p class="muted">${t(S.none)}</p>` : books.map((b) => bookCard(ctx, b, keys))}</section>
<section class="part" id="lop"><h3>${t(S.byClass)}</h3>${classesPart(ctx, books, keys)}</section>
${without.length === 0 ? "" : html`<section class="part"><h3>${t(S.keysOnly)}</h3>${without.map((id) => html`<section class="card"><p><strong>${id}</strong></p>${keysPart(ctx, keys.filter((k) => same(k.book_id, id)))}</section>`)}</section>`}`,
    };
  },
};

const picture: Page = {
  title: S.heading,
  get(ctx) {
    const { db } = ctx.deps.bot.services;
    const [id, n] = [ctx.query.get("id") ?? "", Number(ctx.query.get("trang"))];
    // The name is made from what the table says, never from the address.
    const r = loaded(db) ? rows<{ library_id: string; idx: number }>(db, "SELECT library_id, idx FROM p_linglot_library_pages WHERE library_id = ? AND page = ?", id, n)[0] : undefined;
    const name = r === undefined ? undefined : `${String(r.idx + 1).padStart(4, "0")}.jpg`;
    const path = r === undefined || name === undefined ? undefined : kept(ctx.deps, r.library_id, name);
    if (path === undefined || name === undefined || !existsSync(path)) return { status: 404, body: html`<p>${ctx.t(S.noPage)}</p>` };
    return { file: { path, name, type: "image/jpeg" } };
  },
};

async function act(deps: AdminDeps, action: string, args: Record<string, unknown>): Promise<boolean> {
  const out = await deps.bot.services.commands.run({ action, args, requester: { kind: "admin-page" }, reason: "books page" });
  return (out.status === "done" || out.status === "duplicate") && (out.result?.data as { ok?: boolean } | undefined)?.ok !== false;
}

const button = (action: string, args: (ctx: PageCtx) => Record<string, unknown> | undefined, said: T): Page => ({
  title: S.heading,
  async post(ctx): Promise<PageResult> {
    const a = args(ctx);
    const ok = a !== undefined && (await act(ctx.deps, action, { nonce: (ctx.form.get("nonce") ?? "").slice(0, 64) || randomUUID(), ...a }));
    ctx.flash(ok ? said : COMMON.badRequest, !ok);
    return { redirect: PATH };
  },
});

export const booksRoutes: Record<string, Page> = {
  [PATH]: page,
  [`${PATH}/trang`]: picture,
  [`${PATH}/sua`]: button("book.rename", (ctx) => ({ id: ctx.form.get("id") ?? "", title: ctx.form.get("ten") ?? "" }), S.saved),
  [`${PATH}/lop`]: button("book.assign", (ctx) => ({ classId: ctx.form.get("lop") ?? "", bookId: ctx.form.get("sach") ?? "" }), S.saved),
  [`${PATH}/xoa`]: button("book.remove", (ctx) => (ctx.form.get("chac") === "yes" ? { id: ctx.form.get("id") ?? "" } : undefined), S.removed),
};
