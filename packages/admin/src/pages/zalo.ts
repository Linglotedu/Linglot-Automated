import { CHANNEL_REASONS, SIGN_IN_PER_HOUR, SignInRefusedError } from "@linglot/core";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { join, perLang, type T } from "../i18n.js";
import { ago, formatVn, hiddenCsrf } from "../layout.js";
import { channelReason } from "../reasons.js";
import { COMMON, ZALO } from "../strings.js";
import { sendBox } from "./send-as-vinh.js";

/** "14:05" (a valid time reads the same in both languages). */
const hhmm = (d: Date): string => formatVn(d, "vi").slice(0, 5);

/**
 * The person's own way to a QR code, whatever the saved session does: offered whenever Zalo is not connected and no
 * QR code is showing. Counted by the QR sign-in limit (the channel waits when over it).
 */
export function scanQrForm(ctx: PageCtx, back?: "/thiet-lap"): Safe {
  const ch = ctx.deps.channel;
  if (!ch.startQrSignIn || !ch.qrSignInState) return html``;
  // Hidden while connected, while a code shows, and while a login runs (one Zalo login at a time).
  if (ch.qrSignInState() !== "allowed") return html``;
  return html`<form method="post" action="/zalo/quet-qr">${hiddenCsrf(ctx.csrf)}${back ? html`<input type="hidden" name="back" value="${back}">` : ""}
<div class="row"><button type="submit" class="secondary">${ctx.t(ZALO.scanQr)}</button></div>
<p class="muted">${ctx.t(ZALO.scanQrNote)}</p></form>`;
}

/** "allowed", or why "Đăng nhập lại" is not offered now. A channel that cannot sign in again offers nothing. */
function signInState(ctx: PageCtx): ReturnType<NonNullable<PageCtx["deps"]["channel"]["signInAgainState"]>> | "unsupported" {
  const ch = ctx.deps.channel;
  if (!ch.signInAgain || !ch.signInAgainState) return "unsupported";
  return ch.signInAgainState();
}

/** The "Đăng nhập lại" button with the rate limit shown beside it, only in an end state of the channel. */
function signInAgainForm(ctx: PageCtx): Safe {
  const state = signInState(ctx);
  if (state === "unsupported" || state === "connected") return html``;
  if (state !== "allowed") return html`<p class="muted">${ctx.t(ZALO.refusal[state])}</p>`;
  const st = ctx.signIn.state();
  // The saved session is always tried first and is not counted; only a new QR code is.
  const note = st.nextAt ? ZALO.signInWaitNote(hhmm(st.nextAt)) : ZALO.signInNote(SIGN_IN_PER_HOUR, st.left);
  return html`<form method="post" action="/zalo/dang-nhap-lai">${hiddenCsrf(ctx.csrf)}
<div class="row"><button type="submit">${ctx.t(ZALO.signInAgain)}</button></div>
<p class="muted">${ctx.t(note)}</p></form>`;
}

