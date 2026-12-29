import { AsyncLocalStorage } from "node:async_hooks";

const inside = new AsyncLocalStorage<true>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Work that holds a page as a bitmap: one such job after the other, whoever asks. Two pieces are marked at the same time and the server has
 * little memory, so only the waiting for the model overlaps. A job that another one starts is part of it. Never for work that waits for
 * anything but this machine.
 */
export const bitmapWork =
  <A extends unknown[], T>(work: (...a: A) => Promise<T>): ((...a: A) => Promise<T>) =>
  (...a) => {
    if (inside.getStore() === true) return work(...a);
    const mine = last.then(() => inside.run(true, () => work(...a)));
    last = mine.catch(() => undefined);
    return mine;
  };
