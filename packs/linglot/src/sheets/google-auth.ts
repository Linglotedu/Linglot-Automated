import { createSign } from "node:crypto";

/** The source cannot be used yet (no key, no link for the class). Not a failure: the caller reports it and does nothing. */
export class RosterNotConfigured extends Error {
  /** `unreadable`: there is a key, and it is not a service account's. */
  constructor(readonly messageVi: string, readonly messageEn: string, readonly unreadable = false) {
    super(messageVi);
    this.name = "RosterNotConfigured";
  }
}

/** Read-only access (the roster import). */
export const SHEETS_READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
/** Read and write access (the class sheets service). */
export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const REFRESH_MARGIN_MS = 60_000;

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

const b64url = (b: Buffer | string): string => Buffer.from(b).toString("base64url");

type GoogleAuthOptions = {
  /** The service-account JSON (secret `GOOGLE_SA_JSON`); undefined when it is not set. */
  serviceAccountJson: () => Promise<string | undefined>;
  fetch: typeof fetch;
  now: () => number;
  scope: string;
};

/**
 * A Google access token for a service account: a JWT signed with RS256 and exchanged for a token, which is kept until
 * 60 s before it expires. A missing or unreadable key throws `RosterNotConfigured`.
 */
export class GoogleAuth {
  private cached: { value: string; expiresAt: number; email: string } | undefined;

  constructor(private readonly o: GoogleAuthOptions) {}

  /** Throws `RosterNotConfigured` when the key is missing or unreadable; no network. */
  async check(): Promise<void> {
    await this.account();
  }

  /** The service account's address: who a class file is shared with. No network; throws like `check`. */
  async email(): Promise<string> {
    return (await this.account()).client_email;
  }

  private async account(): Promise<ServiceAccount> {
    const raw = await this.o.serviceAccountJson();
    if (raw === undefined || raw.trim() === "") throw new RosterNotConfigured("Chưa cấu hình khóa Google (GOOGLE_SA_JSON), nên chưa nhập được danh sách lớp.", "No Google key (GOOGLE_SA_JSON) is set up yet, so class lists cannot be imported.");
    try {
      const sa = JSON.parse(raw) as Partial<ServiceAccount>;
      if (typeof sa.client_email === "string" && typeof sa.private_key === "string") return sa as ServiceAccount;
    } catch {
      // falls through to the message below
    }
    throw new RosterNotConfigured("Khóa Google (GOOGLE_SA_JSON) không đọc được; cần dán lại tệp khóa tài khoản dịch vụ.", "The Google key (GOOGLE_SA_JSON) cannot be read; paste the service-account key file again.", true);
  }

  async token(): Promise<string> {
    const sa = await this.account();
    const now = this.o.now();
    if (this.cached && this.cached.email === sa.client_email && this.cached.expiresAt - REFRESH_MARGIN_MS > now) return this.cached.value;
    const aud = sa.token_uri ?? DEFAULT_TOKEN_URI;
    const iat = Math.floor(now / 1000);
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: this.o.scope, aud, iat, exp: iat + 3600 }));
    const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key).toString("base64url");
    const res = await this.o.fetch(aud, {
      signal: AbortSignal.timeout(20_000),
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${signature}` }).toString(),
    });
    if (!res.ok) throw new Error(`Google từ chối khóa tài khoản dịch vụ (mã ${res.status})`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (typeof body.access_token !== "string") throw new Error("Google không trả về mã truy cập");
    this.cached = { value: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000, email: sa.client_email };
    return body.access_token;
  }
}
