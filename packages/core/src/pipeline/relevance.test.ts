import { describe, expect, it } from "vitest";
import type { IncomingEvent } from "../channel/channel.js";
import type { GroupRecord } from "../directory/directory.js";
import { leadingName, relevance, stripLeadingName } from "./relevance.js";

const me = { id: "bot-1", names: ["linglot", "bot"] };
const pinned = { controlGroupId: "ctl", testGroupId: "tst" };

function ev(over: Partial<IncomingEvent>): IncomingEvent {
  return {
    kind: "message", msgId: "m", ref: { msgId: "m", cliMsgId: "c", threadId: "g", threadKind: "group" }, threadId: "g", threadKind: "group",
    senderId: "u", senderName: "U", text: "xin chào", mentions: [], attachments: [], at: new Date(0), ...over,
  };
}
const group = (kind: GroupRecord["kind"]): GroupRecord => ({ zaloId: "g", name: "G", memberCount: 3, active: true, kind, confidence: 1, confirmed: true });

describe("relevance", () => {
  it("ignores the bot's own messages", () => {
    expect(relevance(ev({ fromSelf: true, mentions: ["bot-1"] }), me, group("main"), pinned)).toBe("ignore");
  });
  it("addresses only staff DMs", () => {
    const dm = ev({ threadKind: "user", threadId: "u" });
    expect(relevance(dm, me, null, pinned, { senderIsStaff: true })).toBe("addressed");
    expect(relevance(dm, me, null, pinned, { senderIsStaff: false })).toBe("observe");
  });
  it("addresses the pinned control and test groups only on a mention, prefix or quote", () => {
    expect(relevance(ev({ threadId: "ctl" }), me, group("control"), pinned)).toBe("observe");
    expect(relevance(ev({ threadId: "ctl", mentions: ["bot-1"] }), me, null, pinned)).toBe("addressed");
    expect(relevance(ev({ threadId: "tst", text: "Linglot, trạng thái" }), me, null, pinned)).toBe("addressed");
    expect(relevance(ev({ threadId: "tst", quote: { msgId: "q", senderId: "bot-1" } }), me, null, pinned)).toBe("addressed");
  });
  it("does not treat a group merely named like a control room as one", () => {
    expect(relevance(ev({ text: "bot ơi" }), me, group("control"), pinned)).toBe("observe");
  });
  it("addresses staff groups on an explicit address and only observes family groups", () => {
    expect(relevance(ev({ text: "bot ơi" }), me, group("staff"), pinned)).toBe("addressed");
    expect(relevance(ev({}), me, group("staff"), pinned)).toBe("observe");
    for (const kind of ["main", "private", "one_to_one", "unknown"] as const) {
      expect(relevance(ev({ mentions: ["bot-1"] }), me, group(kind), pinned)).toBe("observe");
    }
    expect(relevance(ev({ mentions: ["bot-1"] }), me, null, pinned)).toBe("observe");
  });
  it("matches a name prefix on word boundaries, folded and in NFD", () => {
    expect(leadingName("LINGLOT: giúp", me.names)).toBe("linglot");
    expect(leadingName("@Bot giúp", me.names)).toBe("bot");
    expect(leadingName("bottle", me.names)).toBeUndefined();
    expect(stripLeadingName("Linglot, Tra\u0323ng tha\u0301i", me.names)).toBe("Tr\u1ea1ng th\u00e1i");
  });
});
