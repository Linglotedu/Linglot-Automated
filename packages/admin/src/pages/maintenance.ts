import { join } from "node:path";
import { foldVi, UPDATES_SCOPE, type UpdateSettings } from "@linglot/core";
import { msgOf, type Page, type PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { ago, formatVn, hiddenCsrf } from "../layout.js";
import { MOVE_RE, newestFile, sizeVi, SUPPORT_RE } from "../files.js";
import { auditSettingChange } from "../settings-audit.js";
import { backupFiles } from "../status-model.js";
import { buildSupportZip } from "../support.js";

type AlertRowDb = { at: string; level: string; key: string; title_vi: string; detail_vi: string; repeat_count: number };

const LEVEL_VI: Record<string, string> = { critical: "Nghiêm trọng", warn: "Chú ý", info: "Thông tin" };
const RESTORE_WORD = "khoi phuc";
const MOVE_WORD = "chuyen may";
const DAY = 86_400_000;
const size = sizeVi;
const supportDir = (ctx: PageCtx): string => join(ctx.deps.dataDir, "support");
const backupsDir = (ctx: PageCtx): string => join(ctx.deps.dataDir, "backups");

function recentAlerts(ctx: PageCtx): AlertRowDb[] {
  return ctx.deps.bot.services.db.prepare("SELECT at, level, key, title_vi, detail_vi, repeat_count FROM alerts ORDER BY id DESC LIMIT 20").all() as AlertRowDb[];
}

function post(ctx: PageCtx, action: string, label: string, extra: Safe | string = "", cls = ""): Safe {
  return html`<form method="post" action="${action}">${hiddenCsrf(ctx.csrf)}${extra}<button type="submit" class="${cls}">${label}</button></form>`;
}

function updateSection(ctx: PageCtx): Safe {
  const link = ctx.deps.bot.services.launcher;
  if (link.connected) link.requestStatus();
  const st = link.lastStatus();
  const recent = recentAlerts(ctx).filter((a) => a.key.startsWith("update-watch") && ctx.clock.now().getTime() - new Date(a.at).getTime() < DAY);
  return html`<h2>Cập nhật</h2>
${recent.length > 0 ? html`<div class="light bad"><span class="mark">✖</span><div><strong>Sau lần cập nhật gần đây có lỗi</strong>${recent[0]?.detail_vi ?? ""}<div class="fix">Việc cần làm: nếu bot chạy không ổn, bấm “Quay lại bản trước”, rồi báo Tri.</div></div></div>` : ""}
${link.connected ? "" : html`<div class="light off"><span class="mark">–</span><div>Không nối được với trình cập nhật (bot đang chạy ở chế độ phát triển, không qua trình khởi chạy). Hai nút dưới chưa dùng được.</div></div>`}
<p>${st ? html`Tình trạng: <strong>${st.messageVi}</strong> (${formatVn(st.at)}${st.from && st.to ? `, ${st.from} → ${st.to}` : ""})` : "Chưa có thông tin cập nhật."}</p>
<div class="row">${post(ctx, "/bao-tri/cap-nhat", "Cập nhật bây giờ")}${post(ctx, "/bao-tri/quay-lai", "Quay lại bản trước", "", "secondary")}</div>
${autoUpdateBlock(ctx)}`;
}

function autoUpdateBlock(ctx: PageCtx): Safe {
  const u = ctx.deps.bot.services.settings.effective<UpdateSettings>(UPDATES_SCOPE);
  return html`<h3>Tự cập nhật</h3>
${u.auto
    ? html`<p>Tự cập nhật: <strong>đang bật</strong>. Mỗi ngày lúc ${u.autoAt} (giờ Việt Nam) máy tự kiểm tra và cài bản mới, như khi bấm “Cập nhật bây giờ”. Hôm nào bot đang gửi tin hàng loạt thì để sang hôm sau.</p>
${post(ctx, "/bao-tri/tu-cap-nhat", "Tạm dừng tự cập nhật", html`<input type="hidden" name="auto" value="off">`, "secondary")}`
    : html`<p>Tự cập nhật: <strong>đang tạm dừng</strong>. Máy chỉ cập nhật khi có người bấm “Cập nhật bây giờ”.</p>
${post(ctx, "/bao-tri/tu-cap-nhat", "Bật lại tự cập nhật", html`<input type="hidden" name="auto" value="on">`)}`}
<p class="muted">Giờ tự cập nhật đổi được ở mục Cài đặt, phần “Sửa cài đặt” (Tự cập nhật, <code>autoAt</code>).</p>`;
}

function backupSection(ctx: PageCtx): Safe {
  const files = backupFiles(ctx.deps.dataDir);
  const now = ctx.clock.now();
  return html`<h2>Sao lưu và khôi phục</h2>
<div class="row">${post(ctx, "/bao-tri/sao-luu", "Sao lưu ngay")}</div>
${files.length === 0 ? html`<p>Chưa có bản sao lưu nào.</p>` : html`<table><tr><th>Tệp</th><th>Lúc</th><th>Cỡ</th></tr>
${files.slice(0, 10).map((f) => html`<tr><td>${f.name}</td><td>${formatVn(f.at)} (${ago(f.at, now)})</td><td>${size(f.bytes)}</td></tr>`)}</table>`}
<h3>Nhận dữ liệu từ máy cũ (làm trên máy mới)</h3>
<form method="post" action="/bao-tri/tai-len" data-upload>${hiddenCsrf(ctx.csrf)}
<p>Chọn tệp chuyển máy (<code>linglot-move-….lglbk</code>) đã chép từ máy cũ, ví dụ trong USB hoặc thư mục Tải về, rồi bấm “Tải tệp chuyển máy lên”. Sau đó dùng “Khôi phục từ một bản sao lưu” bên dưới.</p>
<label for="moveUpload">Tệp chuyển máy</label><input id="moveUpload" type="file" name="file" accept=".lglbk">
<div class="row"><button type="submit">Tải tệp chuyển máy lên</button></div>
<p class="muted" data-status role="status"></p>
<noscript><p class="fix">Cần bật JavaScript trong trình duyệt để tải tệp lên.</p></noscript></form>
<details id="khoi-phuc"><summary>Khôi phục từ một bản sao lưu</summary>
${ctx.deps.restore ? html`<form method="post" action="/bao-tri/khoi-phuc">${hiddenCsrf(ctx.csrf)}
<p class="fix">Khôi phục thay toàn bộ dữ liệu hiện tại bằng bản đã chọn. Dữ liệu sau thời điểm đó sẽ mất.</p>
<label for="restoreFile">Bản sao lưu</label><select id="restoreFile" name="file">${files.map((f) => html`<option value="${f.name}">${f.name} — ${formatVn(f.at)}</option>`)}</select>
<label for="restorePass">Mật khẩu của bản sao lưu (nếu có)</label><input id="restorePass" type="password" name="passphrase" autocomplete="off">
<label for="restoreTyped">Gõ chữ KHOI PHUC để xác nhận</label><input id="restoreTyped" type="text" name="typed" autocomplete="off">
<div class="row"><button type="submit" class="danger"${files.length === 0 ? " disabled" : ""}>Khôi phục</button></div></form>`
    : html`<p>Khôi phục cần dừng bot trước, nên không làm được từ trang này. Nhờ Tri chạy lệnh khôi phục với một trong các tệp ở bảng trên.</p>`}
</details>`;
}

function moveSection(ctx: PageCtx): Safe {
  return html`<h2>Chuyển máy</h2>
<details><summary>Chuyển bot sang máy tính khác</summary>
${ctx.deps.move ? html`<form method="post" action="/bao-tri/chuyen-may">${hiddenCsrf(ctx.csrf)}
<p class="fix">Bot sẽ tạo một tệp mã hoá chứa mọi dữ liệu và khoá, rồi dừng và không chạy lại trên máy này. Ghi nhớ mật khẩu: mất mật khẩu thì không mở được tệp.</p>
<label for="mvPass">Mật khẩu cho tệp chuyển máy (ít nhất 8 ký tự)</label><input id="mvPass" type="password" name="passphrase" autocomplete="new-password">
<label for="mvPass2">Nhập lại mật khẩu</label><input id="mvPass2" type="password" name="passphrase2" autocomplete="new-password">
<label for="mvTyped">Gõ chữ CHUYEN MAY để xác nhận</label><input id="mvTyped" type="text" name="typed" autocomplete="off">
<div class="row"><button type="submit" class="danger">Chuyển máy</button></div></form>`
    : html`<p>Chuyển máy chưa dùng được từ trang này. Nhờ Tri chạy lệnh sao lưu để chuyển máy.</p>`}
</details>`;
}

function errorsSection(ctx: PageCtx): Safe {
  const rows = recentAlerts(ctx);
  return html`<h2>Lỗi và cảnh báo gần đây</h2>
${rows.length === 0 ? html`<p>Chưa có cảnh báo nào.</p>` : html`<table><tr><th>Lúc</th><th>Mức</th><th>Nội dung</th></tr>
${rows.map((r) => html`<tr><td>${formatVn(r.at)}</td><td>${LEVEL_VI[r.level] ?? r.level}</td><td><strong>${r.title_vi}${r.repeat_count > 1 ? ` (×${r.repeat_count})` : ""}</strong><br>${r.detail_vi}</td></tr>`)}</table>`}`;
}

/** Only the Vietnamese summary: a raw error (older pauses stored it after a colon) stays in the log. */
const pausedReasonVi = (reason: string | null): string => (reason ?? "").replace(/:[\s\S]*$/, "").trim() || "Lỗi nhiều lần liên tiếp";

function pausedJobsSection(ctx: PageCtx): Safe {
  const paused = ctx.deps.bot.services.scheduler.list().filter((j) => j.pausedReason !== null && j.active);
  return html`<h2 id="tam-dung">Công việc bị tạm dừng</h2>
${paused.length === 0 ? html`<p>Không có công việc nào bị tạm dừng.</p>` : html`<p>Bot tạm dừng một công việc định kỳ khi nó lỗi nhiều lần liên tiếp. Khi lỗi đã được sửa (hoặc Tri bảo làm), bấm “Chạy lại”: công việc chạy lại từ lần hẹn giờ kế tiếp.</p>
<table><tr><th>Công việc</th><th>Lý do</th><th></th></tr>
${paused.map((j) => html`<tr><td>${ctx.deps.featureInfo?.(j.feature)?.titleVi ?? j.feature}: ${j.jobId}${j.classId ? ` (lớp ${j.classId})` : ""}</td><td>${pausedReasonVi(j.pausedReason)}</td>
<td>${post(ctx, "/bao-tri/chay-lai", "Chạy lại", html`<input type="hidden" name="key" value="${j.key}">`, "secondary")}</td></tr>`)}</table>`}`;
}

function supportSection(ctx: PageCtx): Safe {
  const newest = newestFile(supportDir(ctx), SUPPORT_RE);
  return html`<h2 id="bao-loi">Báo lỗi cho Tri</h2>
<p>Bấm “Báo lỗi cho Tri” để tạo gói báo lỗi: nhật ký 3 ngày gần nhất, tình trạng bot và kết quả kiểm tra máy. Không có tin nhắn, khoá hay mật khẩu. Gói cũng được gửi qua e-mail nếu đã cài e-mail báo động.</p>
${post(ctx, "/bao-tri/bao-loi", "Báo lỗi cho Tri")}
${newest ? html`<div class="card"><p>Gói gần nhất: <strong>${newest.name}</strong> (${size(newest.bytes)}, tạo lúc ${formatVn(newest.at)}).</p>
<p><a class="button" href="/bao-tri/bao-loi/tai-ve" download>Tải gói báo lỗi về</a></p>
<p>Trình duyệt lưu tệp vào thư mục Tải về (Downloads). Mở Zalo, vào cuộc trò chuyện với Tri và gửi tệp này cho Tri qua Zalo (bấm biểu tượng kẹp giấy, chọn tệp).</p></div>` : html`<p class="muted">Chưa có gói báo lỗi nào.</p>`}`;
}

const main: Page = {
  titleVi: "Bảo trì",
  get(ctx) {
    return { body: html`<h2>Bảo trì</h2>${updateSection(ctx)}${backupSection(ctx)}${moveSection(ctx)}${pausedJobsSection(ctx)}${errorsSection(ctx)}${supportSection(ctx)}` };
  },
};

const requestUpdate: Page = {
  titleVi: "Bảo trì",
  post(ctx) {
    const link = ctx.deps.bot.services.launcher;
    if (ctx.form.get("confirm") !== "yes") {
      const st = link.lastStatus();
      return {
        titleVi: "Xác nhận cập nhật",
        body: html`<h2>Cập nhật bây giờ?</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>Bot sẽ dừng, cập nhật rồi khởi động lại.</strong>Mất vài phút, trong thời gian đó bot không trả lời.</div></div>
<h3>Ghi chú cập nhật</h3>
${st?.notesVi && st.notesVi.length > 0 ? html`<ul>${st.notesVi.map((n) => html`<li>${n}</li>`)}</ul>` : html`<p>Chưa có ghi chú. ${st ? st.messageVi : "Trình cập nhật chưa báo bản mới nào."}${st?.from && st.to ? ` (${st.from} → ${st.to})` : ""}</p>`}
<form method="post" action="/bao-tri/cap-nhat">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="confirm" value="yes">
<div class="row"><button type="submit">Đồng ý, cập nhật</button> <a class="button secondary" href="/bao-tri">Không, quay lại</a></div></form>`,
      };
    }
    ctx.flash(link.requestUpdate() ? "Đã yêu cầu cập nhật. Xem tình trạng ở mục Cập nhật." : "Không gửi được yêu cầu: bot không chạy qua trình khởi chạy.", !link.connected);
    return { redirect: "/bao-tri" };
  },
};

const requestRollback: Page = {
  titleVi: "Bảo trì",
  post(ctx) {
    if (ctx.form.get("confirm") !== "yes") {
      return {
        titleVi: "Xác nhận quay lại bản trước",
        body: html`<h2>Quay lại bản trước?</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>Bot sẽ dừng, chạy lại bằng phiên bản cũ và khởi động lại.</strong>Mất vài phút, trong thời gian đó bot không trả lời.</div></div>
<form method="post" action="/bao-tri/quay-lai">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="confirm" value="yes">
<div class="row"><button type="submit" class="danger">Đồng ý, quay lại bản trước</button> <a class="button secondary" href="/bao-tri">Không, quay lại</a></div></form>`,
      };
    }
    ctx.flash(ctx.deps.bot.services.launcher.requestRollback() ? "Đã yêu cầu quay lại bản trước." : "Không gửi được yêu cầu: bot không chạy qua trình khởi chạy.", !ctx.deps.bot.services.launcher.connected);
    return { redirect: "/bao-tri" };
  },
};

const autoUpdateToggle: Page = {
  titleVi: "Bảo trì",
  post(ctx) {
    const want = ctx.form.get("auto");
    if (want !== "on" && want !== "off") {
      ctx.flash("Yêu cầu không hợp lệ.", true);
      return { redirect: "/bao-tri" };
    }
    const { settings } = ctx.deps.bot.services;
    const old = settings.effective<UpdateSettings>(UPDATES_SCOPE).auto;
    const next = want === "on";
    if (old !== next) {
      settings.setOverride(UPDATES_SCOPE, "auto", next, "admin-page", "Bảng điều khiển");
      auditSettingChange(ctx, UPDATES_SCOPE, "auto", old, next);
      ctx.log.info({ auto: next }, "automatic update switched from the admin page");
    }
    ctx.flash(next ? "Đã bật lại tự cập nhật." : "Đã tạm dừng tự cập nhật. Bấm “Bật lại tự cập nhật” khi muốn máy tự cập nhật lại.");
    return { redirect: "/bao-tri" };
  },
};

const backupNow: Page = {
  titleVi: "Bảo trì",
  async post(ctx) {
    try {
      const r = await ctx.deps.backupNow();
      ctx.flash(`Đã sao lưu (${size(r.bytes)}).`);
    } catch (err) {
      ctx.log.error({ err }, "manual backup failed");
      ctx.flash("Sao lưu không thành công. Bấm “Báo lỗi cho Tri”.", true);
    }
    return { redirect: "/bao-tri" };
  },
};

const restore: Page = {
  titleVi: "Bảo trì",
  async post(ctx) {
    const name = ctx.form.get("file") ?? "";
    // Only files that are really in data/backups: the form value is a name, never a path.
    const file = backupFiles(ctx.deps.dataDir).find((f) => f.name === name);
    if (!ctx.deps.restore || !file) {
      ctx.flash("Không chọn được bản sao lưu này.", true);
    } else if (foldVi(ctx.form.get("typed") ?? "") !== RESTORE_WORD) {
      ctx.flash("Chưa gõ đúng chữ xác nhận KHOI PHUC nên chưa khôi phục.", true);
    } else {
      try {
        await ctx.deps.restore(file.name, ctx.form.get("passphrase") || undefined);
        ctx.flash("Đã khôi phục. Nếu bot chưa tự chạy lại, khởi động lại bot.");
      } catch (err) {
        ctx.log.error({ err }, "restore failed");
        ctx.flash("Khôi phục không thành công (sai mật khẩu hoặc tệp hỏng). Dữ liệu hiện tại chưa bị đổi.", true);
      }
    }
    return { redirect: "/bao-tri" };
  },
};

const move: Page = {
  titleVi: "Bảo trì",
  async post(ctx) {
    const pass = ctx.form.get("passphrase") ?? "";
    if (!ctx.deps.move) ctx.flash("Chuyển máy chưa dùng được từ trang này.", true);
    else if (foldVi(ctx.form.get("typed") ?? "") !== MOVE_WORD) ctx.flash("Chưa gõ đúng chữ xác nhận CHUYEN MAY nên chưa chuyển.", true);
    else if (pass.length < 8) ctx.flash("Mật khẩu cần ít nhất 8 ký tự.", true);
    else if (pass !== (ctx.form.get("passphrase2") ?? "")) ctx.flash("Hai lần nhập mật khẩu không giống nhau.", true);
    else {
      try {
        await ctx.deps.move(pass);
        ctx.flash("Đã tạo tệp chuyển máy. Bot đã dừng trên máy này.");
      } catch (err) {
        ctx.log.error({ err }, "move failed");
        ctx.flash("Chuyển máy không thành công. Bấm “Báo lỗi cho Tri”.", true);
      }
    }
    return { redirect: "/bao-tri" };
  },
};

const supportBundle: Page = {
  titleVi: "Bảo trì",
  async post(ctx) {
    try {
      const lines = await ctx.deps.doctor().catch((err: unknown) => [{ status: "fail" as const, textVi: `Không chạy được kiểm tra máy: ${msgOf(err)}` }]);
      const zip = buildSupportZip({ dataDir: ctx.deps.dataDir, clock: ctx.clock, version: ctx.deps.version, doctor: lines });
      let sent: "sent" | "skipped" | "failed" = "skipped";
      if (ctx.deps.sendSupport) {
        try {
          sent = await ctx.deps.sendSupport({ subjectVi: `Báo lỗi từ Bảng điều khiển (${ctx.deps.version})`, textVi: "Gói báo lỗi đính kèm: nhật ký 3 ngày, tình trạng bot, kết quả kiểm tra máy.", file: zip.file });
        } catch (err) {
          ctx.log.warn({ err }, "support bundle e-mail failed");
          sent = "failed";
        }
      }
      ctx.flash(
        sent === "sent"
          ? "Đã gửi gói báo lỗi cho Tri qua e-mail. Có thể tải gói về bên dưới để gửi thêm qua Zalo."
          : `Đã tạo gói báo lỗi (${size(zip.bytes)}). ${sent === "failed" ? "Gửi e-mail không được, " : "Chưa cài e-mail, "}hãy bấm “Tải gói báo lỗi về” bên dưới rồi gửi tệp cho Tri qua Zalo.`,
        sent !== "sent",
      );
    } catch (err) {
      ctx.log.error({ err }, "support bundle failed");
      ctx.flash("Không tạo được gói báo lỗi. Chụp màn hình trang này gửi Tri.", true);
    }
    return { redirect: "/bao-tri" };
  },
};

const resumeJob: Page = {
  titleVi: "Bảo trì",
  post(ctx) {
    const key = ctx.form.get("key") ?? "";
    const { scheduler } = ctx.deps.bot.services;
    const job = scheduler.list().find((j) => j.key === key && j.pausedReason !== null);
    if (!job) {
      ctx.flash("Không tìm thấy công việc bị tạm dừng này.", true);
      return { redirect: "/bao-tri" };
    }
    scheduler.resume(key);
    const next = scheduler.list().find((j) => j.key === key)?.nextRunAt;
    ctx.log.info({ job: key }, "paused job resumed from the admin page");
    ctx.flash(`Đã bật lại công việc ${job.jobId}.${next ? ` Lần chạy tới: ${formatVn(next)}.` : ""}`);
    return { redirect: "/bao-tri" };
  },
};

const supportDownload: Page = {
  titleVi: "Bảo trì",
  get(ctx) {
    const f = newestFile(supportDir(ctx), SUPPORT_RE);
    if (!f) return { status: 404, body: html`<h2>Chưa có gói báo lỗi</h2><p>Bấm “Báo lỗi cho Tri” ở <a href="/bao-tri#bao-loi">mục Bảo trì</a> trước.</p>` };
    ctx.log.info({ bytes: f.bytes }, "support bundle downloaded from the admin page");
    return { file: { path: f.path, name: f.name, type: "application/zip" } };
  },
};

/** The bot's own work has stopped (after a move it must never run beside the new machine). */
const botStopped = (ctx: PageCtx): boolean => {
  const phase = ctx.deps.bot.status().phase;
  return phase === "stopped" || phase === "stopping";
};

const STILL_RUNNING = html`<div class="light bad"><span class="mark">✖</span><div><strong>Bot trên máy này vẫn đang chạy</strong>Đã đánh dấu chuyển máy nhưng bot chưa dừng được, nên chưa đưa tệp chuyển máy ra. Nhắn Tri ngay (chụp màn hình trang này); đừng khởi động lại máy và đừng cài bot ở máy mới cho tới khi Tri trả lời.</div></div>`;

const moveDownload: Page = {
  titleVi: "Chuyển máy",
  get(ctx) {
    if (!botStopped(ctx)) return { status: 409, body: STILL_RUNNING };
    const f = newestFile(backupsDir(ctx), MOVE_RE);
    if (!f) return { status: 404, body: html`<h2>Không có tệp chuyển máy</h2><p>Chưa có tệp chuyển máy nào trên máy này.</p>` };
    ctx.log.info({ bytes: f.bytes }, "machine-move file downloaded from the admin page");
    return { file: { path: f.path, name: f.name, type: "application/octet-stream" } };
  },
};

/** What every page shows once the data folder is marked moved: the move file to take away, and the stop button. */
export const movedPage: Page = {
  titleVi: "Chuyển máy",
  get(ctx) {
    if (!botStopped(ctx)) return { body: html`<h2>Chuyển máy</h2>${STILL_RUNNING}` };
    const f = newestFile(backupsDir(ctx), MOVE_RE);
    return {
      body: html`<h2>Đã tạo tệp chuyển máy</h2>
<div class="light ok"><span class="mark">✔</span><div><strong>Bot đã dừng trên máy này</strong>Bot không nhận và không gửi tin nữa, và sẽ không chạy lại trên máy này.</div></div>
${f ? html`<ol>
<li>Bấm “Tải tệp chuyển máy về”. Trình duyệt lưu tệp <strong>${f.name}</strong> (${sizeVi(f.bytes)}) vào thư mục Tải về (Downloads).</li>
<li>Chép tệp đó từ thư mục Tải về sang USB.</li>
<li>Khi đã chép xong, bấm “Tắt hẳn bot trên máy này”.</li>
</ol>
<p><a class="button" href="/bao-tri/tep-chuyen-may/tai-ve" download>Tải tệp chuyển máy về</a></p>` : html`<div class="light bad"><span class="mark">✖</span><div><strong>Không tìm thấy tệp chuyển máy</strong>Chụp màn hình trang này gửi Tri.</div></div>`}
<p>Tệp đã được mã hoá bằng mật khẩu chuyển máy; không có mật khẩu thì không mở được.</p>
${post(ctx, "/bao-tri/tat-han", "Tắt hẳn bot trên máy này", "", "secondary")}`,
    };
  },
};

const finishMove: Page = {
  titleVi: "Chuyển máy",
  async post(ctx) {
    if (!ctx.deps.finishMove) return { body: html`<h2>Đã chuyển máy</h2><p>Bot trên máy này đã dừng. Có thể đóng trang này.</p>` };
    try {
      await ctx.deps.finishMove();
    } catch (err) {
      ctx.log.error({ err }, "stopping the service after a move failed");
      return { body: html`<h2>Chưa tắt hẳn được</h2><p>Bot đã dừng nhưng chưa tắt hẳn được. Khởi động lại máy tính một lần; bot sẽ không chạy lại trên máy này.</p>` };
    }
    return { body: html`<h2>Đang tắt hẳn bot trên máy này</h2><p>Có thể đóng trang này. Bảng điều khiển trên máy này sẽ không mở được nữa; đó là bình thường.</p>` };
  },
};

/** The only pages that answer once the data folder is marked moved (everything else shows `movedPage`). */
export const movedRoutes: Record<string, Page> = { "/bao-tri/tep-chuyen-may/tai-ve": moveDownload, "/bao-tri/tat-han": finishMove };

export const maintenanceRoutes: Record<string, Page> = {
  "/bao-tri": main,
  "/bao-tri/cap-nhat": requestUpdate,
  "/bao-tri/quay-lai": requestRollback,
  "/bao-tri/sao-luu": backupNow,
  "/bao-tri/khoi-phuc": restore,
  "/bao-tri/chuyen-may": move,
  "/bao-tri/bao-loi": supportBundle,
  "/bao-tri/bao-loi/tai-ve": supportDownload,
  "/bao-tri/chay-lai": resumeJob,
  "/bao-tri/tu-cap-nhat": autoUpdateToggle,
};
