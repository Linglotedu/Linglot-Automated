import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelSendError, MAX_MEDIA_BYTES, MediaError, NOT_PINNED, noteOf, SignInLimit, signInLimitFile, SignInRefusedError, type ChannelStatus, type IncomingEvent } from "@linglot/core";
import { FakeClock } from "@linglot/testkit";
import { LoginQRCallbackEventType, ZaloApiError } from "zca-js";
import { fixture } from "./fixtures.js";
import { STUB_OWN_ID, StubZca } from "./stub-zca.js";
import { LOGIN_STUCK_MS, LoginGate } from "./login-gate.js";
import { classifyLoginError, classifySendError, isLoginHttpStatusError, LoginTimeoutError, OFFLINE_RETRY_MS, QR_SILENCE_MS, SESSION_LOGIN_TIMEOUT_MS, SLOW_RETRY_MS, ZaloChannel, type ZaloChannelOptions } from "./zalo-channel.js";

let dir: string;
let sessionFile: string;
let clock: FakeClock;
let stub: StubZca;
let qrs: Buffer[];
let statuses: ChannelStatus[];
let events: IncomingEvent[];
let logged: { level: string; obj: Record<string, unknown>; msg: string }[];
/** What the injected reachability probe answers (false: no network). */
let zaloReachable: boolean;
const channels: ZaloChannel[] = [];

const log = (level: string) => (obj: Record<string, unknown>, msg: string): void => {
  logged.push({ level, obj, msg });
};

function make(extra: Partial<ZaloChannelOptions> = {}): ZaloChannel {
  const c = new ZaloChannel({
    sessionFile,
    selfNames: ["Linglot Bot"],
    onQr: (png) => qrs.push(png),
    clock,
    log: { info: log("info"), warn: log("warn"), error: log("error") },
    zcaFactory: stub.factory,
    host: "linux-docker",
    onStatus: (s) => statuses.push(s),
    echoWaitMs: 1000,
    // Never the real probe (it would contact Zalo): tests say whether Zalo answers.
    isZaloReachable: () => Promise.resolve(zaloReachable),
    ...extra,
  });
  channels.push(c);
  return c;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu zalo "));
  sessionFile = join(dir, "zalo-session.json");
  clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
  stub = new StubZca();
  qrs = [];
  statuses = [];
  events = [];
  logged = [];
  zaloReachable = false;
});
afterEach(() => {
  for (const c of channels.splice(0)) c.stop();
  rmSync(dir, { recursive: true, force: true });
});

const ref = (msgId: string, cliMsgId = "c1") => ({ msgId, cliMsgId, threadId: "5500100", threadKind: "group" as const });

describe("sign-in", () => {
  it("uses the saved session without any QR, reports connected, and keeps the session file", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    const c = make();
    await c.start((e) => events.push(e));
    await flush();
    expect(stub.calls.login).toBe(1);
    expect(stub.calls.loginQR).toBe(0);
    expect(qrs).toHaveLength(0);
    expect(c.status()).toMatchObject({ connected: true, account: { id: STUB_OWN_ID, name: "Linglot Bot" } });
    expect(c.status().since).toEqual(clock.now());
    expect(stub.calls.listenerStart).toBe(1);
    expect(JSON.parse(readFileSync(sessionFile, "utf8"))).toEqual({ imei: "stub-imei", userAgent: "stub-ua", cookie: [{ key: "zpsid", value: "stub-cookie" }] });
  });

  it("falls back to the QR flow when the saved session is rejected, passing PNG bytes to onQr", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    stub.loginError = new ZaloApiError("Đăng nhập thất bại");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.QRCodeGenerated, data: { code: "c", image: `data:image/png;base64,${png.toString("base64")}`, options: {}, token: "t" }, actions: { saveToFile: () => Promise.reject(new Error("must never be used")), retry: () => {}, abort: () => {} } });
      await cb({ type: LoginQRCallbackEventType.GotLoginInfo, data: { cookie: [{ key: "k" }], imei: "qr-imei", userAgent: "qr-ua" }, actions: null });
    };
    const c = make();
    await c.start((e) => events.push(e));
    expect(c.status()).toMatchObject({ connected: false, needsQr: true });
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(qrs).toHaveLength(1);
    expect(qrs[0]?.equals(png)).toBe(true);
    expect(c.status().needsQr).toBeUndefined();
    expect(logged.some((l) => JSON.stringify(l).includes("stub-cookie"))).toBe(false);
  });

  it("retries an expired QR and aborts a declined one, ending with a reason", async () => {
    const calls: string[] = [];
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => calls.push("retry"), abort: () => calls.push("abort") } });
      await cb({ type: LoginQRCallbackEventType.QRCodeDeclined, data: { code: "c" }, actions: { retry: () => {}, abort: () => calls.push("abort") } });
      throw new Error("declined");
    };
    const c = make();
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().reason).toBe("QR sign-in failed"));
    expect(calls).toEqual(["retry", "abort"]);
    expect(c.status()).toMatchObject({ connected: false, needsQr: true });
  });

  it("stops regenerating the QR after 10 expiries and says so", async () => {
    let retries = 0;
    stub.qrScript = async (cb) => {
      for (let i = 0; i < 10; i++) {
        await cb({ type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => retries++, abort: () => {} } });
      }
      throw new Error("aborted");
    };
    const c = make();
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().reason).toBe("QR code expired too many times"));
    expect(retries).toBe(9);
  });

  it("a throwing onQr does not break the sign-in", async () => {
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.QRCodeGenerated, data: { code: "c", image: "AAAA", options: {}, token: "t" }, actions: {} });
    };
    const c = make({
      onQr: () => {
        throw new Error("admin page down");
      },
    });
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
  });

  it("refreshes the session file every 30 minutes and stops after stop()", async () => {
    const c = make();
    await c.start(() => {});
    await flush();
    writeFileSync(sessionFile, "stale");
    await clock.advance(29 * 60_000);
    expect(readFileSync(sessionFile, "utf8")).toBe("stale");
    await clock.advance(61_000);
    expect((JSON.parse(readFileSync(sessionFile, "utf8")) as { imei: string }).imei).toBe("stub-imei");
    c.stop();
    writeFileSync(sessionFile, "stale");
    await clock.advance(60 * 60_000);
    expect(readFileSync(sessionFile, "utf8")).toBe("stale");
  });

  it("never logs cookies or session data", async () => {
    const c = make();
    await c.start(() => {});
    await flush();
    expect(JSON.stringify(logged)).not.toMatch(/stub-cookie|stub-imei|stub-ua/u);
  });
});

