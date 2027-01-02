import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures.js";
import { normalizeZca, type NormalizeOptions } from "./normalize.js";

const OWN = "9000000";
const opts: NormalizeOptions = { selfNames: ["Linglot Bot"] };
const norm = (name: string, o: NormalizeOptions = opts) => normalizeZca(fixture(name), OWN, o);

describe("normalizeZca: messages", () => {
  it("normalizes a direct text message", () => {
    expect(norm("user-text")).toEqual({
      kind: "message",
      msgId: "70000001",
      ref: { msgId: "70000001", cliMsgId: "80000001", threadId: "9001001", threadKind: "user" },
      threadId: "9001001",
      threadKind: "user",
      senderId: "9001001",
      senderName: "Phụ huynh Mai An",
      text: "Chào cô, hôm nay bé nghỉ học ạ",
      mentions: [],
      attachments: [],
      at: new Date(1766019600000),
    });
  });

  it("passes NFD text through unchanged (matchers normalize)", () => {
    const e = norm("user-text-nfd");
    expect(e?.text).toBe("Em xin phép nghỉ buổi tối ạ");
    expect(e?.text).not.toBe(e?.text?.normalize("NFC"));
  });

  it("reads the photo of a quoted message, kept apart by thread", () => {
    const raw = fixture<{ data: { quote: Record<string, unknown> } }>("group-text-mention-quote");
    raw.data.quote = { ...raw.data.quote, cliMsgType: 32, msg: "", attach: JSON.stringify({ href: "https://photo.example/x.jpg", title: "" }) };
    const e = normalizeZca(raw, OWN, opts);
    expect(e?.quote?.attachments).toEqual([{ kind: "photo", refId: "quote:5500100:70000000", url: "https://photo.example/x.jpg" }]);
    raw.data.quote.attach = "not json";
    expect(normalizeZca(raw, OWN, opts)?.quote?.attachments).toEqual([{ kind: "photo", refId: "quote:5500100:70000000" }]);
  });

  it("reads mentions and the quote of a group message", () => {
    const e = norm("group-text-mention-quote");
    expect(e?.threadKind).toBe("group");
    expect(e?.threadId).toBe("5500100");
    expect(e?.senderId).toBe("9002002");
    expect(e?.mentions).toEqual(["9000000"]);
    expect(e?.quote).toEqual({ msgId: "70000000", cliMsgId: expect.any(String) as string, senderId: "9000000", senderName: "Linglot Bot", text: "Đã gửi nhắc lịch", at: new Date(1766019000000) });
    expect(e?.fromSelf).toBeUndefined();
  });

  it("adds the bot to mentions when the text names it without a structured mention", () => {
    expect(norm("group-text-plain-selfname")?.mentions).toEqual([OWN]);
    expect(norm("group-text-plain-selfname", { selfNames: ["Ai Khác"] })?.mentions).toEqual([]);
  });

  it("reads the words typed with a photo as the message, a tag in them too, and those of a quoted photo", () => {
    const raw = fixture<{ data: { content: Record<string, unknown> } }>("group-photo");
    const sent = (title: string) => {
      raw.data.content.title = title;
      return normalizeZca(raw, OWN, opts);
    };
    const photo = { kind: "photo", refId: "70000005", url: "https://files.example.test/photo/abc.jpg" };
    expect(sent("bài tập về nhà")).toMatchObject({ text: "bài tập về nhà", mentions: [], attachments: [photo] });
    expect(sent("bài tập về nhà")?.attachments).toEqual([photo]);
    expect(sent("@Linglot Bot chấm giúp cô nhé")?.mentions).toEqual([OWN]);
    expect(sent("")?.text).toBeUndefined();
    const answer = fixture<{ data: { quote: Record<string, unknown> } }>("group-text-mention-quote");
    answer.data.quote = { ...answer.data.quote, cliMsgType: 32, msg: "", attach: JSON.stringify({ href: photo.url, title: "bài của em" }) };
    expect(normalizeZca(answer, OWN, opts)?.quote).toMatchObject({ text: "bài của em", attachments: [{ kind: "photo", refId: "quote:5500100:70000000", url: photo.url }] });
  });

  it.each([
    ["group-file", { kind: "file", refId: "70000006", url: "https://files.example.test/file/bai-tap-tuan-3.pdf", name: "bai-tap-tuan-3.pdf", size: 20480 }],
    ["group-voice", { kind: "voice", refId: "70000008", url: "https://files.example.test/voice/v1.aac" }],
    ["group-video", { kind: "video", refId: "70000009", url: "https://files.example.test/video/v1.mp4" }],
  ])("maps %s to an attachment and no text", (name, attachment) => {
    const e = norm(name);
    expect(e?.attachments).toEqual([attachment]);
    expect(e?.text).toBeUndefined();
  });

  it("reads a link card as what was sent: the words and the link", () => {
    type Card = { data: { content: Record<string, string>; quote: unknown } };
    const card = (content: Record<string, string>) => {
      const raw = fixture<Card>("group-link");
      Object.assign(raw.data.content, content);
      return normalizeZca(raw, OWN, opts);
    };
    const link = "https://docs.example.test/bang-diem";
    expect(norm("group-link")).toMatchObject({ text: `Bảng điểm mẫu ${link}`, attachments: [{ kind: "link", refId: "70000007", url: link, name: "Bảng điểm mẫu" }] });
    expect(card({ title: `Linglot ơi link lớp B1.7 đây ${link} nhé` })?.text).toBe(`Linglot ơi link lớp B1.7 đây ${link} nhé`);
    expect(card({ title: "" })?.text).toBe(link);
    expect(card({ action: "recommened.user", title: "Cô Lan" })?.text).toBeUndefined();

    const raw = fixture<Card>("group-link");
    Object.assign(raw.data, { msgType: "webchat", content: "đây là link của B1.7", quote: { ownerId: "9002002", globalMsgId: 70000001, cliMsgId: 1, cliMsgType: 38, msg: "", ts: 1766019000000, attach: JSON.stringify({ title: "Bảng B1.7", href: link }) } });
    expect(normalizeZca(raw, OWN, opts)?.quote?.text).toBe(`Bảng B1.7 ${link}`);
  });

  it("marks the account's own message fromSelf instead of dropping it", () => {
    const e = norm("group-own-echo");
    expect(e?.fromSelf).toBe(true);
    expect(e?.senderId).toBe(OWN);
    expect(e?.text).toBe("Lịch tuần này đã gửi");
    expect(e?.ref.msgId).toBe("70000010");
  });

  it("takes a line Zalo writes for the account, as about a note it pinned, for nothing anybody typed; a sticker is somebody at the account", () => {
    const raw = fixture<{ isSelf: boolean; data: Record<string, unknown> }>("group-own-echo");
    const line = (msgType: string, o: { own?: boolean; content?: unknown } = {}) =>
      normalizeZca({ ...raw, isSelf: o.own !== false, data: { ...raw.data, msgType, uidFrom: o.own === false ? "9002002" : OWN, content: o.content ?? { title: "Ghi chú mới", params: "{}" } } }, OWN, opts);
    expect(line("chat.ecard")).toBeNull();
    expect(line("chat.sticker")).toMatchObject({ fromSelf: true });
    expect(line("chat.unheard-of", { content: "Chào cả nhà" })).toMatchObject({ fromSelf: true, text: "Chào cả nhà" });
    expect(line("chat.ecard", { own: false })).toMatchObject({ kind: "message", senderId: "9002002" });
  });

  it("returns null for shapes it does not know", () => {
    expect(normalizeZca(null, OWN, opts)).toBeNull();
    expect(normalizeZca({ hello: 1 }, OWN, opts)).toBeNull();
    expect(normalizeZca({ type: 0, data: { content: 5 } }, OWN, opts)).toBeNull();
  });
});

