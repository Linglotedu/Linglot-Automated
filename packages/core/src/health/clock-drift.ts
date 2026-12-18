import type { Clock } from "../time/clock.js";

/** A well-known server whose HTTP `Date` header is trusted for the clock check. */
export const CLOCK_CHECK_URL = "https://www.google.com";
/** More drift than this and quiet hours cannot be trusted. */
export const MAX_CLOCK_DRIFT_MS = 2 * 60_000;

export type ClockDrift = { ok: true; driftMs: number } | { ok: false; error: string };

/**
 * Compares the local clock with the `Date` header of `url` (default https://www.google.com). Positive drift means
 * the local clock is ahead. Half the round trip is allowed for; the header has one-second resolution.
 */
export async function measureClockDrift(o: { fetchImpl: typeof fetch; clock: Pick<Clock, "now">; url?: string; timeoutMs?: number }): Promise<ClockDrift> {
  const before = o.clock.now().getTime();
  try {
    const res = await o.fetchImpl(o.url ?? CLOCK_CHECK_URL, { method: "HEAD", signal: AbortSignal.timeout(o.timeoutMs ?? 10_000) });
    const after = o.clock.now().getTime();
    const header = res.headers.get("date");
    if (!header) return { ok: false, error: "no Date header" };
    const remote = new Date(header).getTime();
    if (Number.isNaN(remote)) return { ok: false, error: "unreadable Date header" };
    return { ok: true, driftMs: Math.round((before + after) / 2 - remote) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** "5 phút", "40 giây": for Vietnamese messages. */
/** "5 minutes fast" / "30 seconds slow". */
export function describeDriftEn(driftMs: number): string {
  const abs = Math.abs(driftMs);
  const amount = abs >= 60_000 ? `${Math.round(abs / 60_000)} minutes` : `${Math.round(abs / 1000)} seconds`;
  return `${amount} ${driftMs >= 0 ? "fast" : "slow"}`;
}

export function describeDriftVi(driftMs: number): string {
  const abs = Math.abs(driftMs);
  const amount = abs >= 60_000 ? `${Math.round(abs / 60_000)} phút` : `${Math.round(abs / 1000)} giây`;
  return driftMs >= 0 ? `nhanh ${amount}` : `chậm ${amount}`;
}
