import { describe, expect, it } from "vitest";
import { hostSaid } from "./said.js";

/** Put together here: nothing that looks like a key stands in the code. */
const KEY = ["sk", "or", "v1", "0a1b2c3d".repeat(8)].join("-");
const SENT = {
  messages: [
    { role: "system", content: "You read a page of homework. Return only the JSON object the schema asks for.\nLớp B2.2 có Đỗ Đức Minh và Le An." },
    { role: "user", content: [{ type: "text", text: "Bài của Le An đây ạ.\nMy best friend is called Tom and we play chess on Sunday." }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } }] },
  ],
};
const error = (message: string, more: object = {}): string => hostSaid(JSON.stringify({ error: { message, code: 404, ...more } }), "error", SENT, KEY);

describe("what a host sent back, for the log", () => {
  it("keeps the host's own words", () => {
    expect(error("No endpoints found that support image input")).toBe('{"error":{"message":"No endpoints found that support image input","code":404}}');
    expect(error("Provider returned error", { metadata: { provider_name: "Some Host", raw: '{"error":{"message":"temperature is not supported with this model"}}' } })).toContain("temperature is not supported with this model");
    expect(error("No endpoints found matching your data policy. Configure: https://openrouter.ai/settings/privacy")).toContain("matching your data policy. Configure: https://openrouter.ai/settings/privacy");
    expect(hostSaid("<html>\n<head><title>502 Bad Gateway</title></head>\n</html>", "reply", SENT)).toBe("<html> <head><title>502 Bad Gateway</title></head> </html>");
    expect(hostSaid('{"message":"Model is loading, try again"}', "reply", SENT)).toBe('{"message":"Model is loading, try again"}');
  });

  it("never shows a key, an account or a link with something in it", () => {
    for (const secret of [KEY, "Bearer abc.def", "user_2xY7abCDef8GhiJKlmno", "someone@example.com", "3f2a9c1e-77aa-4c1d-9b1e-0a1b2c3d4e5f", "9000000000000000017", `AIza${"Sy0b1C2d3E".repeat(3)}`]) {
      const said = error(`Incorrect API key provided: ${secret}`);
      expect(said, secret).not.toContain(secret.replace("Bearer ", ""));
      expect(said, secret).toContain("key provided");
    }
    expect(error("see https://host.test/x?token=abc")).not.toContain("token");
  });

  it("takes out what it brought back of ours: names, chats, a child's own English", () => {
    for (const [message, gone] of [
      ["invalid content: Bài của Le An đây ạ.", ["Bài", "Le", "An"]],
      ["invalid content: B\\u00e0i c\\u1ee7a Le An", ["Bài", "của", "An"]],
      ["cannot read 'My best friend is called Tom and we play'", ["friend", "Tom", "called"]],
      ["unknown name Minh", ["Minh"]],
    ] as const) {
      const said = error(message);
      for (const word of gone) expect(said, message).not.toMatch(new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, "u"));
      expect(said).toMatch(/invalid content|cannot read|unknown name/u);
    }
  });

  it("shows only the shape of what a model wrote", () => {
    const reply = JSON.stringify({ id: "gen-1", provider: "Some Host", model: "maker/model-5-20261217", choices: [{ finish_reason: "length", message: { role: "assistant", content: null, reasoning: "The pupil Hoa wrote 7 of 9 right" } }] });
    const said = hostSaid(reply, "reply", SENT);
    expect(said).toContain('"provider":"Some Host","model":"maker/model-5-20261217","choices":[{"finish_reason":"length"');
    expect(said).not.toMatch(/Hoa|pupil|7 of 9/u);
    expect(hostSaid('{"choices":[{"message":{"content":""}}]}', "reply", SENT)).toBe('{"choices":[{"message":{"content":""}}]}');
    // Broken off in the middle of a value.
    expect(hostSaid('{"choices":[{"message":{"content":"Hoa wrote', "reply", SENT)).toBe('{"choices":[{"message":{"content":"…"');
    expect(hostSaid('Here is it for Hoa:\n```json\n{"rows": [{"name": "Hoa", "correct": 18}], "Hoa": true}', "answer", SENT)).toBe('… is it for …: ```json {"rows": [{"name": "…", "correct": 00}], "…": true}');
  });

  it("is short, and says when there was nothing", () => {
    expect(error("x ".repeat(400)).length).toBeLessThanOrEqual(301);
    expect(hostSaid("", "reply", SENT)).toBe("(nothing)");
    expect(hostSaid("\n\n \n", "reply", SENT)).toBe("(4 blanks)");
  });
});
