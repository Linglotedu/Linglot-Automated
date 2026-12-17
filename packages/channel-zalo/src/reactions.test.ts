import { describe, expect, it } from "vitest";
import { emojiToIcon, iconToEmoji } from "./reactions.js";

describe("reaction mapping", () => {
  it("maps like and heart both ways", () => {
    expect(iconToEmoji("/-strong")).toBe("👍");
    expect(iconToEmoji("/-heart")).toBe("❤");
    expect(emojiToIcon("👍")).toBe("/-strong");
    expect(emojiToIcon("❤")).toBe("/-heart");
    expect(emojiToIcon("❤️")).toBe("/-heart");
  });
  it("passes unknown values through as their raw string", () => {
    expect(iconToEmoji(":>")).toBe(":>");
    expect(emojiToIcon("🙏")).toBe("🙏");
    expect(iconToEmoji("")).toBe("");
  });
});
