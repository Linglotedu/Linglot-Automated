import { randomUUID } from "node:crypto";
import { AuditLog, FROM_DASHBOARD } from "@linglot/core";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import type { T } from "../i18n.js";
import { hiddenCsrf } from "../layout.js";

const t = (vi: string, en: string): T => ({ vi, en });

const S = {
  heading: t("Gửi một tin với tên Vinh", "Send one message as Vinh"),
  note: t(
    "Tin đi qua hàng gửi như mọi tin khác: tôn trọng “dừng gửi” và danh sách nhóm thử. Gửi được vào nhóm điều hành, nhóm chung của giáo viên, nhóm thử hoặc tin riêng cho người trong ban quản lý.",
    "The message goes through the normal outbox: it respects “stop sending” and the trial allow-list. It can go to the control group, the centre-wide teachers' group, the test group or a direct message to someone in the management.",
  ),
  to: t("Gửi tới", "Send to"),
  text: t("Nội dung (gửi đúng như đã gõ)", "Text (sent exactly as typed)"),
  review: t("Xem lại", "Review"),
  reviewHeading: t("Xem lại trước khi gửi", "Check before sending"),
  send: t("Gửi", "Send"),
  back: t("Sửa lại", "Edit"),
  control: t("Nhóm điều hành", "Control group"),
  test: t("Nhóm thử", "Test group"),
  staff: (name: string): T => t(`Nhóm chung của giáo viên: ${name}`, `The centre-wide teachers' group: ${name}`),
  dm: (name: string): T => t(`Tin riêng: ${name}`, `Direct message: ${name}`),
  mentions: (n: string): T => t(`Nhắc tên trong nhóm: ${n}`, `Mentions in the group: ${n}`),
  nobody: t("Chưa có nơi nào để gửi: chưa đặt nhóm điều hành hay nhóm thử, và chưa có ai trong ban quản lý.", "Nowhere to send yet: no control or test group is set and nobody is in the management."),
  badTarget: t("Nơi nhận không hợp lệ.", "That recipient is not valid."),
  empty: t("Chưa gõ nội dung.", "Nothing typed."),
  queued: t("Đã đưa tin vào hàng gửi; tin đi theo giờ và giới hạn như thường lệ.", "The message is in the outbox; it goes out under the usual timing and limits."),
  already: t("Tin này đã được gửi hoặc đang chờ gửi rồi (bấm đúp không gửi hai lần).", "This message was already sent or is waiting to go (a double click sends once)."),
  dropped: t("Tin không được đưa vào hàng gửi.", "The message was not queued."),
};

type Target = { value: string; label: T; threadId: string; threadKind: "group" | "user" };

/** Everywhere the box may send to; a posted value is looked up here, never trusted as an id. */
function targets(ctx: PageCtx): Target[] {
  const { machine, directory, db } = ctx.deps.bot.services;
  const out: Target[] = [];
  if (machine.controlGroupId) out.push({ value: "control", label: S.control, threadId: machine.controlGroupId, threadKind: "group" });
  for (const g of directory.activeGroups()) if (g.kind === "staff" && g.confirmed && g.zaloId !== machine.controlGroupId) out.push({ value: `staff:${g.zaloId}`, label: S.staff(g.name), threadId: g.zaloId, threadKind: "group" });
  if (machine.testGroupId) out.push({ value: "test", label: S.test, threadId: machine.testGroupId, threadKind: "group" });
  const ids = db.prepare("SELECT DISTINCT person_zalo_id AS id FROM dir_roles WHERE role IN ('admin', 'bql') ORDER BY person_zalo_id").all() as { id: string }[];
  for (const { id } of ids) {
    if (!directory.hasRole(id, "admin") && !directory.hasRole(id, "bql")) continue;
    out.push({ value: `user:${id}`, label: S.dm(nameOf(ctx, id)), threadId: id, threadKind: "user" });
  }
  return out;
}

