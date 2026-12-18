import type { Clock } from "@linglot/core";
import type { AdminDeps, AdminLog } from "./deps.js";
import type { Safe } from "./html.js";
import type { SignInLimit } from "@linglot/core";

export type PageResult = {
  status?: number;
  titleVi?: string;
  body?: Safe;
  /** Reload every 5 s (the Zalo QR). */
  refresh?: boolean;
  redirect?: string;
  /** Sends this file as a download (`Content-Disposition: attachment`) instead of a page. */
  file?: { path: string; name: string; type: string };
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
  /** Queues a message shown on the next page that is rendered. */
  flash(textVi: string, error?: boolean): void;
};

export type Page = {
  titleVi: string;
  get?(ctx: PageCtx): Promise<PageResult> | PageResult;
  post?(ctx: PageCtx): Promise<PageResult> | PageResult;
};

export const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
