import type { TopSide } from "../../src/media/pages.js";
import { liesOnItsSide, turnPage, type Page } from "../../src/media/pages.js";
import { FEATURE_ID, msgOf, type Ctx } from "./engine.js";

const TURN_PROMPT = "page-turn";

/** The page turned one way or the other, whichever stands upright. A model shown both says so far more surely than it names a side. */
async function better(ctx: Ctx, page: Page, one: TopSide, two: TopSide): Promise<Page> {
  const both = [await turnPage(page, one), await turnPage(page, two)] as const;
  try {
    const got = await ctx.ai.classify(["1", "2"], { images: both.map((p) => p.path), system: "Ảnh nào đúng chiều? / Which picture is the right way up?" }, { tier: "vision", feature: FEATURE_ID, prompt: TURN_PROMPT });
    return got.choice === "2" ? both[1] : both[0];
  } catch (err) {
    if (err instanceof Error && err.name === "AiBudgetError") throw err;
    ctx.log.warn({ err: msgOf(err) }, "which way up a page is was not told; the usual turn is taken");
    return both[0];
  }
}

/** The page the right way up, before it is read: one that lies on its side is turned. */
export const upright = async (ctx: Ctx, page: Page): Promise<Page> => ((await liesOnItsSide(page).catch(() => false)) ? better(ctx, page, "left", "right") : page);

/** The same for a page its reader calls upside down: turned over only when that really is better. */
export const turnedOver = (ctx: Ctx, page: Page): Promise<Page> => better(ctx, page, "bottom", "top");