/** The name this person last wrote under (the archive), else their id. */
function nameOf(ctx: PageCtx, id: string): string {
  const row = ctx.deps.bot.services.db.prepare("SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(id) as { n: string } | undefined;
  return row?.n ?? id;
}

/** The group members whose "@name" the text contains: they become real mentions. */
function mentionsIn(ctx: PageCtx, groupId: string, text: string): { id: string; name: string }[] {
  const lower = text.toLowerCase();
  const found: { id: string; name: string }[] = [];
  for (const m of ctx.deps.bot.services.directory.membersOf(groupId)) {
    const name = nameOf(ctx, m.personZaloId);
    if (name !== m.personZaloId && lower.includes(`@${name.toLowerCase()}`)) found.push({ id: m.personZaloId, name });
  }
  return found;
}

/** The box on the Zalo page. */
export function sendBox(ctx: PageCtx): Safe {
  const list = targets(ctx);
  if (list.length === 0) return html`<h3>${ctx.t(S.heading)}</h3><p class="muted">${ctx.t(S.nobody)}</p>`;
  return html`<h3>${ctx.t(S.heading)}</h3>
<form method="post" action="/zalo/gui-tin">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="nonce" value="${randomUUID()}">
<p><label>${ctx.t(S.to)} <select name="to">${list.map((x) => html`<option value="${x.value}">${ctx.t(x.label)}</option>`)}</select></label></p>
<p><label>${ctx.t(S.text)}<br><textarea name="text" rows="4" cols="60" required></textarea></label></p>
<div class="row"><button type="submit" name="step" value="review">${ctx.t(S.review)}</button></div>
<p class="muted">${ctx.t(S.note)}</p></form>`;
}

const page: Page = {
  title: S.heading,
  post(ctx) {
    const list = targets(ctx);
    const to = list.find((x) => x.value === ctx.form.get("to"));
    const text = ctx.form.get("text") ?? "";
    const nonce = (ctx.form.get("nonce") ?? "").replace(/[^A-Za-z0-9-]/gu, "").slice(0, 64);
    if (!to) {
      ctx.flash(S.badTarget, true);
      return { redirect: "/zalo" };
    }
    if (text.trim() === "" || nonce === "") {
      ctx.flash(S.empty, true);
      return { redirect: "/zalo" };
    }
    const mentions = to.threadKind === "group" ? mentionsIn(ctx, to.threadId, text) : [];
    if (ctx.form.get("step") !== "send") {
      return {
        title: S.reviewHeading,
        body: html`<h2>${ctx.t(S.reviewHeading)}</h2>
<p><strong>${ctx.t(S.to)}:</strong> ${ctx.t(to.label)}</p>
<pre>${text}</pre>
${mentions.length > 0 ? html`<p class="muted">${ctx.t(S.mentions(mentions.map((m) => m.name).join(", ")))}</p>` : ""}
<form method="post" action="/zalo/gui-tin">${hiddenCsrf(ctx.csrf)}<input type="hidden" name="nonce" value="${nonce}"><input type="hidden" name="to" value="${to.value}"><input type="hidden" name="text" value="${text}">
<div class="row"><button type="submit" name="step" value="send">${ctx.t(S.send)}</button> <a href="/zalo">${ctx.t(S.back)}</a></div></form>`,
      };
    }
    const { outbox, db } = ctx.deps.bot.services;
    const key = `admin-send:${nonce}`;
    const res = outbox.enqueue(
      { threadId: to.threadId, threadKind: to.threadKind, text, ...(mentions.length > 0 ? { mentionIds: mentions.map((m) => m.id) } : {}) },
      { priority: 1, idempotencyKey: key, feature: FROM_DASHBOARD, cleared: FROM_DASHBOARD, correlationId: randomUUID(), reader: { audience: "staff" } },
    );
    if (res.dropped) {
      ctx.flash(S.dropped, true);
    } else if (res.duplicate) {
      ctx.flash(S.already);
    } else {
      new AuditLog(db).write({
        id: randomUUID(), at: ctx.clock.now(), correlationId: randomUUID(), actor: "admin-page", action: "admin.sendMessage",
        args: { threadId: to.threadId, threadKind: to.threadKind, text, mentions: mentions.map((m) => m.id) }, status: "done", reason: "sent from the admin page",
      });
      ctx.log.info({ threadKind: to.threadKind }, "a message was queued from the admin page");
      ctx.flash(S.queued);
    }
    return { redirect: "/zalo" };
  },
};

export const sendAsVinhRoutes: Record<string, Page> = { "/zalo/gui-tin": page };
