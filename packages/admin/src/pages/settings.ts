import { AuditLog, foldVi, SettingsError, type SettingField } from "@linglot/core";
import { KNOWN_SECRET_NAMES } from "@linglot/host";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { formatVn, hiddenCsrf } from "../layout.js";
import { updateMachineYaml } from "../machine-yaml.js";
import { auditSettingChange as audit, resetOverride as resetStored, SETTINGS_AUDIT_ACTION as AUDIT_ACTION } from "../settings-audit.js";

const SECRET_LABEL: Record<string, string> = {
  AI_GEMINI_KEY: "Khoá AI Gemini",
  AI_GROQ_KEY: "Khoá AI Groq",
  AI_OPENROUTER_KEY: "Khoá AI OpenRouter",
  AI_DEEPSEEK_KEY: "Khoá AI DeepSeek",
  AI_CLAUDE_KEY: "Khoá AI Claude",
  TELEGRAM_BOT_TOKEN: "Telegram: mã bot (nhận báo động)",
  TELEGRAM_CHAT_ID: "Telegram: mã cuộc trò chuyện nhận báo động",
  SMTP_URL: "E-mail báo động (địa chỉ SMTP)",
  GOOGLE_SA_JSON: "Tài khoản dịch vụ Google (JSON)",
  GITHUB_READ_TOKEN: "Token GitHub chỉ đọc (không bắt buộc, chỉ khi repo riêng tư)",
  BACKUP_PASSPHRASE: "Mật khẩu cho bản sao lưu ngoài máy",
};
const WITH_EXPIRY = new Set(["GITHUB_READ_TOKEN"]);
const PRIVATE_REPO_ONLY = new Set(["GITHUB_READ_TOKEN"]);
const MULTILINE = new Set(["GOOGLE_SA_JSON"]);
const MAX_SECRET_CHARS = 20_000;
const SECRET_NAMES: readonly string[] = KNOWN_SECRET_NAMES;

async function secretStatus(ctx: PageCtx, name: string): Promise<{ text: string; level: "ok" | "off" | "bad" }> {
  try {
    const m = await ctx.deps.secrets.meta(name);
    if (!m) return { text: "chưa có", level: "off" };
    if (m.unreadable) return { text: "không đọc được — hãy nhập lại", level: "bad" };
    const exp = m.expiresAt ? `, hết hạn ${m.expiresAt.slice(0, 10)}` : "";
    return { text: `đã có (đặt lúc ${formatVn(m.setAt)}${exp})`, level: "ok" };
  } catch {
    return { text: "không đọc được — hãy nhập lại", level: "bad" };
  }
}

async function keysSection(ctx: PageCtx): Promise<Safe> {
  const rows: Safe[] = [];
  for (const name of KNOWN_SECRET_NAMES) {
    const st = await secretStatus(ctx, name);
    const field = MULTILINE.has(name)
      ? html`<textarea name="value" rows="3" autocomplete="off" spellcheck="false" aria-label="Giá trị mới"></textarea>`
      : html`<input type="password" name="value" autocomplete="new-password" spellcheck="false" aria-label="Giá trị mới">`;
    const form = html`<form method="post" action="/cai-dat/khoa" class="card">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="name" value="${name}">
<strong>${SECRET_LABEL[name] ?? name}</strong> <code>${name}</code> — <span class="${st.level === "bad" ? "fix" : ""}">${st.text}</span>
<div class="row">${field}${WITH_EXPIRY.has(name) ? html`<label>Ngày hết hạn <input type="date" name="expiresAt"></label>` : ""}<button type="submit">${st.level === "ok" ? "Thay khoá" : "Lưu khoá"}</button></div>
</form>`;
    // The release repository is public: the token is only for a private one, so it stays folded away until it is needed.
    rows.push(PRIVATE_REPO_ONLY.has(name) && st.level === "off"
      ? html`<details class="card"><summary>Repo riêng tư (không bắt buộc)</summary><p>Chỉ cần khi Tri chuyển kho mã nguồn sang riêng tư. Kho hiện là công khai: để trống.</p>${form}</details>`
      : form);
  }
  return html`<h2>Khoá và mật khẩu</h2>
<p class="muted">Chỉ ghi, không xem lại được: ô nhập luôn để trống, trang này không bao giờ hiện giá trị đã lưu.</p>${rows}`;
}