describe("sign in again (admin page button)", () => {
  const png = (n: number): string => `data:image/png;base64,${Buffer.from([0x89, n]).toString("base64")}`;
  const generated = (n: number) => ({ type: LoginQRCallbackEventType.QRCodeGenerated, data: { code: "c", image: png(n), options: {}, token: "t" }, actions: { retry: () => {}, abort: () => {} } });

  it("after a takeover stop, tries the saved session first, and only when Zalo refuses it starts one fresh QR sign-in", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    const limit = new SignInLimit({ file: signInLimitFile(dir), clock });
    const c = make({ signInLimit: limit });
    await c.start((e) => events.push(e));
    await flush();
    stub.drop(3000);
    await clock.advance(1000);
    stub.drop(3003);
    expect(c.status().reason).toBe("another session");
    stub.socketOpen = false;
    await c.signInAgain(); // the person signed out elsewhere: the saved session works, no QR, nothing counted
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.login).toBe(2);
    expect(stub.calls.loginQR).toBe(0);
    expect(limit.state().left).toBe(5);
    stub.drop(3000);
    await clock.advance(1000);
    stub.drop(3003);
    stub.socketOpen = false;
    stub.loginError = new ZaloApiError("Đăng nhập thất bại");
    stub.qrScript = async (cb) => {
      await cb(generated(1));
    };
    await c.signInAgain();
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.login).toBe(3);
    expect(stub.calls.loginQR).toBe(1);
    expect(qrs).toHaveLength(1);
    expect(limit.state().left).toBe(4); // only the QR counts
    stub.emit("message", fixture("user-text"));
    expect(events).toHaveLength(1);
  });

  it("after 10 expired codes, gives a new QR flow with a fresh expiry count", async () => {
    let expiries = 10;
    stub.qrScript = async (cb) => {
      for (let i = 0; i < expiries; i++) await cb({ type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => {}, abort: () => {} } });
      if (expiries >= 10) throw new Error("aborted");
    };
    const c = make();
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().reason).toBe("QR code expired too many times"));
    expiries = 3;
    await c.signInAgain();
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(2);
  });

  it("is refused while connected and before start()", async () => {
    const c = make();
    await expect(c.signInAgain()).rejects.toBeInstanceOf(SignInRefusedError);
    await c.start(() => {});
    await flush();
    expect(c.status().connected).toBe(true);
    await expect(c.signInAgain()).rejects.toMatchObject({ why: "connected" });
    expect(stub.calls.loginQR).toBe(1);
  });

  it("is refused while the channel reconnects by itself and while a QR code is live", async () => {
    const c = make();
    await c.start(() => {});
    await flush();
    stub.drop(1006);
    expect(c.status().reason).toBe("reconnecting");
    expect(c.signInAgainState()).toBe("reconnecting");
    await expect(c.signInAgain()).rejects.toMatchObject({ why: "reconnecting" });
    c.stop();
    rmSync(sessionFile, { force: true });
    stub.socketOpen = false;
    let release: () => void = () => {};
    stub.qrScript = async (cb) => {
      await cb(generated(1));
      await new Promise<void>((r) => (release = r));
    };
    const d = make();
    await d.start(() => {});
    await flush();
    expect(d.signInAgainState()).toBe("qr-live");
    await expect(d.signInAgain()).rejects.toMatchObject({ why: "qr-live" });
    expect(stub.calls.loginQR).toBe(2);
    release();
  });

  it("stop() then start() during a live QR starts no second login until the first one has settled", async () => {
    let release: () => void = () => {};
    const aborted: number[] = [];
    let run = 0;
    stub.qrScript = async (cb) => {
      const n = ++run;
      if (n === 1) {
        await cb({ ...generated(9), actions: { retry: () => {}, abort: () => aborted.push(n) } });
        await new Promise<void>((r) => (release = r));
        await cb({ ...generated(8), actions: { retry: () => {}, abort: () => aborted.push(n) } });
        throw new Error("aborted");
      }
      await cb(generated(2));
    };
    const c = make();
    await c.start(() => {});
    await flush();
    expect(qrs.map((q) => q[1])).toEqual([9]);
    c.stop();
    const again = c.start(() => {}); // e.g. the bot restarting its channel
    await flush();
    expect(stub.calls.loginQR).toBe(1); // waits for the first login
    expect(c.status().reason).toBe("connecting");
    release();
    await again;
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(2);
    expect(new Set(aborted)).toEqual(new Set([1])); // the old flow was aborted (at the stop and at its late code), never shown
    expect(qrs.map((q) => q[1])).toEqual([9, 2]);
  });

  it("counts every fresh QR sign-in, also the automatic one at start, and waits (saying until when) over the limit", async () => {
    const limit = new SignInLimit({ file: signInLimitFile(dir), clock });
    stub.qrScript = async (cb) => {
      for (let i = 0; i < 10; i++) await cb({ type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => {}, abort: () => {} } });
      throw new Error("aborted");
    };
    const c = make({ signInLimit: limit });
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().reason).toBe("QR code expired too many times"));
    expect(limit.state().left).toBe(4);
    // A restarted bot (new channel, same file) may not start another QR at once.
    c.stop();
    const d = make({ signInLimit: new SignInLimit({ file: signInLimitFile(dir), clock }) });
    await d.start(() => {});
    expect(stub.calls.loginQR).toBe(1);
    expect(d.status()).toMatchObject({ connected: false, needsQr: true, reason: "waiting before the next sign-in", retryAt: new Date(clock.now().getTime() + 2 * 60_000) });
    stub.qrScript = async () => {};
    await clock.advance(2 * 60_000);
    await vi.waitFor(() => expect(d.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(2);
    expect(limit.state().left).toBe(3);
  });
});

describe("end states that offer “Đăng nhập lại”", () => {
  it("after 6 failed reconnects offers the button and retries with the saved session every 20 minutes: a network back after an hour reconnects on its own, never with a QR", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    const limit = new SignInLimit({ file: signInLimitFile(dir), clock });
    stub.connectOnStart = false;
    const c = make({ signInLimit: limit });
    await c.start(() => {});
    await flush();
    for (const wait of [5_000, 30_000, 120_000, 300_000, 300_000, 300_000]) {
      stub.drop(1006);
      expect(c.signInAgainState()).toBe("reconnecting");
      await clock.advance(wait);
    }
    stub.drop(1006);
    expect(c.status()).toMatchObject({ connected: false, reason: "gave up reconnecting" });
    expect(c.signInAgainState()).toBe("allowed");
    // the network is still down: each slow try fails and the channel waits again
    stub.loginError = new Error("network down");
    const logins = stub.calls.login;
    await clock.advance(SLOW_RETRY_MS);
    await flush();
    await clock.advance(SLOW_RETRY_MS);
    await flush();
    expect(stub.calls.login).toBe(logins + 2);
    expect(c.status().reason).toBe("gave up reconnecting");
    // an hour after giving up the network is back: the next slow try reconnects by itself
    stub.loginError = undefined;
    stub.connectOnStart = true;
    stub.socketOpen = false;
    await clock.advance(SLOW_RETRY_MS);
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(0);
    expect(limit.state().left).toBe(5);
    expect(logged.some((l) => l.msg === "Retrying Zalo with the saved session")).toBe(true);
  });

  it("a slow try whose connection drops again gives up at once and keeps the 20-minute rhythm", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    stub.connectOnStart = false;
    const c = make();
    await c.start(() => {});
    await flush();
    for (const wait of [5_000, 30_000, 120_000, 300_000, 300_000, 300_000]) {
      stub.drop(1006);
      await clock.advance(wait);
    }
    stub.drop(1006);
    stub.socketOpen = false;
    await clock.advance(SLOW_RETRY_MS);
    await flush();
    expect(c.status().reason).toBe("connecting");
    stub.drop(1006); // still no network
    expect(c.status().reason).toBe("gave up reconnecting");
    const starts = stub.calls.listenerStart;
    await clock.advance(SLOW_RETRY_MS - 1);
    expect(stub.calls.listenerStart).toBe(starts);
  });

  it("aborts a QR flow that reports nothing for 3 minutes and counts it as failed", async () => {
    const aborted: string[] = [];
    let release: () => void = () => {};
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.QRCodeGenerated, data: { code: "c", image: "AAAA", options: {}, token: "t" }, actions: { retry: () => {}, abort: () => aborted.push("abort") } });
      await new Promise<void>((r) => (release = r));
    };
    const c = make();
    await c.start(() => {});
    await flush();
    expect(c.signInAgainState()).toBe("qr-live");
    await clock.advance(QR_SILENCE_MS - 1);
    expect(aborted).toEqual([]);
    await clock.advance(1);
    expect(aborted).toEqual(["abort"]);
    expect(c.status()).toMatchObject({ connected: false, needsQr: true, reason: "QR sign-in failed" });
    // zca-js may ignore the abort: the gate stays busy until its login settles (no second login beside it)
    expect(c.signInAgainState()).toBe("signing-in");
    release(); // the stuck flow resolves late: dropped, it never attaches
    await flush();
    await flush();
    expect(c.status().connected).toBe(false);
  });

  it("does not abort a flow that keeps reporting (codes renewed every minute)", async () => {
    let tick: () => Promise<void> = () => Promise.resolve();
    const aborted: string[] = [];
    stub.qrScript = async (cb) => {
      const ev = { type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => {}, abort: () => aborted.push("abort") } };
      tick = async () => void (await cb(ev));
      await new Promise<void>(() => {});
    };
    const c = make();
    await c.start(() => {});
    await flush();
    for (let i = 0; i < 5; i++) {
      await clock.advance(60_000);
      await tick();
    }
    expect(aborted).toEqual([]);
    expect(c.signInAgainState()).toBe("qr-live");
  });
});

describe("classifySendError", () => {
  it("marks Zalo's own numbered answer as a refusal, safe to retry; a network fault may have sent and is no refusal", () => {
    const refused = classifySendError(new ZaloApiError("Tài khoản bị hạn chế", 221));
    expect(refused).toMatchObject({ maybeSent: false, refused: true });
    expect(classifySendError(new ZaloApiError("Missing threadId"))).toMatchObject({ maybeSent: false, refused: false });
    expect(classifySendError(new TypeError("fetch failed"))).toMatchObject({ maybeSent: true, refused: false });
    // Never connected (DNS, refused, connect timeout): nothing left, so it may be retried.
    for (const code of ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]) {
      expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: { code } }))).toMatchObject({ maybeSent: false, refused: false });
    }
    expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { cause: { code: "ENOTFOUND" } }) }))).toMatchObject({ maybeSent: false });
    // A route error is "never sent" only on the connect itself; on an open socket the request may already be with Zalo.
    for (const code of ["ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EHOSTDOWN"]) {
      expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: { code, syscall: "connect" } }))).toMatchObject({ maybeSent: false });
      expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: { code, syscall: "read" } }))).toMatchObject({ maybeSent: true });
      expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: { code } }))).toMatchObject({ maybeSent: true });
    }
    // Lost after connecting: it may have reached Zalo, so never sent twice.
    for (const code of ["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT"]) {
      expect(classifySendError(Object.assign(new TypeError("fetch failed"), { cause: { code } }))).toMatchObject({ maybeSent: true });
    }
  });
});

