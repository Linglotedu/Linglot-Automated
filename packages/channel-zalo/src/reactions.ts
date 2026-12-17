/** Zalo reaction icon ↔ emoji. Unknown values pass through as their raw string in both directions. */
const PAIRS: readonly (readonly [icon: string, emoji: string])[] = [
  ["/-strong", "👍"],
  ["/-heart", "❤"],
];

/** "❤️" (with the variation selector) is the same reaction as "❤". */
const stripVariation = (s: string): string => s.replace(/️/gu, "");

export function iconToEmoji(icon: string): string {
  return PAIRS.find(([i]) => i === icon)?.[1] ?? icon;
}

export function emojiToIcon(emoji: string): string {
  const plain = stripVariation(emoji);
  return PAIRS.find(([, e]) => e === plain)?.[0] ?? emoji;
}
