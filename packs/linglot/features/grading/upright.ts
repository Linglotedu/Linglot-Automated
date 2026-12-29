import { aiIsAway } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { level } from "../../src/media/level.js";
import { isTyped, lieOf, turnPage, type Page, type TopSide } from "../../src/media/pages.js";
import { FEATURE_ID, type Ctx } from "./engine.js";
import { isFlat } from "./flat.js";

const TURN_PROMPT = "page-turn";

/** The page turned one way or another, whichever stands upright. A model shown both says so far more surely than it names a side. */
async function better(ctx: Ctx, page: Page, ...ways: [TopSide, ...TopSide[]]): Promise<Page> {
  const all: Page[] = [];
  for (const way of ways) all.push(await turnPage(page, way));
  const first = all[0] as Page;
  try {
    const got = await ctx.ai.classify(all.map((_, i) => String(i + 1)), { images: all.map((p) => p.path), system: "Ảnh nào đúng chiều? / Which picture is the right way up?" }, { tier: "look", feature: FEATURE_ID, prompt: TURN_PROMPT, effort: "none", maxTokens: 128 });
    return all[Number(got.choice) - 1] ?? first;
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "which way up a page is was not told; the usual turn is taken");
    return first;
  }
}

/**
 * The page the right way up, before it is read: one that lies on its side is turned, and one that may is looked at each way. Then its lines are
 * laid level, so that a page from an exercise book photographed from the side is read and marked straight too.
 */
export async function upright(ctx: Ctx, page: Page): Promise<Page> {
  if (isTyped(page) || isFlat(page)) return page;
  const lie = await lieOf(page).catch(() => "upright" as const);
  const up = lie === "upright" ? page : await (lie === "side" ? better(ctx, page, "left", "right") : better(ctx, page, "top", "left", "right"));
  return level(up).catch((err: unknown) => {
    ctx.log.warn({ err: msgOf(err) }, "the lines of a page could not be laid level; it is read as it was sent");
    return up;
  });
}

/** The same for a page its reader calls upside down: turned over only when that really is better. */
export const turnedOver = (ctx: Ctx, page: Page): Promise<Page> => better(ctx, page, "bottom", "top");

/** What `read` finds on a picture that is put the right way up first; read again when it says the picture is upside down. */
export async function standing<T extends { top: TopSide }>(ctx: Ctx, sent: Page, read: (path: string) => Promise<T>): Promise<{ page: Page; got: T }> {
  const page = await upright(ctx, sent);
  const got = await read(page.path);
  const over = got.top === "bottom" && !isTyped(page) ? await turnedOver(ctx, page) : page;
  return over.path === page.path ? { page, got } : { page: over, got: await read(over.path) };
}