describe("no network is not a refused session", () => {
  const offline = (): Error => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  const saveSession = (): void => writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));

  it("classifies login errors: Zalo's refusals start a QR; network, timeouts and anything unknown wait for the network", () => {
    expect(classifyLoginError(new ZaloApiError("Đăng nhập thất bại"))).toBe("refused");
    expect(classifyLoginError(new ZaloApiError("Khởi tạo ngữ cảnh thất bại."))).toBe("refused");
    expect(classifyLoginError(new ZaloApiError("Missing required params"))).toBe("refused");
    expect(classifyLoginError(new ZaloApiError("Failed to fetch login info: Bad Gateway"))).toBe("offline");
    expect(isLoginHttpStatusError(new ZaloApiError("Failed to fetch login info: Bad Gateway"))).toBe(true);
    expect(isLoginHttpStatusError(new ZaloApiError("Failed to fetch server info: "))).toBe(true);
    // An OK answer without data carries Zalo's own message: that may be a refusal, so the probe still decides.
    expect(isLoginHttpStatusError(new ZaloApiError("Failed to fetch server info: Phiên đăng nhập không hợp lệ"))).toBe(false);
    expect(isLoginHttpStatusError(offline())).toBe(false);
    expect(classifyLoginError(offline())).toBe("offline");
    expect(classifyLoginError(new LoginTimeoutError())).toBe("offline");
    expect(classifyLoginError("weird")).toBe("offline");
  });

  it("a press while offline starts no QR and counts nothing; when the network returns the bot reconnects by itself", async () => {
    saveSession();
    const limit = new SignInLimit({ file: signInLimitFile(dir), clock });
    const c = make({ signInLimit: limit });
    await c.start(() => {});
    await flush();
    stub.drop(3000);
    await clock.advance(1000);
    stub.drop(3003);
    stub.socketOpen = false;
    stub.loginError = offline();
    await c.signInAgain();
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.loginQR).toBe(0);
    expect(limit.state().left).toBe(5);
    stub.loginError = undefined;
    await clock.advance(SLOW_RETRY_MS);
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(0);
    expect(limit.state().left).toBe(5);
  });

  it("a boot during an outage starts no QR and connects once the network is back", async () => {
    saveSession();
    stub.loginError = offline();
    const c = make({ signInLimit: new SignInLimit({ file: signInLimitFile(dir), clock }) });
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.loginQR).toBe(0);
    stub.loginError = undefined;
    await clock.advance(SLOW_RETRY_MS);
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(0);
  });

  it("a login with no answer for 60 s counts as offline", async () => {
    saveSession();
    stub.loginHold = new Promise<void>(() => {});
    const c = make();
    const started = c.start(() => {});
    await flush();
    expect(c.status().reason).toBe("connecting");
    await clock.advance(SESSION_LOGIN_TIMEOUT_MS);
    await started;
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.loginQR).toBe(0);
  });

  it("a session that failed only for want of a network is tried again after a failed QR flow; a refused one is not", async () => {
    saveSession();
    stub.loginError = offline();
    stub.qrScript = () => Promise.reject(new Error("declined"));
    const c = make();
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    await c.startQrSignIn(); // the person chose a QR, it failed
    await vi.waitFor(() => expect(c.status().reason).toBe("QR sign-in failed"));
    stub.loginError = undefined;
    await clock.advance(SLOW_RETRY_MS);
    await vi.waitFor(() => expect(c.status().connected).toBe(true));

    rmSync(sessionFile, { force: true });
    saveSession();
    stub.socketOpen = false;
    stub.loginError = new ZaloApiError("Đăng nhập thất bại");
    const d = make();
    await d.start(() => {}); // refused: a QR starts and fails
    await vi.waitFor(() => expect(d.status().reason).toBe("QR sign-in failed"));
    const logins = stub.calls.login;
    await clock.advance(3 * SLOW_RETRY_MS);
    expect(stub.calls.login).toBe(logins); // a dead session is not tried again in the background
  });

  it("a login error while Zalo answers means a dead session: a QR starts", async () => {
    saveSession();
    zaloReachable = true;
    stub.loginError = offline(); // e.g. a reset connection, but chat.zalo.me answers
    stub.qrScript = async () => {};
    const c = make();
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(1);
  });

  it("a 5xx from Zalo's login servers is offline even when the probe host answers: the session is kept and retried, no QR", async () => {
    saveSession();
    zaloReachable = true;
    stub.loginError = new ZaloApiError("Failed to fetch login info: Bad Gateway");
    const c = make();
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.loginQR).toBe(0);
    stub.loginError = new ZaloApiError("Failed to fetch server info: Service Unavailable");
    const logins = stub.calls.login;
    await clock.advance(OFFLINE_RETRY_MS[0]!); // sooner than every 20 minutes at first
    await flush();
    expect(stub.calls.login).toBe(logins + 1);
    expect(c.status().reason).toBe("waiting for the network");
    stub.loginError = undefined; // the outage is over: the next slow retry signs in with the same session
    await clock.advance(SLOW_RETRY_MS);
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.loginQR).toBe(0);
  });

  it("“Quét mã QR mới” starts a QR at once while offline, and is refused while connected or a code is live", async () => {
    saveSession();
    stub.loginError = offline();
    let release: () => void = () => {};
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.QRCodeGenerated, data: { code: "c", image: "AAAA", options: {}, token: "t" }, actions: { retry: () => {}, abort: () => {} } });
      await new Promise<void>((r) => (release = r));
    };
    const limit = new SignInLimit({ file: signInLimitFile(dir), clock });
    const c = make({ signInLimit: limit });
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    await c.startQrSignIn();
    await flush();
    expect(stub.calls.loginQR).toBe(1);
    expect(limit.state().left).toBe(4);
    await expect(c.startQrSignIn()).rejects.toMatchObject({ why: "qr-live" });
    release();
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    await expect(c.startQrSignIn()).rejects.toMatchObject({ why: "connected" });
  });

  it("never starts a second login while one that timed out is still running", async () => {
    saveSession();
    let open: () => void = () => {};
    stub.loginHold = new Promise<void>((r) => (open = r));
    const c = make();
    const started = c.start(() => {});
    await clock.advance(SESSION_LOGIN_TIMEOUT_MS);
    await started;
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.login).toBe(1);
    await clock.advance(SLOW_RETRY_MS); // the first login still hangs: no second one
    await flush();
    expect(stub.calls.login).toBe(1);
    open(); // the timed-out login signs in after all: it is used (no QR, no second login)
    await vi.waitFor(() => expect(c.status().connected).toBe(true));
    expect(stub.calls.login).toBe(1);
    expect(stub.calls.loginQR).toBe(0);
  });

  it("refuses “Quét mã QR mới” while a background login runs: never two Zalo logins at once", async () => {
    saveSession();
    stub.loginError = offline();
    const c = make();
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    let open: () => void = () => {};
    stub.loginHold = new Promise<void>((r) => (open = r));
    await clock.advance(OFFLINE_RETRY_MS[0]!); // the slow retry's login is now running
    await flush();
    expect(c.status().reason).toBe("connecting");
    expect(c.qrSignInState()).toBe("signing-in");
    await expect(c.startQrSignIn()).rejects.toMatchObject({ why: "signing-in" });
    expect(stub.calls.loginQR).toBe(0);
    open();
    await flush();
  });

  it("a boot login that times out is offline even when Zalo answers the probe: the session is kept, no QR", async () => {
    saveSession();
    zaloReachable = true;
    let open: () => void = () => {};
    stub.loginHold = new Promise<void>((r) => (open = r));
    const c = make();
    const started = c.start(() => {});
    await clock.advance(SESSION_LOGIN_TIMEOUT_MS);
    await started;
    expect(c.status().reason).toBe("waiting for the network");
    expect(stub.calls.loginQR).toBe(0);
    expect(existsSync(sessionFile)).toBe(true);
    // the timed-out login settles later: nothing else starts (no second login, no QR); "Quét mã QR mới" waited meanwhile
    expect(c.qrSignInState()).toBe("signing-in");
    stub.loginError = offline();
    open();
    await flush();
    await flush();
    expect(stub.calls.login).toBe(1);
    expect(stub.calls.loginQR).toBe(0);
    expect(c.qrSignInState()).toBe("allowed");
  });

  it("drops a sign-in whose account lookup outlives a stop", async () => {
    saveSession();
    let open: () => void = () => {};
    const slowInfo = new Promise<void>((r) => (open = r));
    stub.api.fetchAccountInfo = async () => {
      await slowInfo;
      return { profile: { displayName: "Linglot Bot" } };
    };
    const c = make();
    const started = c.start(() => {});
    await flush();
    c.stop();
    open();
    await started;
    await flush();
    expect(stub.calls.listenerStart).toBe(0);
  });

  it("a slow try still running when the channel stops changes nothing afterwards", async () => {
    saveSession();
    stub.loginError = offline();
    const c = make();
    await c.start(() => {});
    let open: () => void = () => {};
    stub.loginHold = new Promise<void>((r) => (open = r));
    stub.loginError = undefined;
    await clock.advance(OFFLINE_RETRY_MS[0]!);
    await flush();
    expect(c.status().reason).toBe("connecting");
    c.stop();
    const listeners = stub.calls.listenerStart;
    open();
    await flush();
    await flush();
    expect(stub.calls.listenerStart).toBe(listeners); // no attach after stop
    expect((clock as unknown as { timers: unknown[] }).timers).toHaveLength(0); // and no new retry armed
  });

  it("allows one saved-session try from the button per 2 minutes, across a restart", async () => {
    saveSession();
    stub.loginError = offline();
    const tries = () => new SignInLimit({ file: join(dir, "session-tries.json"), clock });
    const c = make({ sessionTryLimit: tries() });
    await c.start(() => {});
    expect(c.signInAgainState()).toBe("allowed");
    await c.signInAgain();
    expect(c.signInAgainState()).toBe("too-soon");
    await expect(c.signInAgain()).rejects.toMatchObject({ why: "too-soon" });
    c.stop();
    const d = make({ sessionTryLimit: tries() });
    await d.start(() => {});
    expect(d.signInAgainState()).toBe("too-soon");
    await clock.advance(2 * 60_000);
    expect(d.signInAgainState()).toBe("allowed");
  });
});

