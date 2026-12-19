import type { Clock } from "@linglot/core";
import type { AdminDeps, AdminLog } from "./deps.js";
import type { Safe } from "./html.js";
import type { SignInLimit } from "@linglot/core";
import type { T, UiLang } from "./i18n.js";
import type { LoginLimit, PasswordStore } from "./password.js";

export type PageResult = {
  status?: number;
  title?: T;
  body?: Safe;
  /** Reload every 5 s (the Zalo QR). */
  refresh?: boolean;
  redirect?: string;
  /** Sends this file as a download (`Content-Disposition: attachment`) instead of a page. */
  /** `onEnd(true)` once every byte was handed to the browser; `onEnd(false)` when the download was cut. */
  file?: { path: string; name: string; type: string; onEnd?: (complete: boolean) => void };
  /** `Set-Cookie` values to send with the answer (a new session after a password change). */
  cookies?: string[];
};

/** The dashboard password as the pages see it. */
export type PageAuth = {
  passwords: PasswordStore;
  limit: LoginLimit;
  /** The address the request came from (the sign-in limit counts per address). */
  address: string;
  /** A fresh session for this browser (its cookie and its CSRF cookie), keyed to the password stored now. */
  sessionCookies(): string[];
};

export type PageCtx = {
  deps: AdminDeps;
  clock: Clock;
  log: AdminLog;
  csrf: string;
  query: URLSearchParams;
  form: URLSearchParams;
  /** The fresh sign-in limit (`data/zalo/sign-ins.json`, shared with the channel, which records each sign-in). */
  signIn: SignInLimit;
  /** What this browser chose with the language switch (cookie), Song ngữ by default. */
  lang: UiLang;
  /** A catalogue text as HTML in the page's language. */
  t: (text: T) => Safe;
  /** `t` for a catalogue sentence that marks a bold part with `*…*`. */
  tb: (text: T) => Safe;
  /** A catalogue sentence with its `VALUE` slot filled by `value` in bold (data is never parsed). */
  tw: (text: T, value: T) => Safe;
  /** A catalogue text as plain text (attributes, options), in the page's language. */
  p: (text: T) => string;
  auth: PageAuth;
  /** Queues a message shown on the next page that is rendered. */
  flash(text: T, error?: boolean): void;
};

export type Page = {
  title: T;
  get?(ctx: PageCtx): Promise<PageResult> | PageResult;
  post?(ctx: PageCtx): Promise<PageResult> | PageResult;
};

export const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
