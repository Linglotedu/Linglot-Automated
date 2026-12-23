import type { FeatureCtx, JobDef } from "@linglot/core";
import { askMissing, fromBooks } from "./ask.js";
import { answerNoKey } from "./no-key.js";
import type { Ctx } from "./engine.js";
import { filesTick } from "./files.js";
import { libraryTick } from "./library.js";

export const answerKeysJobs: JobDef[] = [
  {
    // Every minute: pages set without a key that no kept book answers, and classes whose book nobody named, are asked for in the class's teacher group, once
    // each; a request whose keys came is closed.
    id: "ask",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      await answerNoKey(c as Ctx);
      askMissing(c as Ctx, await fromBooks(c as Ctx));
    },
  },
  {
    // Every minute: keys sent as a file or as several photos are read a few pages at a time, then put to the sender once.
    id: "files",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return filesTick(c as Ctx);
    },
  },
  {
    // Every minute: a book sent to be kept is drawn page by page and its page numbers are read, then its sender is told.
    id: "library",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return libraryTick(c as Ctx);
    },
  },
];