function overridesSection(ctx: PageCtx): Safe {
  const { settings } = ctx.deps.bot.services;
  const list = settings.overrides();
  const hidden = settings.hiddenDefaults();
  const problems = settings.validateOverrides();
  return html`<h2>Cài đặt đã chỉnh riêng</h2>
${problems.map((p) => html`<div class="light bad"><span class="mark">✖</span><div>${p.messageVi}</div></div>`)}
${hidden.map((h) => html`<div class="light warn"><span class="mark">⚠</span><div>${nameOf(ctx, h.scope, h.path)}${h.classId ? ` (lớp ${h.classId})` : ""}: mặc định mới là ${JSON.stringify(h.default)} nhưng máy này đang dùng ${JSON.stringify(h.override)}. Bấm “Đặt lại” nếu muốn dùng mặc định mới.</div></div>`)}
${list.length === 0 ? html`<p>Chưa chỉnh gì riêng: mọi cài đặt đang theo mặc định.</p>` : html`<table><tr><th>Cài đặt</th><th>Giá trị</th><th>Ai đổi, lúc nào</th><th></th></tr>
${list.map((o) => html`<tr><td>${nameOf(ctx, o.scope, o.path)}${o.classId ? ` (lớp ${o.classId})` : ""}</td><td><code>${JSON.stringify(o.value)}</code></td><td>${o.setBy}, ${formatVn(o.setAt)}${o.reason ? html`<br>${o.reason}` : ""}</td>
<td>${resetCell(ctx, o.scope, o.path, o.classId)}</td></tr>`)}</table>`}`;
}

/** How the page may treat a stored override: by the edit class of its field (anything unlabelled is Tri's). */
function editOf(ctx: PageCtx, scope: string, path: string): SettingField["edit"] {
  try {
    return ctx.deps.bot.services.settings.fields(scope).find((f) => f.path === path)?.edit ?? "hidden";
  } catch {
    return "hidden";
  }
}

const TRI_ONLY_VI = "Mục này Tri đổi";

function resetCell(ctx: PageCtx, scope: string, path: string, classId: string): Safe {
  const edit = editOf(ctx, scope, path);
  if (edit === "readonly" || edit === "hidden") return html`<small>${TRI_ONLY_VI}.</small>`;
  const confirm = edit === "confirm" ? html`<label>Gõ chữ THAY DOI để xác nhận <input type="text" name="typed" autocomplete="off"></label>` : "";
  return html`<form method="post" action="/cai-dat/dat-lai">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="scope" value="${scope}"><input type="hidden" name="path" value="${path}"><input type="hidden" name="classId" value="${classId}">${confirm}<button type="submit" class="secondary">Đặt lại</button></form>`;
}

const SCOPE_VI: Record<string, string> = {
  outbox: "Hàng đợi gửi tin",
  pipeline: "Xử lý tin nhắn đến",
  archive: "Lưu trữ tin nhắn",
  commands: "Lệnh và duyệt",
  alerts: "Cảnh báo",
  ai: "AI",
  updates: "Tự cập nhật",
};
/** Typed to confirm a change of a `confirm` field (rate limits, quiet hours), like KHOI PHUC for a restore. */
const CONFIRM_WORD = "thay doi";
/** Secrets live in the key store, never in settings; a field that looks like one is still never shown or edited here. */
const SECRETISH = /(token|password|passphrase|secret|apikey)$/i;
const show = (v: unknown): string => (v === undefined ? "" : JSON.stringify(v) ?? "");

const scopeTitle = (ctx: PageCtx, scope: string): string => SCOPE_VI[scope] ?? ctx.deps.featureInfo?.(scope)?.titleVi ?? scope;