describe("one login gate for every Zalo login", () => {
  const offline = (): Error => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });

  it("a QR flow hung before its first callback: after the watchdog both buttons and the slow retry are refused, no second login", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    stub.loginError = offline();
    stub.qrScript = () => new Promise<void>(() => {}); // zca-js stuck in its own HTTP calls, ignoring any abort
    const c = make();
    await c.start(() => {});
    expect(c.status().reason).toBe("waiting for the network");
    await c.startQrSignIn();
    await flush();
    expect(stub.calls.loginQR).toBe(1);
    await clock.advance(QR_SILENCE_MS);
    expect(c.status().reason).toBe("QR sign-in failed");
    expect(c.signInAgainState()).toBe("signing-in");
    expect(c.qrSignInState()).toBe("signing-in");
    await expect(c.signInAgain()).rejects.toMatchObject({ why: "signing-in" });
    await expect(c.startQrSignIn()).rejects.toMatchObject({ why: "signing-in" });
    const logins = stub.calls.login;
    await clock.advance(SLOW_RETRY_MS); // the slow retry finds the gate busy and waits
    await flush();
    expect(stub.calls.login).toBe(logins);
    expect(stub.calls.loginQR).toBe(1);
  });

  it("a login that makes no progress for 10 minutes says that only a fresh process helps (once)", async () => {
    stub.qrScript = () => new Promise<void>(() => {});
    const c = make();
    await c.start(() => {});
    await clock.advance(LOGIN_STUCK_MS - 1);
    expect(statuses.some((x) => x.reason === "sign-in stuck")).toBe(false);
    await clock.advance(1);
    expect(statuses.filter((x) => x.reason === "sign-in stuck")).toHaveLength(1);
    await clock.advance(LOGIN_STUCK_MS);
    expect(statuses.filter((x) => x.reason === "sign-in stuck")).toHaveLength(1);
    expect(existsSync(sessionFile)).toBe(false); // nothing written that would skip the next start's session
  });

  it("a QR flow that keeps reporting is not stuck", async () => {
    let tick: () => Promise<void> = () => Promise.resolve();
    stub.qrScript = async (cb) => {
      const ev = { type: LoginQRCallbackEventType.QRCodeExpired, data: null, actions: { retry: () => {}, abort: () => {} } };
      tick = async () => void (await cb(ev));
      await new Promise<void>(() => {});
    };
    const c = make();
    await c.start(() => {});
    for (let i = 0; i < 12; i++) {
      await clock.advance(60_000);
      await tick();
    }
    expect(statuses.some((x) => x.reason === "sign-in stuck")).toBe(false);
  });
});

describe("LoginGate", () => {
  it("holds one login until zca-js settles it, says busy meanwhile, and wakes waiters", async () => {
    const stuck: number[] = [];
    const gate = new LoginGate(clock, () => stuck.push(1), 1000);
    let finish: () => void = () => {};
    const first = gate.run(() => new Promise<void>((r) => (finish = r)));
    expect(first).not.toBe("busy");
    expect(gate.run(() => Promise.resolve())).toBe("busy");
    let woke = false;
    void gate.whenFree().then(() => (woke = true));
    finish();
    await flush();
    expect(gate.busy).toBe(false);
    expect(woke).toBe(true);
    expect(gate.run(() => Promise.resolve())).not.toBe("busy");
    await clock.advance(5000);
    expect(stuck).toEqual([]);
  });
});

describe("dev host guard (one bot per account)", () => {
  it("refuses the production account on a dev host: no listener, status reason, throws", async () => {
    writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
    const c = make({ host: "dev", productionAccountId: STUB_OWN_ID });
    await expect(c.start(() => {})).rejects.toThrow("dev clone must not sign in to production");
    expect(stub.calls.listenerStart).toBe(0);
    expect(c.status()).toMatchObject({ connected: false, reason: "dev clone must not sign in to production" });
    expect((JSON.parse(readFileSync(sessionFile, "utf8")) as { imei: string }).imei).toBe("i");
  });

  it("also refuses when the account is only known after a QR sign-in", async () => {
    stub.qrScript = async (cb) => {
      await cb({ type: LoginQRCallbackEventType.GotLoginInfo, data: { cookie: [{ key: "k" }], imei: "prod-imei", userAgent: "ua" }, actions: null });
    };
    const c = make({ host: "dev", productionAccountId: STUB_OWN_ID });
    await c.start(() => {});
    await vi.waitFor(() => expect(c.status().reason).toBe("dev clone must not sign in to production"));
    expect(stub.calls.listenerStart).toBe(0);
    expect(existsSync(sessionFile)).toBe(false);
  });

  it.each([
    ["a different account on dev", { host: "dev" as const, productionAccountId: "1234" }],
    ["the production account with the override", { host: "dev" as const, productionAccountId: STUB_OWN_ID, allowProductionInDev: true }],
    ["the production account on the server", { host: "linux-docker" as const, productionAccountId: STUB_OWN_ID }],
  ])("allows %s", async (_n, extra) => {
    const c = make(extra);
    await c.start(() => {});
    await flush();
    expect(c.status().connected).toBe(true);
  });
});

describe("incoming events", () => {
  it("delivers normalized events, including our own posts as fromSelf", async () => {
    const c = make();
    await c.start((e) => events.push(e));
    await flush();
    stub.emit("message", fixture("user-text"));
    stub.emit("message", fixture("group-own-echo"));
    stub.emit("reaction", fixture("reaction-like-on-own"));
    stub.emit("group_event", fixture("group-event-leave"));
    stub.emit("group_event", fixture("group-event-pin-ignored"));
    expect(events.map((e) => [e.kind, e.fromSelf === true])).toEqual([["message", false], ["message", true], ["reaction", false], ["group", false]]);
  });

  it("bot added to or removed from a group is not fromSelf even though zca-js flags isSelf", async () => {
    const c = make();
    await c.start((e) => events.push(e));
    await flush();
    stub.emit("group_event", fixture("group-event-join-self"));
    stub.emit("group_event", fixture("group-event-remove-self"));
    expect(events.map((e) => [e.groupEvent?.type, e.fromSelf, e.groupEvent?.memberIds?.includes("9000000")])).toEqual([["created", undefined, true], ["self_removed", undefined, true]]);
  });

  it("keeps going when the event handler throws", async () => {
    const c = make();
    let n = 0;
    await c.start(() => {
      n++;
      throw new Error("boom");
    });
    await flush();
    stub.emit("message", fixture("user-text"));
    stub.emit("message", fixture("user-text-nfd"));
    expect(n).toBe(2);
    expect(logged.filter((l) => l.level === "error")).toHaveLength(2);
    expect(JSON.stringify(logged)).not.toContain("Chào cô");
  });
});

