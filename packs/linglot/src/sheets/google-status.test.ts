import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GoogleAuth, SHEETS_SCOPE } from "./google-auth.js";
import { GoogleKey } from "./google-status.js";

const EMAIL = "vinh@vi-du.iam.gserviceaccount.com";
const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("the state of the Google key", () => {
  it("is missing, unreadable, refused or working, with the address to share a file with and never the key", async () => {
    let json: string | undefined;
    let status = 200;
    let asked = 0;
    let now = 1_000_000;
    const fetch = (() => (asked++, Promise.resolve(new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }), { status })))) as unknown as typeof globalThis.fetch;
    const key = new GoogleKey({ auth: new GoogleAuth({ serviceAccountJson: () => Promise.resolve(json), fetch, now: () => now, scope: SHEETS_SCOPE }), now: () => now });
    expect(await key.status()).toEqual({ state: "missing" });
    json = "{ hỏng";
    expect(await key.status()).toEqual({ state: "unreadable" });
    expect(asked).toBe(0);

    json = JSON.stringify({ client_email: EMAIL, private_key: privateKey });
    status = 400;
    const refused = await key.status();
    expect(refused).toMatchObject({ state: "failing", email: EMAIL });
    expect(JSON.stringify(refused)).not.toContain("PRIVATE KEY");
    status = 200;
    now += 61_000;
    expect(await key.status()).toEqual({ state: "ok", email: EMAIL });
    await key.status();
    expect(asked).toBe(2); // the answer is kept, Google is not asked at every page
    expect(key.email()).toBe(EMAIL);
  });
});