/** The fields of a scope the page shows: only those the scope labelled (an allowlist). */
function shownFields(ctx: PageCtx, scope: string): SettingField[] {
  return ctx.deps.bot.services.settings.fields(scope).filter((f) => f.edit !== "hidden" && f.labelVi !== undefined && !SECRETISH.test(f.path.split(".").at(-1) ?? ""));
}

/** "Phòng điều khiển: Giờ gửi tin buổi sáng…" for a labelled field, the code otherwise (Tri's own overrides). */
function nameOf(ctx: PageCtx, scope: string, path: string): string {
  let label: string | undefined;
  try {
    label = ctx.deps.bot.services.settings.fields(scope).find((f) => f.path === path)?.labelVi;
  } catch {
    label = undefined;
  }
  return label ? `${scopeTitle(ctx, scope)}: ${label}` : `${scope}.${path}`;
}

/** A value in words: bật/tắt, an enum's Vietnamese name, lists as JSON. */
function valueVi(f: Pick<SettingField, "kind" | "optionsVi">, v: unknown): string {
  if (v === undefined) return "(chưa đặt)";
  if (f.kind === "boolean") return v === true ? "bật" : "tắt";
  if (f.kind === "enum" && typeof v === "string") return f.optionsVi?.[v] ?? v;
  if (typeof v === "string" || typeof v === "number") return String(v);
  return show(v);
}

function fieldInput(f: SettingField): Safe {
  const v = f.value;
  const label = f.labelVi ?? f.path;
  switch (f.kind) {
    case "number":
      return html`<input type="number" name="value" value="${typeof v === "number" ? String(v) : ""}" step="any" aria-label="${label}">`;
    case "time":
      return html`<input type="time" name="value" value="${typeof v === "string" ? v : ""}" aria-label="${label}">`;
    case "boolean":
      return html`<select name="value" aria-label="${label}"><option value="true"${v === true ? " selected" : ""}>bật</option><option value="false"${v === true ? "" : " selected"}>tắt</option></select>`;
    case "enum":
      return html`<select name="value" aria-label="${label}">${(f.options ?? []).map((o) => html`<option value="${o}"${o === v ? " selected" : ""}>${f.optionsVi?.[o] ?? o}</option>`)}</select>`;
    case "string":
      return html`<input type="text" name="value" maxlength="${f.maxLength ?? 500}" value="${typeof v === "string" ? v : ""}" aria-label="${label}">`;
    default:
      return html`<textarea name="value" rows="${Math.min(12, Math.max(2, Math.ceil(show(v).length / 60)))}" spellcheck="false" aria-label="${label}">${v === undefined ? "" : JSON.stringify(v, null, 2)}</textarea>`;
  }
}

function fieldCell(ctx: PageCtx, scope: string, f: SettingField): Safe {
  if (f.edit === "readonly") return html`<code>${valueVi(f, f.value)}</code><br><small>Chỉ xem: nhờ Tri đổi.</small>`;
  const confirm = f.edit === "confirm"
    ? html`<label>Gõ chữ THAY DOI để xác nhận <input type="text" name="typed" autocomplete="off"></label><small>Đây là giới hạn giữ cho tài khoản Zalo an toàn: chỉ đổi khi Tri đồng ý.</small>`
    : "";
  return html`<form method="post" action="/cai-dat/sua">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="scope" value="${scope}"><input type="hidden" name="path" value="${f.path}"><div class="row">${fieldInput(f)}<button type="submit" class="secondary">Lưu</button></div>${confirm}</form>`;
}

