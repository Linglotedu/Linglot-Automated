import nodemailer from "nodemailer";
import type { PlatformLog } from "../features/feature.js";
import { pickText, type LangMode } from "../i18n/lang.js";

export type AlertLevel = "info" | "warn" | "critical";
/** `titleEn`/`detailEn` are the English words; an alert written without them shows its Vietnamese in every language. */
export type Alert = { level: AlertLevel; key: string; titleVi: string; detailVi: string; titleEn?: string; detailEn?: string; at: Date };

/**
 * Where an alert can go. `minLevel` is the lowest level this sink gets immediately (critical goes to every sink).
 * `send` resolves "skipped" when the sink is not configured, and rejects when delivery failed.
 */
export interface AlertSink {
  name: string;
  minLevel: "warn" | "critical";
  send(a: Alert): Promise<"sent" | "skipped">;
  status(): Promise<"ok" | "not configured">;
}

export type GetSecret = (name: string) => Promise<string | undefined>;

const ICON: Record<AlertLevel, string> = { critical: "🔴", warn: "🟠", info: "🔵" };
const TIMEOUT_MS = 10_000;

/** The alert as Telegram shows it, in `mode` (the control room's language): `vi+en` gives the Vietnamese, a blank line, the English. */
export function formatAlertText(a: Alert, mode: LangMode = "vi+en"): string {
  const en = a.titleEn !== undefined && a.titleEn !== "" ? `${a.titleEn}\n${a.detailEn ?? ""}` : undefined;
  const whole = `${ICON[a.level]} ${pickText(`${a.titleVi}\n${a.detailVi}`, en, mode)}`;
  if (whole.length <= TELEGRAM_MAX) return whole;
  // Too long for one Telegram message: the first language stays whole as far as it fits, the rest is cut.
  // Cut at a code point boundary: half an emoji (a lone surrogate) would make Telegram refuse the whole message.
  let cut = whole.slice(0, TELEGRAM_MAX - 1);
  if (/[\uD800-\uDBFF]$/u.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** Telegram refuses a message over 4096 characters; keep a margin. */
export const TELEGRAM_MAX = 4000;

/** The subject and body of an alert e-mail in `mode`. */
export function formatAlertMail(a: Alert, mode: LangMode = "vi+en"): { subject: string; text: string } {
  const hasEn = a.titleEn !== undefined && a.titleEn !== "";
  const subject = pickText(a.titleVi, hasEn ? a.titleEn : undefined, mode).replace(LANG_GAP, " / ");
  return { subject: `[Linglot] ${subject}`, text: pickText(a.detailVi, hasEn ? a.detailEn : undefined, mode) };
}
const LANG_GAP = /\n\n/u;

const nonEmpty = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== "" ? v.trim() : undefined);

export class TelegramSink implements AlertSink {
  readonly name = "telegram";
  readonly minLevel = "warn" as const;
  private warned = false;

  /** `lang` is the control room's language (setting `language.control`), read for every alert; default bilingual. */
  constructor(private readonly o: { getSecret: GetSecret; fetchImpl?: typeof fetch; log?: PlatformLog; lang?: () => LangMode }) {}

  private async creds(): Promise<{ token: string; chatId: string } | undefined> {
    const token = nonEmpty(await this.o.getSecret("TELEGRAM_BOT_TOKEN"));
    const chatId = nonEmpty(await this.o.getSecret("TELEGRAM_CHAT_ID"));
    return token && chatId ? { token, chatId } : undefined;
  }

  async status(): Promise<"ok" | "not configured"> {
    return (await this.creds()) ? "ok" : "not configured";
  }

  async send(a: Alert): Promise<"sent" | "skipped"> {
    const c = await this.creds();
    if (!c) {
      if (!this.warned) {
        this.warned = true;
        this.o.log?.warn({ sink: this.name }, "alert sink not configured; alerts are skipped");
      }
      return "skipped";
    }
    const f = this.o.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(`https://api.telegram.org/bot${c.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: c.chatId, text: formatAlertText(a, this.o.lang?.() ?? "vi+en") }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      // The error text could carry the request URL, which contains the token.
      const name = err instanceof Error ? err.name : "Error";
      throw new Error(`Telegram request failed (${name})`);
    }
    if (!res.ok) throw new Error(`Telegram answered HTTP ${res.status}`);
    return "sent";
  }
}

export type MailTransport = {
  sendMail(m: { from: string; to: string[]; subject: string; text: string; attachments?: { filename: string; path: string }[] }): Promise<unknown>;
};

export class EmailSink implements AlertSink {
  readonly name = "email";
  readonly minLevel = "critical" as const;
  private warned = false;
  private cached?: { url: string; transport: MailTransport };

  constructor(
    private readonly o: {
      getSecret: GetSecret;
      /** The recipients, read at send time (setting `alerts.emailTo`). */
      getRecipients: () => string[];
      transportFactory?: (smtpUrl: string) => MailTransport;
      log?: PlatformLog;
      /** The control room's language (setting `language.control`); default bilingual. */
      lang?: () => LangMode;
    },
  ) {}

  private async config(): Promise<{ url: string; from: string; to: string[] } | undefined> {
    const url = nonEmpty(await this.o.getSecret("SMTP_URL"));
    const to = this.o.getRecipients().filter((x) => x.trim() !== "");
    if (!url || to.length === 0) return undefined;
    let user: string;
    try {
      user = decodeURIComponent(new URL(url).username);
    } catch {
      return undefined;
    }
    return user ? { url, from: user, to } : undefined;
  }

  async status(): Promise<"ok" | "not configured"> {
    return (await this.config()) ? "ok" : "not configured";
  }

  private transportFor(url: string): MailTransport {
    if (this.cached?.url === url) return this.cached.transport;
    const transport = this.o.transportFactory
      ? this.o.transportFactory(url)
      : (nodemailer.createTransport({ url, connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: 2 * TIMEOUT_MS }) as MailTransport);
    this.cached = { url, transport };
    return transport;
  }

  send(a: Alert): Promise<"sent" | "skipped"> {
    return this.deliver(formatAlertMail(a, this.o.lang?.() ?? "vi+en"));
  }

  /** E-mails a file (the admin page's support bundle) to the same recipients. "skipped" when e-mail is not set up. */
  sendFile(m: { subject: string; text: string; file: string; filename: string }): Promise<"sent" | "skipped"> {
    return this.deliver({ subject: m.subject, text: m.text, attachments: [{ filename: m.filename, path: m.file }] });
  }

  private async deliver(m: { subject: string; text: string; attachments?: { filename: string; path: string }[] }): Promise<"sent" | "skipped"> {
    const c = await this.config();
    if (!c) {
      if (!this.warned) {
        this.warned = true;
        this.o.log?.warn({ sink: this.name }, "alert sink not configured; alerts are skipped");
      }
      return "skipped";
    }
    try {
      await this.transportFor(c.url).sendMail({ from: c.from, to: c.to, ...m });
    } catch (err) {
      // SMTP errors can echo the connection URL, which holds the password.
      const code = err instanceof Error && "code" in err ? String((err as { code: unknown }).code) : "error";
      throw new Error(`E-mail send failed (${code})`);
    }
    return "sent";
  }
}