describe("normalizeZca: reactions", () => {
  it("maps a like on our message; targetMsgId is the same id a SentRef carries", () => {
    const e = norm("reaction-like-on-own");
    expect(e?.kind).toBe("reaction");
    expect(e?.reaction).toEqual({ emoji: "👍", targetMsgId: "70000010" });
    expect(e?.threadKind).toBe("group");
    expect(e?.senderId).toBe("9002002");
    expect(e?.msgId).toBe("70000011");
  });

  it("maps a heart in a direct chat", () => {
    const e = norm("reaction-heart-unknown");
    expect(e?.reaction).toEqual({ emoji: "❤", targetMsgId: "70000001" });
    expect(e?.threadKind).toBe("user");
    expect(e?.threadId).toBe("9001001");
  });

  it("passes an unknown icon through and marks our own reactions fromSelf", () => {
    const raw = fixture<{ data: { content: { rIcon: string } }; isSelf: boolean }>("reaction-heart-unknown");
    raw.data.content.rIcon = ":>";
    raw.isSelf = true;
    const e = normalizeZca(raw, OWN, opts);
    expect(e?.reaction?.emoji).toBe(":>");
    expect(e?.fromSelf).toBe(true);
  });
});

describe("normalizeZca: group events", () => {
  it("renamed", () => {
    const e = norm("group-event-rename");
    expect(e).toMatchObject({ kind: "group", threadId: "5500100", threadKind: "group", groupEvent: { type: "renamed", name: "Lớp A1 - Khóa mới" } });
  });

  it("the bot added to a group: for him the group begins now", () => {
    const e = norm("group-event-join-self");
    expect(e?.groupEvent).toEqual({ type: "created", name: "Nhóm thử nghiệm mới", memberIds: ["9000000", "9004004"] });
    expect(e?.senderId).toBe("9002002");
  });

  it("a member leaving is member_left", () => {
    expect(norm("group-event-leave")?.groupEvent).toEqual({ type: "member_left", name: "Lớp A1", memberIds: ["9003003"] });
  });

  it("the bot removed is self_removed", () => {
    expect(norm("group-event-remove-self")?.groupEvent).toMatchObject({ type: "self_removed", memberIds: ["9000000"] });
  });

  it("gives each event a stable id so a replay is recognised as the same event", () => {
    expect(norm("group-event-leave")?.msgId).toBe(norm("group-event-leave")?.msgId);
    expect(norm("group-event-leave")?.msgId).not.toBe(norm("group-event-remove-self")?.msgId);
  });

  it("ignores group events the platform does not use", () => {
    expect(norm("group-event-pin-ignored")).toBeNull();
  });
});