function editorSection(ctx: PageCtx): Safe {
  const { settings } = ctx.deps.bot.services;
  const scopes = settings.scopeNames().flatMap((scope) => {
    const fields = shownFields(ctx, scope);
    if (fields.length === 0) return [];
    const rows = fields.map((f) => html`<tr><td>${f.labelVi}${f.overridden ? html`<br><small>(đã chỉnh riêng)</small>` : ""}</td>
<td>${fieldCell(ctx, scope, f)}</td>
<td>${valueVi(f, f.default)}</td></tr>`);
    return [html`<details><summary>${scopeTitle(ctx, scope)}</summary>
<table><tr><th>Cài đặt</th><th>Giá trị</th><th>Mặc định</th></tr>${rows}</table></details>`];
  });
  const audit = new AuditLog(ctx.deps.bot.services.db).list({ action: AUDIT_ACTION, limit: 10 });
  return html`<h2>Sửa cài đặt</h2>
<p>Sửa một giá trị rồi bấm “Lưu” ở dòng đó. Bot kiểm tra giá trị trước khi lưu; giá trị sai không được lưu. Dòng ghi “Chỉ xem” thì nhờ Tri đổi. Nếu không chắc, hỏi Tri trước khi đổi.</p>
${scopes}
${audit.length === 0 ? "" : html`<h3>Lịch sử thay đổi cài đặt</h3><table><tr><th>Lúc</th><th>Cài đặt</th><th>Trước → sau</th><th>Ai đổi</th></tr>
${audit.map((a) => {
    const x = a.args as { scope?: string; path?: string; old?: unknown; new?: unknown };
    const f = (() => {
      try {
        return settings.fields(x.scope ?? "").find((y) => y.path === x.path);
      } catch {
        return undefined;
      }
    })();
    const vi = (v: unknown): string => (f ? valueVi(f, v) : show(v));
    return html`<tr><td>${formatVn(a.at)}</td><td>${nameOf(ctx, x.scope ?? "", x.path ?? "")}</td><td><code>${vi(x.old)}</code> → <code>${x.new === null ? "mặc định" : vi(x.new)}</code></td><td>${a.actor === "admin-page" ? "Bảng điều khiển" : a.actor}</td></tr>`;
  })}</table>`}`;
}

/** The form value as the setting's kind; the schema then decides whether it is allowed. */
function parseValue(f: SettingField, raw: string): { ok: true; value: unknown } | { ok: false; vi: string } {
  const t = raw.trim();
  switch (f.kind) {
    case "number": {
      const n = Number(t.replace(",", "."));
      return t !== "" && Number.isFinite(n) ? { ok: true, value: n } : { ok: false, vi: `Giá trị “${t}” không hợp lệ: cần một con số.` };
    }
    case "boolean":
      return t === "true" || t === "false" ? { ok: true, value: t === "true" } : { ok: false, vi: "Giá trị không hợp lệ: chọn bật hoặc tắt." };
    case "enum":
      return (f.options ?? []).includes(t) ? { ok: true, value: t } : { ok: false, vi: "Giá trị không hợp lệ: chọn một mục trong danh sách." };
    case "json":
      try {
        return { ok: true, value: JSON.parse(t) as unknown };
      } catch {
        return { ok: false, vi: "Giá trị không hợp lệ: JSON viết sai (thiếu dấu ngoặc hoặc dấu phẩy?)." };
      }
    default: {
      const max = f.maxLength ?? 500;
      return t.length <= max ? { ok: true, value: t } : { ok: false, vi: `Giá trị không hợp lệ: dài quá ${max} ký tự.` };
    }
  }
}

type Person = { id: string; name: string };

async function controlMembers(ctx: PageCtx): Promise<{ people: Person[]; error?: string } | undefined> {
  const id = ctx.deps.bot.services.machine.controlGroupId;
  if (!id) return undefined;
  try {
    const m = await ctx.deps.channel.groupMembers(id);
    return { people: m.filter((x) => !x.isSelf).map((x) => ({ id: x.id, name: x.displayName })) };
  } catch (err) {
    ctx.log.warn({ err }, "control group members unavailable");
    const known = ctx.deps.bot.services.directory.membersOf(id).map((x) => ({ id: x.personZaloId, name: x.personZaloId }));
    return { people: known, error: "Chưa lấy được danh sách thành viên từ Zalo; đang hiện những người bot đã biết." };
  }
}

