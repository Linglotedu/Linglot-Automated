/** Thrown for a request the Zalo channel does not support yet (images and files arrive in Phase 3). */
export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`${what} is not supported by the Zalo channel yet`);
    this.name = "NotSupportedError";
  }
}