describe("send", () => {
  async function ready(extra: Partial<ZaloChannelOptions> = {}): Promise<ZaloChannel> {
    const c = make(extra);
    await c.start((e) => events.push(e));
    await flush();
    return c;
  }

  it("sends text to a group and returns a SentRef whose msgId can be reacted to", async () => {
    const c = await ready();
    const sent = await c.send({ threadId: "5500100", threadKind: "group", text: "Lịch tuần này" });
    expect(stub.calls.sendMessage[0]).toEqual([{ msg: "Lịch tuần này" }, "5500100", 1]);
    expect(sent).toEqual({ msgId: "70001000", cliMsgId: "80001000", at: clock.now() });

    await c.react({ msgId: sent.msgId, cliMsgId: sent.cliMsgId ?? "", threadId: "5500100", threadKind: "group" }, "👍");
    expect(stub.calls.addReaction[0]).toEqual(["/-strong", { data: { msgId: "70001000", cliMsgId: "80001000" }, threadId: "5500100", type: 1 }]);

    await c.unsend({ msgId: sent.msgId, cliMsgId: sent.cliMsgId ?? "", threadId: "5500100", threadKind: "group" });
    expect(stub.calls.undo).toEqual([[{ msgId: "70001000", cliMsgId: "80001000" }, "5500100", 1]]);
  });

  it("an incoming reaction on our message carries the SentRef msgId", async () => {
    const c = await ready();
    const sent = await c.send({ threadId: "5500100", threadKind: "group", text: "x" });
    const raw = fixture<{ data: { content: { rMsg: { gMsgID: string }[] } } }>("reaction-like-on-own");
    raw.data.content.rMsg[0]!.gMsgID = sent.msgId;
    stub.emit("reaction", raw);
    expect(events.at(-1)?.reaction?.targetMsgId).toBe(sent.msgId);
  });

  it("sends to a direct thread with thread type 0", async () => {
    const c = await ready();
    await c.send({ threadId: "9001001", threadKind: "user", text: "Chào" });
    expect(stub.calls.sendMessage[0]?.[2]).toBe(0);
  });

  it("returns no cliMsgId when the echo never arrives, and react then falls back to the ref", async () => {
    stub.echo = false;
    const c = await ready();
    const pending = c.send({ threadId: "5500100", threadKind: "group", text: "x" });
    await vi.waitFor(() => expect(stub.calls.sendMessage).toHaveLength(1));
    await clock.advance(1001);
    const sent = await pending;
    expect(sent.cliMsgId).toBeUndefined();
    expect(logged.some((l) => l.level === "warn" && l.msg.includes("echo did not arrive"))).toBe(true);
    await expect(c.react(ref(sent.msgId, ""), "👍")).rejects.toMatchObject({ maybeSent: false });
  });

  it("quotes a cached message and sends plainly (with a log) when the quote is unknown", async () => {
    const c = await ready();
    stub.emit("message", fixture("group-text-mention-quote"));
    await c.send({ threadId: "5500100", threadKind: "group", text: "ok", quote: ref("70000003", "80000003") });
    const first = stub.calls.sendMessage[0]?.[0] as { quote?: Record<string, unknown> };
    expect(first.quote).toMatchObject({ msgId: "70000003", cliMsgId: "80000003", uidFrom: "9002002", msgType: "webchat" });

    await c.send({ threadId: "5500100", threadKind: "group", text: "ok", quote: ref("unknown") });
    expect((stub.calls.sendMessage[1]?.[0] as { quote?: unknown }).quote).toBeUndefined();
    expect(logged.some((l) => l.level === "warn" && l.msg.includes("Quoted message"))).toBe(true);
  });

  it("forgets raw messages after 7 days", async () => {
    const c = await ready();
    stub.emit("message", fixture("group-text-mention-quote"));
    await clock.advance(7 * 24 * 3600_000 + 1000);
    await c.send({ threadId: "5500100", threadKind: "group", text: "ok", quote: ref("70000003", "80000003") });
    expect((stub.calls.sendMessage[0]?.[0] as { quote?: unknown }).quote).toBeUndefined();
  });

  it("turns mentionIds into positioned mentions, prepending a name the text lacks", async () => {
    // A live group lists its members by ID only; 9999999 is not one of them.
    stub.memberProfiles = { "9002002": { displayName: "Cô Lan Anh" }, "9003003": { zaloName: "Bé Minh Khôi" }, "9999999": { displayName: "Người ngoài" } };
    const c = await ready();
    await c.send({ threadId: "5500100", threadKind: "group", text: "Nhờ @Cô Lan Anh xem giúp", mentionIds: ["9002002"] });
    expect(stub.calls.sendMessage[0]?.[0]).toEqual({ msg: "Nhờ @Cô Lan Anh xem giúp", mentions: [{ uid: "9002002", len: 11, pos: 4 }] });

    await c.send({ threadId: "5500100", threadKind: "group", text: "Xem giúp", mentionIds: ["9002002", "9999999", "9002002"] });
    expect(stub.calls.sendMessage[1]?.[0]).toEqual({ msg: "@Cô Lan Anh Xem giúp", mentions: [{ uid: "9002002", len: 11, pos: 0 }] });

    // positions are computed where each token is placed, even when a prepended name also appears later
    await c.send({ threadId: "5500100", threadKind: "group", text: "Chào @Bé Minh Khôi", mentionIds: ["9002002", "9003003"] });
    const sent = stub.calls.sendMessage[2]?.[0] as { msg: string; mentions: { uid: string; pos: number; len: number }[] };
    expect(sent.msg).toBe("@Cô Lan Anh Chào @Bé Minh Khôi");
    for (const m of sent.mentions) expect(sent.msg.slice(m.pos, m.pos + m.len)).toBe(m.uid === "9002002" ? "@Cô Lan Anh" : "@Bé Minh Khôi");

    // Nobody it can name: the message goes out all the same.
    await c.send({ threadId: "5500100", threadKind: "group", text: "Xem giúp", mentionIds: ["9999999"] });
    expect(stub.calls.sendMessage[3]?.[0]).toEqual({ msg: "Xem giúp" });
  });

  describe("files", () => {
    let dir: string;
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 0, 0, 40, 0, 0, 0, 30])]);
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "linglot-file-"));
      writeFileSync(join(dir, "Đề tuần 3.pdf"), "pdf");
      writeFileSync(join(dir, "nghe.m4a"), "audio");
      writeFileSync(join(dir, "p1.png"), png);
      writeFileSync(join(dir, "virus.exe"), "x");
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));
    const to = { threadId: "t", threadKind: "group" } as const;

    it("sends the text as its own message, then the files under their own names, pictures included", async () => {
      const c = await ready();
      stub.sendImpl = (content) => Promise.resolve((content as { msg: string }).msg === "Đề tuần 3" ? { message: { msgId: 90 } } : { message: null, attachment: [{ msgId: 91 }, { msgId: 92 }, { msgId: 93 }] });
      const ref = await c.send({ ...to, text: "Đề tuần 3", files: [join(dir, "Đề tuần 3.pdf"), join(dir, "nghe.m4a")], images: [join(dir, "p1.png")] });
      expect(ref).toMatchObject({ msgId: "90", also: ["91", "92", "93"] });
      expect(stub.posted).toEqual(["Đề tuần 3", ["p1.png", "Đề tuần 3.pdf", "nghe.m4a"]]);
      expect(stub.calls.sendMessage.map((x) => (x[0] as { msg: string }).msg).sort()).toEqual(["", "Đề tuần 3"]);
    });

    it("without text sends only the files", async () => {
      const c = await ready();
      stub.sendImpl = () => Promise.resolve({ message: null, attachment: [{ msgId: 95 }] });
      expect(await c.send({ ...to, files: [join(dir, "nghe.m4a")] })).toMatchObject({ msgId: "95" });
      expect(stub.calls.sendMessage).toHaveLength(1);
    });

    it("sends nothing and says it is safe to retry when a file is missing, empty or refused by Zalo", async () => {
      const c = await ready();
      writeFileSync(join(dir, "empty.pdf"), "");
      for (const f of ["gone.pdf", "empty.pdf", "virus.exe"]) {
        await expect(c.send({ ...to, text: "Đề đây ạ", files: [join(dir, f)] }), f).rejects.toMatchObject({ maybeSent: false });
      }
      expect(stub.posted).toEqual([]);
    });

    it("an upload Zalo never confirms times out and sent nothing, so it may be retried", async () => {
      const c = await ready({ uploadTimeoutMs: 30_000 });
      stub.uploadImpl = () => new Promise<void>(() => {});
      const p = c.send({ ...to, files: [join(dir, "nghe.m4a")] });
      const seen = p.then(() => "sent", (e: unknown) => e);
      await vi.waitFor(() => expect(stub.uploads).toHaveLength(1));
      await clock.advance(31_000);
      expect(await seen).toMatchObject({ name: "ChannelSendError", maybeSent: false });
      expect(stub.calls.sendMessage).toHaveLength(1);
      // The next send is not blocked by the lost one.
      stub.uploadImpl = undefined;
      stub.sendImpl = () => Promise.resolve({ message: null, attachment: [{ msgId: 96 }] });
      expect(await c.send({ ...to, files: [join(dir, "nghe.m4a")] })).toMatchObject({ msgId: "96" });
    });

    it("a failure after the upload finished may have sent and is never retried", async () => {
      const c = await ready();
      stub.sendImpl = () => Promise.reject(Object.assign(new ZaloApiError("denied"), { code: 114 }));
      await expect(c.send({ ...to, files: [join(dir, "nghe.m4a")] })).rejects.toMatchObject({ maybeSent: true });
      stub.sendImpl = (content) => ((content as { msg: string }).msg === "Chào" ? Promise.resolve({ message: { msgId: 97 } }) : Promise.reject(Object.assign(new ZaloApiError("denied"), { code: 114 })));
      await expect(c.send({ ...to, text: "Chào", files: [join(dir, "nghe.m4a")] })).rejects.toMatchObject({ maybeSent: true });
    });

    it("the text waits for the upload: when that fails, or the text is refused, nothing went out and all of it may be sent again", async () => {
      const c = await ready();
      const m = { ...to, text: "Chào", files: [join(dir, "nghe.m4a")] };
      stub.uploadImpl = () => Promise.reject(new Error("socket hang up"));
      await expect(c.send(m)).rejects.toMatchObject({ maybeSent: false });
      stub.uploadImpl = undefined;
      expect(stub.posted).toEqual([]);
      stub.sendImpl = () => Promise.reject(Object.assign(new ZaloApiError("denied"), { code: 114 }));
      await expect(c.send(m)).rejects.toMatchObject({ maybeSent: false, refused: true });
      expect(stub.posted).toEqual(["Chào"]);
      // Nobody knows whether the text went out: not again.
      stub.sendImpl = () => Promise.reject(new Error("socket hang up"));
      await expect(c.send(m)).rejects.toMatchObject({ maybeSent: true });
    });
  });

  describe("pictures", () => {
    /** A PNG header of 40 x 30: enough for the size, the stub never decodes it. */
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 0, 0, 40, 0, 0, 0, 30])]);
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "linglot-img-"));
      for (const n of ["p1.png", "p2.png"]) writeFileSync(join(dir, n), png);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it("sends one picture with its text as the caption, in one message", async () => {
      const c = await ready();
      stub.sendImpl = () => Promise.resolve({ message: null, attachment: [{ msgId: 71 }] });
      const ref = await c.send({ threadId: "t", threadKind: "group", text: "Bài của con ạ", images: [join(dir, "p1.png")] });
      expect(ref.msgId).toBe("71");
      expect(ref.also).toBeUndefined();
      const sent = stub.calls.sendMessage[0]?.[0] as { msg: string; attachments: { filename: string; metadata: object }[] };
      expect(sent.msg).toBe("Bài của con ạ");
      expect(sent.attachments).toMatchObject([{ filename: "p1.png", metadata: { totalSize: 24, width: 40, height: 30 } }]);
    });

    it("tags in the caption too", async () => {
      stub.memberProfiles = { "9002002": { displayName: "Cô Lan Anh" } };
      const c = await ready();
      stub.sendImpl = () => Promise.resolve({ message: null, attachment: [{ msgId: 72 }] });
      await c.send({ threadId: "5500100", threadKind: "group", text: "Bài đã chấm ạ", images: [join(dir, "p1.png")], mentionIds: ["9002002"] });
      expect(stub.calls.sendMessage[0]?.[0]).toMatchObject({ msg: "@Cô Lan Anh Bài đã chấm ạ", mentions: [{ uid: "9002002", len: 11, pos: 0 }] });
    });

    it("names every message several pictures became, and never asks for a retry when the pictures failed after the text", async () => {
      const c = await ready();
      const images = [join(dir, "p1.png"), join(dir, "p2.png")];
      const text = (content: unknown): boolean => (content as { msg: string }).msg === "x";
      stub.sendImpl = (content) => Promise.resolve(text(content) ? { message: { msgId: 80 } } : { message: null, attachment: [{ msgId: 81 }, { msgId: 82 }] });
      expect(await c.send({ threadId: "t", threadKind: "group", text: "x", images })).toMatchObject({ msgId: "80", also: ["81", "82"] });
      expect(stub.posted).toEqual(["x", ["p1.png", "p2.png"]]);
      stub.sendImpl = (content) => (text(content) ? Promise.resolve({ message: { msgId: 83 } }) : Promise.reject(Object.assign(new Error("connect"), { code: "ECONNREFUSED" })));
      await expect(c.send({ threadId: "t", threadKind: "group", text: "x", images })).rejects.toMatchObject({ maybeSent: true });
      // One picture with its caption is one message: refused, nothing is out.
      stub.sendImpl = () => Promise.reject(Object.assign(new Error("connect"), { code: "ECONNREFUSED" }));
      await expect(c.send({ threadId: "t", threadKind: "group", text: "x", images: images.slice(0, 1) })).rejects.toMatchObject({ maybeSent: false });
    });

    it("an upload that hangs is given up after 45 seconds with nothing sent, not even the text, so the whole message is sent again", async () => {
      const c = await ready();
      for (const images of [["p1.png", "p2.png"], ["p1.png"]].map((l) => l.map((n) => join(dir, n)))) {
        stub.posted.length = 0;
        stub.uploads.length = 0;
        stub.uploadImpl = () => new Promise<void>(() => {});
        const seen = c.send({ threadId: "t", threadKind: "group", text: "Bài của em", images }).then(() => "sent", (e: unknown) => e);
        await vi.waitFor(() => expect(stub.uploads).toHaveLength(1));
        await clock.advance(44_000);
        expect(await Promise.race([seen, Promise.resolve("waiting")])).toBe("waiting");
        await clock.advance(2_000);
        expect(await seen).toMatchObject({ name: "ChannelSendError", maybeSent: false });
        expect(stub.posted).toEqual([]);
        stub.uploadImpl = undefined;
        stub.sendImpl = (content) => Promise.resolve((content as { attachments?: unknown[] }).attachments ? { message: null, attachment: [{ msgId: 98 }] } : { message: { msgId: 97 } });
        await c.send({ threadId: "t", threadKind: "group", text: "Bài của em", images });
        expect(stub.posted).toEqual(images.length > 1 ? ["Bài của em", ["p1.png", "p2.png"]] : [["p1.png"]]);
      }
    });

    it("sends nothing when a picture is missing or is not a picture", async () => {
      const c = await ready();
      writeFileSync(join(dir, "bad.png"), "not a picture");
      for (const f of ["gone.png", "bad.png", "a.gif"]) {
        await expect(c.send({ threadId: "t", threadKind: "group", text: "x", images: [join(dir, "p1.png"), join(dir, f)] }), f).rejects.toMatchObject({ maybeSent: false });
      }
      expect(stub.calls.sendMessage).toHaveLength(0);
    });
  });

  describe("pinned as a note", () => {
    const to = { threadId: "5500100", threadKind: "group" } as const;
    const message = { ...to, text: "Link bài tập riêng của Lê An:\nhttps://example.test/a", pin: { text: "Link bài tập của Lê An\nhttps://example.test/a" } };
    const broken = (): Promise<void> => Promise.reject(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } }));
    const titles = (): string[] => stub.notes.map((n) => n.params.title);
    const asked = (): unknown[] => stub.calls.notes.map((c) => c[0]);

    it("writes the note's own words and pins them in the same step; only a group has notes, and only for words", async () => {
      const c = await ready();
      expect(await c.send(message)).toEqual({ msgId: "note:70001000", at: clock.now(), pinned: true });
      expect(stub.calls.notes).toEqual([["create", { title: message.pin.text, pinAct: true }, "5500100"]]);
      await c.send({ ...to, text: "Mai họp lúc 19h", pin: {} });
      expect(titles()).toEqual([message.pin.text, "Mai họp lúc 19h"]);
      expect(stub.posted).toEqual([]);
      expect((await c.send({ ...message, threadId: "9001001", threadKind: "user" })).pinned).toBeUndefined();
      expect([titles().length, stub.posted]).toEqual([2, [message.text]]);
    });

    it("sends the message in its place when Zalo says no, and nothing to people who have the words already", async () => {
      const c = await ready();
      stub.noteImpl.before = () => Promise.reject(new ZaloApiError("No permission", 3000));
      const { msgId, pinned } = await c.send(message);
      expect([noteOf(msgId), pinned, stub.posted, titles()]).toEqual([undefined, false, [message.text], []]);
      expect(await c.send({ ...to, pin: message.pin })).toEqual({ msgId: NOT_PINNED, at: clock.now(), pinned: false });
      expect(stub.posted).toHaveLength(1);
      expect(logged.find((l) => l.msg.includes("did not let"))?.obj).toMatchObject({ code: 3000, err: "No permission" });
      // A "no" to the message as well is one to the account, as ever.
      stub.sendImpl = () => Promise.reject(new ZaloApiError("Blocked", 221));
      await expect(c.send(message)).rejects.toMatchObject({ maybeSent: false, refused: true });
    });

    it("gives the note that is there its new words; one that is gone is written anew", async () => {
      const c = await ready();
      const first = await c.send(message);
      const note = noteOf(first.msgId) as string;
      const next = { ...message, pin: { text: "Link bài tập của Lê An\nhttps://example.test/b", note } };
      expect((await c.send(next)).msgId).toBe(first.msgId);
      expect([stub.calls.notes.at(-1), titles()]).toEqual([["edit", { title: next.pin.text, topicId: note, pinAct: true }, "5500100"], [next.pin.text]]);
      stub.notes.length = 0;
      const again = await c.send(next);
      expect([again.pinned, again.msgId === first.msgId, titles(), stub.posted]).toEqual([true, false, [next.pin.text], []]);
    });

    it("looks for a note whose answer got lost before anything else is written: there, it is pinned", async () => {
      const c = await ready();
      stub.noteImpl.after = broken;
      expect(await c.send(message)).toMatchObject({ msgId: "note:70001000", pinned: true });
      // No answer at all, and the words come back with other line breaks.
      stub.noteImpl.after = () => {
        for (const n of stub.notes) n.params = { title: n.params.title.replace("\n", "\r\n ") };
        return new Promise(() => undefined);
      };
      const next = { ...message, pin: { text: "Link mới\nhttps://example.test/b", note: "70001000" } };
      const sending = c.send(next);
      await vi.waitFor(() => expect(stub.calls.notes).toHaveLength(3));
      await clock.advance(20_000);
      expect(await sending).toMatchObject({ msgId: "note:70001000", pinned: true });
      expect([asked(), stub.posted]).toEqual([["create", "list", "edit", "list"], []]);
    });

    it("may write it again when it is not there, after one more look: it may have arrived late", async () => {
      const c = await ready();
      // The same words from an hour ago, somebody else's, and a note in another group are not the one.
      const old = (o: Partial<(typeof stub.notes)[number]>) => ({ groupId: "5500100", id: "1", creatorId: STUB_OWN_ID, createTime: clock.now().getTime(), params: { title: message.pin.text }, ...o });
      stub.notes.push(old({ createTime: clock.now().getTime() - 3_600_000 }), old({ id: "2", createTime: clock.now().getTime() / 1000 - 3_600 }), old({ id: "3", creatorId: "9002002" }), old({ id: "4", groupId: "5500200" }));
      stub.noteImpl.before = broken;
      const lost = await c.send(message).catch((e: unknown) => e);
      expect(lost).toMatchObject({ name: "ChannelSendError", maybeSent: false });
      await clock.advance(60_000);
      stub.noteImpl = {};
      stub.notes.push(old({ id: "5", createTime: clock.now().getTime() / 1000 - 30 }));
      expect(await c.send(message)).toMatchObject({ msgId: "note:5", pinned: true });
      expect([asked(), stub.posted]).toEqual([["create", "list", "list"], []]);
      // Nothing is left of it: the next note with these words is a new one.
      expect((await c.send(message)).msgId).toBe("note:70001000");
      // New words that did not reach the note: it still has the old ones.
      stub.noteImpl.before = broken;
      await expect(c.send({ ...message, pin: { text: "Link mới", note: "70001000" } })).rejects.toMatchObject({ maybeSent: false });
    });

    it("may have been sent when the list does not tell either", async () => {
      const c = await ready();
      stub.noteImpl = { before: broken, list: broken };
      await expect(c.send(message)).rejects.toMatchObject({ maybeSent: true });
      // A full list may leave out the very one.
      stub.noteImpl = { before: broken };
      for (let i = 0; i < 50; i++) stub.notes.push({ groupId: "5500100", id: `o${i}`, creatorId: STUB_OWN_ID, createTime: 0, params: { title: "khác" } });
      await expect(c.send({ ...message, pin: { text: "x" } })).rejects.toMatchObject({ maybeSent: true });
      expect(stub.posted).toEqual([]);
    });

    it("is not written when there is no connection, and is taken back like a message", async () => {
      const c = await ready();
      const { msgId } = await c.send(message);
      await c.unsend({ msgId, cliMsgId: "", ...to });
      expect([stub.calls.notes.at(-1), titles(), stub.calls.undo]).toEqual([["remove", "70001000", "5500100", 1], [], []]);
      stub.drop(1006);
      await expect(c.send(message)).rejects.toMatchObject({ maybeSent: false });
      expect(asked()).toEqual(["create", "remove"]);
    });
  });

  it("classifies errors: not connected and validation are maybeSent false", async () => {
    const c = make();
    await expect(c.send({ threadId: "t", threadKind: "group", text: "x" })).rejects.toMatchObject({ name: "ChannelSendError", maybeSent: false });
    await c.start(() => {});
    await flush();
    stub.sendImpl = () => Promise.reject(new ZaloApiError("Missing message content"));
    await expect(c.send({ threadId: "t", threadKind: "group", text: "x" })).rejects.toMatchObject({ maybeSent: false });
    await expect(c.send({ threadId: "t", threadKind: "group" })).rejects.toMatchObject({ maybeSent: false });
  });

  it("classifies errors: a Zalo error response with a code is rejected (maybeSent false)", async () => {
    const c = await ready();
    stub.sendImpl = () => Promise.reject(new ZaloApiError("Rate limited", 114));
    const err = await c.send({ threadId: "t", threadKind: "group", text: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChannelSendError);
    expect((err as ChannelSendError).maybeSent).toBe(false);
  });

  it("classifies errors: network failures and unknown errors are maybeSent true", async () => {
    const c = await ready();
    stub.sendImpl = () => Promise.reject(Object.assign(new Error("fetch failed"), { cause: { code: "ETIMEDOUT" } }));
    await expect(c.send({ threadId: "t", threadKind: "group", text: "x" })).rejects.toMatchObject({ maybeSent: true });
    stub.sendImpl = () => Promise.reject(new ZaloApiError("Something odd"));
    await expect(c.send({ threadId: "t", threadKind: "group", text: "x" })).rejects.toMatchObject({ maybeSent: true });
    stub.sendImpl = () => Promise.resolve({ message: null });
    await expect(c.send({ threadId: "t", threadKind: "group", text: "x" })).rejects.toMatchObject({ maybeSent: true });
  });

  it("shows the typing bubble in a group and in a direct chat, and reports a refusal to its caller", async () => {
    const c = await ready();
    await c.typing("5500100", "group");
    await c.typing("4400100", "user");
    expect(stub.calls.typing).toEqual([["5500100", 1, undefined], ["4400100", 0, 3]]);
    stub.typingImpl = () => Promise.reject(new ZaloApiError("Too many requests"));
    await expect(c.typing("5500100", "group")).rejects.toBeInstanceOf(Error);
    expect(stub.calls.sendMessage).toEqual([]);
  });

  it("passes unknown emoji through to addReaction and maps hearts", async () => {
    const c = await ready();
    await c.react(ref("70000001"), "❤");
    await c.react(ref("70000001"), "🙏");
    expect(stub.calls.addReaction.map((a) => a[0])).toEqual(["/-heart", "🙏"]);
  });

  it("a failing reaction is classified too", async () => {
    const c = await ready();
    stub.reactImpl = () => Promise.reject(new ZaloApiError("Invalid reaction"));
    await expect(c.react(ref("70000001"), "👍")).rejects.toMatchObject({ maybeSent: false });
  });
});