async function peopleSection(ctx: PageCtx): Promise<Safe> {
  const { machine, directory } = ctx.deps.bot.services;
  const m = await controlMembers(ctx);
  const admins = machine.admins;
  const adminBlock = html`<h3>Quản trị viên (đặt trong tệp cấu hình máy, chỉ xem)</h3>${admins.length === 0 ? html`<p>Chưa có.</p>` : html`<ul>${admins.map((a) => html`<li>${a}</li>`)}</ul>`}`;
  if (!m) {
    return html`<h2>Người và vai trò</h2><p>Chưa chọn nhóm điều khiển, nên chưa có danh sách người. Chọn nhóm điều khiển ở phần bên dưới trước.</p>${adminBlock}`;
  }
  return html`<h2>Người và vai trò</h2>
<p>Đây là các thành viên của nhóm điều khiển. Đánh dấu những người là <strong>ban quản lý</strong>: họ được duyệt tin và bật chế độ tự động. Không ai được tự cấp quyền.</p>
${m.error ? html`<p class="fix">${m.error}</p>` : ""}
<form method="post" action="/cai-dat/nguoi">${hiddenCsrf(ctx.csrf)}
<table><tr><th>Tên</th><th>Ban quản lý</th></tr>
${m.people.map((p) => html`<tr><td>${p.name}<input type="hidden" name="member" value="${p.id}"></td><td><label><input type="checkbox" name="bql" value="${p.id}"${directory.hasRole(p.id, "bql") ? " checked" : ""}> là ban quản lý</label></td></tr>`)}
</table><button type="submit">Lưu vai trò</button></form>
${adminBlock}`;
}

async function groupsSection(ctx: PageCtx): Promise<Safe> {
  const { machine } = ctx.deps.bot.services;
  let groups: { id: string; name: string }[] = [];
  let error: string | undefined;
  try {
    groups = (await ctx.deps.channel.listGroups()).map((g) => ({ id: g.id, name: g.name }));
  } catch (err) {
    ctx.log.warn({ err }, "group list unavailable");
    error = "Chưa lấy được danh sách nhóm từ Zalo (có thể chưa đăng nhập). Thử lại sau khi Zalo đã kết nối.";
  }
  const picker = (field: string, current: string | undefined): Safe => html`<select id="${field}" name="${field}"><option value="">(chưa chọn)</option>
${groups.map((g) => html`<option value="${g.id}"${g.id === current ? " selected" : ""}>${g.name}</option>`)}
${current && !groups.some((g) => g.id === current) ? html`<option value="${current}" selected>(nhóm đang chọn: ${current})</option>` : ""}</select>`;
  const allow = machine.testAllowList;
  return html`<h2>Nhóm điều khiển và nhóm thử nghiệm</h2>
<p>Bot chỉ nhận lệnh trong <strong>nhóm điều khiển</strong>, và khi thử nghiệm chỉ gửi vào <strong>nhóm thử nghiệm</strong>. Chọn từ các nhóm mà tài khoản Zalo đang tham gia.</p>
${error ? html`<p class="fix">${error}</p>` : ""}
<form method="post" action="/cai-dat/nhom">${hiddenCsrf(ctx.csrf)}
<label for="controlGroupId">Nhóm điều khiển</label>${picker("controlGroupId", machine.controlGroupId)}
<label for="testGroupId">Nhóm thử nghiệm</label>${picker("testGroupId", machine.testGroupId)}
<div class="row"><button type="submit"${groups.length === 0 ? " disabled" : ""}>Lưu hai nhóm</button></div></form>
<h3>Danh sách được phép gửi khi thử nghiệm</h3>
<p>Chế độ thử nghiệm: <strong>${machine.testMode ? "đang bật" : "đang tắt"}</strong>. Khi bật, bot chỉ gửi vào nhóm thử nghiệm và các mã dưới đây (chỉ xem; sửa trong tệp cấu hình máy).</p>
${allow.length === 0 ? html`<p>Không có mã nào thêm.</p>` : html`<ul>${allow.map((a) => html`<li>${a}</li>`)}</ul>`}`;
}

