import { foldVi } from "../time/normalize-vi.js";

/**
 * Messages in a family group that a person must answer, never the account: money (fees, refunds), policy (changing
 * class, deferring, withdrawing), complaints, and heated or rude words. The account raises an alert so a person takes
 * it; in a private or 1-1 group it may say one holding line (see docs/design/2026-12-19-vinh-conduct.md). Narrow on
 * purpose: a missed one is answered by people as today; a false one only costs an alert.
 */
export type HumanTopic = "fees" | "policy" | "complaint" | "heat";

const TOPICS: [HumanTopic, RegExp[]][] = [
  ["fees", [
    /\b(hoan|tra lai|lay lai|doi lai) (tien|hoc phi|phi)\b/u,
    /\b(refund|money back)\b/u,
    /\bhoc phi\b.*\b(sai|nham|chua nhan|sao|bao nhieu|tang|cao|mien|giam)\b/u,
    /\bchuyen khoan\b.*\b(chua nhan|chua thay|nham|sai)\b/u,
  ]],
  ["policy", [
    /\b(rut ho so|xin rut|cho con nghi han|nghi luon khong hoc)\b/u,
    /\b(doi|chuyen)( sang)? lop (khac|toi|sang|buoi|thu)\b/u,
    /\bbao luu\b/u,
  ]],
  ["complaint", [
    /\b(khieu nai|phan nan|buc xuc|that vong|bat binh|to cao|complain|complaint)\b/u,
    /\b(vo trach nhiem|lam an kieu gi|kem chat luong|lua dao|scam|cheat)\b/u,
  ]],
  ["heat", [/\b(vcl|vkl|dmm|dcm|dit|oc cho|mat day|lao toet)\b/u]],
];

/** What a family message is about when a person must answer it; undefined when the account may handle it. */
export function humanTopic(text: string): HumanTopic | undefined {
  const t = foldVi(text);
  return TOPICS.find(([, res]) => res.some((re) => re.test(t)))?.[0];
}

/** True when a message in a family group should go to a person (money, policy, a complaint, heat). */
export function needsHuman(text: string): boolean {
  return humanTopic(text) !== undefined;
}
