import { foldVi } from "../time/normalize-vi.js";

/**
 * Messages in a family group that a person must answer, never the account: money (fees, refunds), complaints, and
 * heated or rude words. The account stays silent and raises an alert so a person takes it (see
 * docs/design/2026-12-19-vinh-conduct.md). Narrow on purpose: a missed one is answered by people as today; a false
 * one only costs an alert.
 */
const NEEDS_HUMAN: RegExp[] = [
  // money
  /\b(hoan|tra lai|lay lai|doi lai) (tien|hoc phi|phi)\b/u,
  /\b(refund|money back)\b/u,
  /\bhoc phi\b.*\b(sai|nham|chua nhan|sao|bao nhieu|tang|cao|mien|giam)\b/u,
  // complaints
  /\b(khieu nai|phan nan|buc xuc|that vong|bat binh|to cao|complain|complaint)\b/u,
  /\b(vo trach nhiem|lam an kieu gi|kem chat luong|lua dao|scam|cheat)\b/u,
  /\b(rut ho so|xin rut|cho con nghi han|nghi luon khong hoc)\b/u,
  // rude
  /\b(vcl|vkl|dmm|dcm|dit|oc cho|mat day|lao toet)\b/u,
];

/** True when a message in a family group should go to a person (money, a complaint, heat). */
export function needsHuman(text: string): boolean {
  const t = foldVi(text);
  return NEEDS_HUMAN.some((re) => re.test(t));
}