const settingsMain: Page = {
  titleVi: "Cài đặt",
  async get(ctx) {
    return { body: html`${await keysSection(ctx)}${overridesSection(ctx)}${editorSection(ctx)}${await groupsSection(ctx)}${await peopleSection(ctx)}` };
  },
};

const saveKey: Page = {
  titleVi: "Cài đặt",
  async post(ctx) {
    const name = ctx.form.get("name") ?? "";
    const value = (ctx.form.get("value") ?? "").trim();
    if (!SECRET_NAMES.includes(name)) {
      ctx.flash("Tên khoá không hợp lệ.", true);
      return { redirect: "/cai-dat" };
    }
    if (value === "" || value.length > MAX_SECRET_CHARS) {
      ctx.flash("Chưa nhập giá trị cho khoá (hoặc quá dài).", true);
      return { redirect: "/cai-dat" };
    }
    let expiresAt: string | undefined;
    const exp = ctx.form.get("expiresAt") ?? "";
    if (WITH_EXPIRY.has(name) && exp !== "") {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(exp) ? new Date(`${exp}T23:59:59+07:00`) : undefined;
      if (!d || Number.isNaN(d.getTime())) {
        ctx.flash("Ngày hết hạn không hợp lệ.", true);
        return { redirect: "/cai-dat" };
      }
      expiresAt = d.toISOString();
    }
    try {
      await ctx.deps.secrets.set(name, value, expiresAt ? { expiresAt } : undefined);
      ctx.log.info({ name }, "secret saved from the admin page");
      ctx.flash(`Đã lưu ${SECRET_LABEL[name] ?? name}.`);
    } catch (err) {
      ctx.log.error({ name, err }, "secret could not be saved");
      ctx.flash("Không lưu được khoá. Thử lại hoặc báo Tri.", true);
    }
    return { redirect: "/cai-dat" };
  },
};

const resetOverride: Page = {
  titleVi: "Cài đặt",
  post(ctx) {
    const scope = ctx.form.get("scope") ?? "";
    const path = ctx.form.get("path") ?? "";
    const classId = ctx.form.get("classId") ?? "";
    const { services } = ctx.deps.bot;
    if (!services.settings.overrides().some((o) => o.scope === scope && o.path === path && o.classId === classId)) {
      ctx.flash("Không tìm thấy cài đặt này.", true);
      return { redirect: "/cai-dat" };
    }
    const edit = editOf(ctx, scope, path);
    if (edit === "readonly" || edit === "hidden") {
      ctx.flash(`${TRI_ONLY_VI}: “${nameOf(ctx, scope, path)}” chưa được đặt lại.`, true);
      return { redirect: "/cai-dat" };
    }
    if (edit === "confirm" && foldVi(ctx.form.get("typed") ?? "") !== CONFIRM_WORD) {
      ctx.flash(`${nameOf(ctx, scope, path)}: chưa gõ đúng chữ xác nhận THAY DOI nên chưa đặt lại.`, true);
      return { redirect: "/cai-dat" };
    }
    resetStored(services, ctx.clock, { scope, path, classId, actor: "admin-page", reason: "Bảng điều khiển" });
    ctx.log.info({ scope, path, classId }, "setting reset from the admin page");
    ctx.flash(`Đã đặt lại “${nameOf(ctx, scope, path)}” về mặc định.`);
    return { redirect: "/cai-dat" };
  },
};