describe("groups", () => {
  it("lists groups with member counts and ids", async () => {
    const c = make();
    await c.start(() => {});
    await flush();
    const groups = await c.listGroups();
    expect(groups).toEqual([
      { id: "5500100", name: "Lớp A1", memberCount: 3, memberIds: ["9002002", "9000000", "9003003"] },
      { id: "5500200", name: "Nhóm thử nghiệm", memberCount: 2, memberIds: ["9002002", "9000000"] },
    ]);
  });

  it("batches getGroupInfo calls", async () => {
    stub.groupInfo = { gridInfoMap: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`g${i}`, { groupId: `g${i}`, name: `N${i}`, totalMember: 1, memVerList: [] }])) };
    const c = make();
    await c.start(() => {});
    await flush();
    expect(await c.listGroups()).toHaveLength(120);
    expect((stub.calls.getGroupInfo as string[][]).map((b) => b.length)).toEqual([50, 50, 20]);
  });

  it("reads a group's older messages page by page, without raising events", async () => {
    const events: unknown[] = [];
    const c = make();
    await c.start((e) => void events.push(e));
    await flush();
    stub.oldPages = { "": { groupMsgs: [fixture("group-text-mention-quote")], lastMsgId: "77", hasMore: 1, isOld: 1 } };
    const first = await c.oldMessages("5500100");
    expect(first.messages).toHaveLength(1);
    expect(first.next).toEqual({ before: "77", old: true });
    expect(await c.oldMessages("5500100", first.next)).toEqual({ messages: [] });
    expect(events).toEqual([]);
  });

  it("asks for the newest messages and hearts of all chats over the open connection, and leaves out what does not come", async () => {
    const events: unknown[] = [];
    const c = make();
    await c.start((e) => void events.push(e));
    await flush();
    const answers: [string, unknown[]][] = [["old_messages 0", [fixture("user-text")]], ["old_reactions 0", []], ["old_messages 1", [fixture("group-text-mention-quote"), { odd: true }]], ["old_reactions 1", [fixture("reaction-like-on-own")]]];
    for (const [k, v] of answers) stub.recent.set(k, v);
    const kinds = (list: { kind: string; threadKind: string }[]): string[] => list.map((e) => `${e.kind} ${e.threadKind}`).sort();
    expect(kinds((await c.recent()).events)).toEqual(["message group", "message user", "reaction group"]);
    expect(stub.calls.recent).toEqual(["old_messages 0", "old_reactions 0", "old_messages 1", "old_reactions 1"]);
    expect(events).toEqual([]);

    stub.recent.delete("old_reactions 1");
    const late = c.recent();
    await clock.advance(15_000);
    expect(kinds((await late).events)).toEqual(["message group", "message user"]);
    expect((await late).whole).toBe(false);
  });

  it("derives members from memVerList (currentMems is empty on live groups) and marks the bot itself", async () => {
    const c = make();
    await c.start(() => {});
    await flush();
    expect(await c.groupMembers("5500100")).toEqual([
      { id: "9002002", displayName: "", isSelf: false },
      { id: "9000000", displayName: "", isSelf: true },
      { id: "9003003", displayName: "", isSelf: false },
    ]);
    expect(await c.groupMembers("nope")).toEqual([]);
    await c.groupMembers("5500200");
    expect(logged.some((l) => l.level === "warn" && l.msg.includes("only part of this group"))).toBe(true);
  });

  it("fills members' names from a second lookup, keeping IDs whose name Zalo does not give", async () => {
    const c = make();
    stub.memberProfiles = { "9002002": { displayName: "Cô Hà" }, "9003003": { zaloName: "Tri" } };
    await c.start(() => {});
    await flush();
    expect((await c.groupMembers("5500100")).map((m) => m.displayName)).toEqual(["Cô Hà", "", "Tri"]);
  });

  describe("downloadMedia", () => {
    const photo = { kind: "photo" as const, refId: "1", url: "https://f21-zpc.zdn.vn/p/1.jpg" };
    /** A public address for every Zalo name; the one private name used below resolves to a private address. */
    const lookupImpl = (host: string) => Promise.resolve([{ address: host.startsWith("inside.") ? "10.0.0.7" : "203.113.0.10", family: 4 }]);
    const fetchOf = (res: (u: URL) => Response) => {
      const calls: string[] = [];
      const fetchImpl = ((u: URL) => {
        calls.push(String(u));
        return Promise.resolve(res(u));
      }) as unknown as typeof fetch;
      return { calls, fetchImpl, lookupImpl };
    };

    it("returns the bytes and type Zalo serves", async () => {
      const { calls, fetchImpl, lookupImpl } = fetchOf(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } }));
      const got = await make({ fetchImpl, lookupImpl }).downloadMedia(photo);
      expect([...got.bytes]).toEqual([1, 2, 3]);
      expect(got.mime).toBe("image/jpeg");
      expect(calls).toEqual([photo.url]);
    });

    it("refuses a link, a missing or non-HTTPS address and a declared size over 15 MB without fetching", async () => {
      const { calls, fetchImpl, lookupImpl } = fetchOf(() => new Response("x"));
      const c = make({ fetchImpl, lookupImpl });
      await expect(c.downloadMedia({ kind: "link", refId: "1", url: photo.url })).rejects.toMatchObject({ name: "MediaError", reason: "unsupported" });
      await expect(c.downloadMedia({ kind: "photo", refId: "1" })).rejects.toMatchObject({ reason: "no-link" });
      await expect(c.downloadMedia({ ...photo, url: "ftp://f21-zpc.zdn.vn/p/1.jpg" })).rejects.toMatchObject({ reason: "no-link" });
      await expect(c.downloadMedia({ ...photo, kind: "file", size: MAX_MEDIA_BYTES + 1 })).rejects.toMatchObject({ reason: "too-large" });
      expect(calls).toEqual([]);
    });

    it("stops reading a body that grows past 15 MB", async () => {
      const big = new Uint8Array(MAX_MEDIA_BYTES + 10);
      const { fetchImpl, lookupImpl } = fetchOf(() => new Response(new Blob([big]).stream()));
      await expect(make({ fetchImpl, lookupImpl }).downloadMedia(photo)).rejects.toMatchObject({ reason: "too-large" });
    });

    it("turns HTTP and network failures into MediaError", async () => {
      const answering = (status: number) => make({ fetchImpl: fetchOf(() => new Response("x", { status })).fetchImpl, lookupImpl });
      await expect(answering(404).downloadMedia(photo)).rejects.toBeInstanceOf(MediaError);
      await expect(answering(404).downloadMedia(photo)).rejects.toMatchObject({ reason: "not-found" });
      await expect(answering(503).downloadMedia(photo)).rejects.toMatchObject({ reason: "failed" });
      const down = (() => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
      await expect(make({ fetchImpl: down, lookupImpl }).downloadMedia(photo)).rejects.toMatchObject({ reason: "failed" });
    });
    it("fetches a file from whatever server Zalo names, always over HTTPS", async () => {
      const { calls, fetchImpl, lookupImpl } = fetchOf(() => new Response("%PDF-1.7", { headers: { "content-type": "application/octet-stream" } }));
      const c = make({ fetchImpl, lookupImpl });
      for (const url of ["https://file-stal-11.flchat.vn/x/Part%206.pdf", "https://a-server-nobody-has-seen-yet.vn/x", "http://f21-zpc.zdn.vn/x"]) expect((await c.downloadMedia({ kind: "file", refId: "1", url })).bytes.byteLength).toBe(8);
      expect(calls).toHaveLength(3);
      expect(calls.every((u) => String(u).startsWith("https://"))).toBe(true);
    });

    it("never lets an address in a message reach this computer or its network", async () => {
      const { calls, fetchImpl, lookupImpl } = fetchOf(() => new Response("x"));
      const c = make({ fetchImpl, lookupImpl });
      for (const url of [
        "https://127.0.0.1/p.jpg", "https://[::1]/p.jpg",
        "https://169.254.169.254/latest/meta-data", "https://inside.zdn.vn/p.jpg", "https://user:pw@f21-zpc.zdn.vn/p.jpg",
      ]) {
        await expect(c.downloadMedia({ ...photo, url }), url).rejects.toMatchObject({ reason: "no-link" });
      }
      expect(calls).toEqual([]);
    });

    it("follows a redirect by hand, never into this network, and at most five times", async () => {
      const hop = (to: string) => new Response(null, { status: 302, headers: { location: to } });
      const ok = fetchOf((u) => (u.hostname === "f21-zpc.zdn.vn" ? hop("https://s120.zadn.vn/q.jpg") : new Response(new Uint8Array([9]), { headers: { "content-type": "image/jpeg" } })));
      expect([...(await make({ fetchImpl: ok.fetchImpl, lookupImpl }).downloadMedia(photo)).bytes]).toEqual([9]);
      expect(ok.calls).toEqual([photo.url, "https://s120.zadn.vn/q.jpg"]);
      for (const to of ["https://169.254.169.254/latest/meta-data", "https://inside.zdn.vn/x"]) {
        const bad = fetchOf((u) => (u.hostname === "f21-zpc.zdn.vn" ? hop(to) : new Response("secret")));
        await expect(make({ fetchImpl: bad.fetchImpl, lookupImpl }).downloadMedia(photo), to).rejects.toMatchObject({ reason: "no-link" });
        expect(bad.calls).toEqual([photo.url]);
      }
      const loop = fetchOf(() => hop("https://f21-zpc.zdn.vn/p/1.jpg"));
      await expect(make({ fetchImpl: loop.fetchImpl, lookupImpl }).downloadMedia(photo)).rejects.toMatchObject({ reason: "failed" });
      expect(loop.calls).toHaveLength(6);
    });
  });
});

