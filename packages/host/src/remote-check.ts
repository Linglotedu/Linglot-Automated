/** The outcome of one test request: `detail` names the HTTP status or the error class, never the URL (it holds the secret). */
export type TestOutcome = { ok: true } | { ok: false; detail: string };

const TIMEOUT_MS = 10_000;

async function get(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<TestOutcome> {
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.body?.cancel();
    return res.ok ? { ok: true } : { ok: false, detail: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.name : "error" };
  }
}

/** One GET to the remote check URL (healthchecks.io style): the outside service hears the machine is alive. */
export function pingRemoteCheck(url: string, fetchImpl: typeof fetch = fetch): Promise<TestOutcome> {
  return get(url, { method: "GET" }, fetchImpl);
}

/** Sends `text` to the Telegram chat, as the installer's test message. */
export function sendTelegramText(o: { token: string; chatId: string; text: string; fetchImpl?: typeof fetch }): Promise<TestOutcome> {
  return get(`https://api.telegram.org/bot${o.token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: o.chatId, text: o.text }),
  }, o.fetchImpl ?? fetch);
}
