/** Thrown for a request the Zalo channel does not support yet (files; pictures are sent). */
export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`${what} is not supported by the Zalo channel yet`);
    this.name = "NotSupportedError";
  }
}