describe("takeover protection and reconnection", () => {
  async function ready(extra: Partial<ZaloChannelOptions> = {}): Promise<ZaloChannel> {
    const c = make(extra);
    await c.start(() => {});
    await flush();
    return c;
  }

  it("starts the listener without zca-js's own retry, which cannot be stopped mid-close", async () => {
    await ready();
    expect(stub.calls.listenerStartOpts).toEqual([{ retryOnClose: false }]);
  });

  it("reconnects after the first takeover code, then halts for good on the second within 10 minutes", async () => {
    const c = await ready();
    stub.drop(3000);
    expect(c.status()).toMatchObject({ connected: false, reason: "reconnecting" });
    await clock.advance(5_000);
    await flush();
    expect(stub.calls.listenerStart).toBe(2);
    expect(c.status().connected).toBe(true);
    await clock.advance(4 * 60_000);
    stub.drop(3003);
    expect(c.status()).toMatchObject({ connected: false, reason: "another session" });
    await clock.advance(60 * 60_000);
    await flush();
    expect(stub.calls.listenerStart).toBe(2);
    expect(c.status()).toMatchObject({ connected: false, reason: "another session" });
    expect(statuses.at(-1)).toMatchObject({ reason: "another session" });
  });

  it("tells onStatus() listeners about the halt, and a listener removed hears nothing more", async () => {
    const c = await ready();
    const heard: (string | undefined)[] = [];
    const gone: (string | undefined)[] = [];
    c.onStatus((s) => void heard.push(s.reason));
    const off = c.onStatus((s) => void gone.push(s.reason));
    off();
    stub.drop(3000);
    await clock.advance(5_000);
    await flush();
    stub.drop(3003);
    expect(heard.at(-1)).toBe("another session");
    expect(gone).toEqual([]);
  });

  it("keeps reconnecting when takeover codes are 11 minutes apart", async () => {
    const c = await ready();
    stub.drop(3000);
    await clock.advance(5_000);
    await flush();
    await clock.advance(11 * 60_000);
    stub.drop(3000);
    await clock.advance(5_000);
    await flush();
    expect(stub.calls.listenerStart).toBe(3);
    expect(c.status().connected).toBe(true);
  });

  it("backs off 5 s, 30 s, 2 min, 5 min on repeated failures and resets after a connection", async () => {
    stub.connectOnStart = false;
    await ready();
    const starts: number[] = [stub.calls.listenerStart];
    for (const wait of [5_000, 30_000, 120_000, 300_000, 300_000]) {
      stub.drop(1006);
      await clock.advance(wait - 1);
      expect(stub.calls.listenerStart).toBe(starts.at(-1));
      await clock.advance(1);
      starts.push(stub.calls.listenerStart);
      expect(stub.calls.listenerStart).toBe(starts.at(-2)! + 1);
    }
    stub.emit("connected");
    stub.drop(1006);
    await clock.advance(5_000);
    expect(stub.calls.listenerStart).toBe(starts.at(-1)! + 1);
  });

  it("channel.stop() during a reconnect wait cancels the restart and leaves no timer", async () => {
    const c = await ready();
    stub.drop(1006);
    c.stop();
    await clock.advance(10 * 60_000);
    await flush();
    expect(stub.calls.listenerStart).toBe(1);
    expect((clock as unknown as { timers: unknown[] }).timers).toHaveLength(0);
  });

  it("a manual stop (closed 1000) does not trigger a reconnect", async () => {
    const c = await ready();
    c.stop();
    stub.drop(1000);
    await clock.advance(10 * 60_000);
    expect(stub.calls.listenerStart).toBe(1);
  });

  it("a throwing onStatus does not break reconnection", async () => {
    const c = await ready({
      onStatus: () => {
        throw new Error("ui broke");
      },
    });
    stub.drop(1006);
    await clock.advance(5_000);
    await flush();
    expect(stub.calls.listenerStart).toBe(2);
    expect(c.status().connected).toBe(true);
    expect(logged.some((l) => l.msg === "Status callback threw")).toBe(true);
  });

  it("a start after a stop is a new connection: nothing says that it stands before it does, also when no session is saved", async () => {
    const c = await ready();
    c.stop();
    rmSync(sessionFile);
    const again = c.start(() => {});
    expect(c.status().connected).toBe(false);
    await again;
  });

  it("start() again resets a takeover halt and leaves one live listener", async () => {
    const c = await ready();
    stub.drop(3000);
    await clock.advance(1000);
    stub.drop(3003);
    expect(c.status().reason).toBe("another session");
    stub.socketOpen = false;
    await c.start((e) => events.push(e));
    await flush();
    expect(c.status().connected).toBe(true);
    stub.emit("message", fixture("user-text"));
    expect(events).toHaveLength(1); // the old listener's handlers are muted
    stub.drop(3000);
    await clock.advance(5_000);
    expect(stub.calls.listenerStart).toBeGreaterThanOrEqual(3);
  });
});