const zalo: Page = {
  title: ZALO.heading,
  get(ctx) {
    const { t, p } = ctx;
    const ch = ctx.deps.bot.status().channel;
    const why = t(channelReason(ch.reason, ch.retryAt));
    const heading = html`<h2>${t(ZALO.heading)}</h2>`;
    if (ch.connected) {
      return { body: html`${heading}
<div class="light ok"><span class="mark">✔</span><div><strong>${t(ZALO.connected)}</strong>${t(ZALO.connectedDetail(ch.account?.name))}</div></div>
${sendBox(ctx)}` };
    }
    const again = html`${signInAgainForm(ctx)}${scanQrForm(ctx)}`;
    if (ch.reason === CHANNEL_REASONS.signInWait) {
      // No QR is coming until then: only the wait, never an old code or "Đang chờ mã QR".
      return { refresh: true, body: html`${heading}
<div class="light warn"><span class="mark">⚠</span><div><strong>${t(ZALO.waitTitle)}</strong>${why} ${t(ZALO.waitDetail)}</div></div>` };
    }
    if (!ch.needsQr) {
      return { body: html`${heading}
<div class="light bad"><span class="mark">✖</span><div><strong>${t(ZALO.lostTitle)}</strong>${why}
<div class="fix">${t(join(COMMON.todo, ZALO.lostFix))}</div></div></div>
${again}` };
    }
    const qr = ctx.deps.qr.latest();
    const steps = html`<ol>
<li>${t(ZALO.step1)}</li>
<li>${t(ZALO.step2)}</li>
<li>${t(ZALO.step3)}</li>
</ol>`;
    if (!qr) {
      return { refresh: true, body: html`${heading}
<div class="light warn"><span class="mark">⚠</span><div><strong>${t(ZALO.needsTitle)}</strong>${why} ${t(ZALO.waitingQr)}</div></div>
${again}` };
    }
    const now = ctx.clock.now();
    const made: T = perLang((l) => ZALO.qrMade(formatVn(qr.at, l), ago(qr.at, now, l)));
    return {
      refresh: true,
      body: html`${heading}
<div class="light bad"><span class="mark">✖</span><div><strong>${t(ZALO.scanTitle)}</strong>${why}</div></div>
${steps}
<p><img class="qr" alt="${p(ZALO.qrAlt)}" src="data:image/png;base64,${qr.png.toString("base64")}"></p>
<p class="muted">${t(made)}</p>
${again}`,
    };
  },
};

const signInAgain: Page = {
  title: ZALO.heading,
  async post(ctx) {
    const { channel } = ctx.deps;
    const state = signInState(ctx);
    if (state === "unsupported" || !channel.signInAgain) {
      ctx.flash(ZALO.cannotSignIn, true);
      return { redirect: "/zalo" };
    }
    if (state !== "allowed") {
      ctx.flash(ZALO.refusal[state], state !== "connected");
      return { redirect: "/zalo" };
    }
    try {
      // The channel tries the saved session first; a QR it then needs goes through the shared limit (it waits if over).
      await channel.signInAgain();
      ctx.deps.qr.clear();
      ctx.log.info({}, "sign-in again started from the admin page");
      const now = channel.status();
      ctx.flash(now.connected
        ? ZALO.flashConnected
        : now.reason === CHANNEL_REASONS.connecting
          ? ZALO.flashConnecting
          : now.reason === CHANNEL_REASONS.offline
            ? ZALO.flashOffline
            : now.reason === CHANNEL_REASONS.signInWait
              ? ZALO.flashSignInWait
              : ZALO.flashStarted, now.reason === CHANNEL_REASONS.needsSignIn);
    } catch (err) {
      if (err instanceof SignInRefusedError) {
        ctx.flash(ZALO.refusal[err.why], err.why !== "connected");
      } else {
        ctx.log.error({ err }, "fresh Zalo sign-in failed to start");
        ctx.flash(ZALO.flashFailed, true);
      }
    }
    return { redirect: "/zalo" };
  },
};

const scanQr: Page = {
  title: ZALO.heading,
  async post(ctx) {
    const { channel } = ctx.deps;
    // The setup page offers the same button and wants the person back on it; nothing else may be a target.
    const back = ctx.form.get("back") === "/thiet-lap" ? "/thiet-lap" : "/zalo";
    if (!channel.startQrSignIn) {
      ctx.flash(ZALO.cannotQr, true);
      return { redirect: back };
    }
    try {
      await channel.startQrSignIn();
      ctx.deps.qr.clear();
      ctx.log.info({}, "fresh QR sign-in chosen on the admin page");
      ctx.flash(channel.status().reason === CHANNEL_REASONS.signInWait ? ZALO.qrWait : ZALO.qrMaking);
    } catch (err) {
      if (err instanceof SignInRefusedError) ctx.flash(ZALO.refusal[err.why], err.why !== "connected");
      else {
        ctx.log.error({ err }, "fresh QR sign-in failed to start");
        ctx.flash(ZALO.qrFailed, true);
      }
    }
    return { redirect: back };
  },
};

export const zaloRoutes: Record<string, Page> = { "/zalo": zalo, "/zalo/dang-nhap-lai": signInAgain, "/zalo/quet-qr": scanQr };