const editSetting: Page = {
  titleVi: "Cài đặt",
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
      ctx.flash("Không tìm thấy cài đặt này.", true);
      return { redirect: "/cai-dat" };
    }
    const name = nameOf(ctx, scope, path);
    if (field.edit === "readonly") {
      ctx.flash(`${name}: cài đặt này chỉ xem trên trang; nhờ Tri đổi.`, true);
      return { redirect: "/cai-dat" };
    }
    if (field.edit === "confirm" && foldVi(ctx.form.get("typed") ?? "") !== CONFIRM_WORD) {
      ctx.flash(`${name}: chưa gõ đúng chữ xác nhận THAY DOI nên chưa lưu.`, true);
      return { redirect: "/cai-dat" };
    }
    const parsed = parseValue(field, ctx.form.get("value") ?? "");
    if (!parsed.ok) {
      ctx.flash(`${name}: ${parsed.vi}`, true);
      return { redirect: "/cai-dat" };
    }
    if (show(parsed.value) === show(field.value)) {
      ctx.flash("Không có gì thay đổi.");
      return { redirect: "/cai-dat" };
    }
    try {
      settings.setOverride(scope, path, parsed.value, "admin-page", "Sửa từ Bảng điều khiển");
    } catch (err) {
      if (!(err instanceof SettingsError)) throw err;
      ctx.flash(`${name}: giá trị không hợp lệ (${err.messageVi})`, true);
      return { redirect: "/cai-dat" };
    }
    audit(ctx, scope, path, field.value, parsed.value);
    // A changed time (for example a digest time) moves the next run of its job.
    scheduler.regenerate();
    ctx.log.info({ scope, path }, "setting changed from the admin page");
    ctx.flash(`Đã lưu “${name}”.`);
    return { redirect: "/cai-dat" };
  },
};

const savePeople: Page = {
  titleVi: "Cài đặt",
  async post(ctx) {
    const m = await controlMembers(ctx);
    if (!m) {
      ctx.flash("Chưa chọn nhóm điều khiển.", true);
      return { redirect: "/cai-dat" };
    }
    const shown = new Set(ctx.form.getAll("member"));
    const allowed = new Set(m.people.map((p) => p.id));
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
    ctx.flash(changed === 0 ? "Không có gì thay đổi." : `Đã lưu vai trò (${changed} thay đổi).`);
    return { redirect: "/cai-dat" };
  },
};

const saveGroups: Page = {
  titleVi: "Cài đặt",
  async post(ctx) {
    const control = ctx.form.get("controlGroupId") ?? "";
    const test = ctx.form.get("testGroupId") ?? "";
    if (control !== "" && control === test) {
      ctx.flash("Nhóm điều khiển và nhóm thử nghiệm phải là hai nhóm khác nhau.", true);
      return { redirect: "/cai-dat" };
    }
    const { machine } = ctx.deps.bot.services;
    let known: Set<string>;
    try {
      known = new Set((await ctx.deps.channel.listGroups()).map((g) => g.id));
    } catch {
      ctx.flash("Chưa lấy được danh sách nhóm từ Zalo nên chưa lưu được.", true);
      return { redirect: "/cai-dat" };
    }
    for (const id of [control, test]) {
      if (id !== "" && !known.has(id) && id !== machine.controlGroupId && id !== machine.testGroupId) {
        ctx.flash("Nhóm đã chọn không nằm trong danh sách nhóm của tài khoản.", true);
        return { redirect: "/cai-dat" };
      }
    }
    try {
      updateMachineYaml(ctx.deps.dataDir, { controlGroupId: control || undefined, testGroupId: test || undefined });
    } catch (err) {
      ctx.log.error({ err }, "machine.yaml could not be written");
      ctx.flash("Không ghi được tệp cấu hình máy. Báo Tri.", true);
      return { redirect: "/cai-dat" };
    }
    // The bot reads these from the same object on every message, so the control group applies now. The test-mode
    // allow-list is built at start-up, so the test group applies after a restart.
    if (test) machine.testGroupId = test;
    else delete machine.testGroupId;
    if (control) machine.controlGroupId = control;
    else delete machine.controlGroupId;
    ctx.flash("Đã lưu. Nhóm điều khiển có hiệu lực ngay; nhóm thử nghiệm có hiệu lực sau khi khởi động lại bot.");
    return { redirect: "/cai-dat" };
  },
};

export const settingsRoutes: Record<string, Page> = {
  "/cai-dat": settingsMain,
  "/cai-dat/khoa": saveKey,
  "/cai-dat/dat-lai": resetOverride,
  "/cai-dat/sua": editSetting,
  "/cai-dat/nguoi": savePeople,
  "/cai-dat/nhom": saveGroups,
};
