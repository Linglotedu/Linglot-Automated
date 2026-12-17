import { z } from "zod";
import { defineAction, defineFeature, definePack, type PackDef } from "@linglot/core";

/**
 * The smallest pack there is: one feature ("echo", default mode shadow) with one action, "echo.ping", that
 * answers "pong" to "ping" or "bot ping". For tests of the platform and of the test bot itself.
 */
export const echoFeature = defineFeature({
  id: "echo",
  version: "1.0.0",
  title: { vi: "Phản hồi thử", en: "Echo" },
  source: [],
  defaultMode: "shadow",
  settings: { schema: z.object({}), defaults: {} },
  actions: [
    defineAction({
      id: "echo.ping",
      feature: "echo",
      args: z.object({}),
      permission: ["role:bql"],
      idempotencyKey: () => "ping",
      run: () => Promise.resolve({ messageVi: "pong" }),
    }),
  ],
  intents: [{ action: "echo.ping", feature: "echo", patterns: [/^(bot )?ping$/], args: () => ({}) }],
});

export const echoPack: PackDef<unknown> = definePack({ id: "echo-pack", migrations: [], services: () => ({}), features: [echoFeature] });
