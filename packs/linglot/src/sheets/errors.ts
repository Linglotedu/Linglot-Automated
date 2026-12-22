import { RosterNotConfigured } from "./google-auth.js";

/** Why a class's file could not be read. `no-access`: not shared with the bot's account; `not-found`: the link opens no file. */
type SheetErrorKind = "no-access" | "not-found" | "no-tab" | "failing";

export class SheetError extends Error {
  constructor(readonly kind: SheetErrorKind, message: string) {
    super(message);
    this.name = "SheetError";
  }
}

/** The error for a refused request, by Google's status code. */
export const refusedWith = (status: number, message: string): SheetError => new SheetError(status === 401 || status === 403 ? "no-access" : status === 404 ? "not-found" : "failing", message);

export type SheetTrouble = SheetErrorKind | "no-key";
export const troubleOf = (err: unknown): SheetTrouble => (err instanceof RosterNotConfigured ? "no-key" : err instanceof SheetError ? err.kind : "failing");
