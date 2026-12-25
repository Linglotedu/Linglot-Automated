/**
 * A call was refused because a budget is used up: the day cap (essential calls pass it), the month cap, or the calling
 * feature's share of the month (`ai.featureMonthlyUsd`; `feature` names it).
 */
export class AiBudgetError extends Error {
  constructor(
    readonly period: "day" | "month" | "feature",
    readonly spentUsd: number,
    readonly capUsd: number,
    readonly feature?: string,
  ) {
    super(
      period === "feature"
        ? `AI budget share of "${feature ?? "?"}" for the month is used up (${spentUsd.toFixed(2)} of ${capUsd.toFixed(2)} USD)`
        : `AI budget for the ${period} is used up (${spentUsd.toFixed(2)} of ${capUsd.toFixed(2)} USD)`,
    );
    this.name = "AiBudgetError";
  }
}

/** The model answered, but never with JSON that fits the schema (after one retry). */
export class AiSchemaError extends Error {
  constructor(
    readonly feature: string,
    readonly detail: string,
  ) {
    super(`AI answer for "${feature}" did not match the schema: ${detail}`);
    this.name = "AiSchemaError";
  }
}

/** No provider could answer: none is ready for the tier, or every ready one failed; `away` when none could even be asked (`aiIsAway`). */
export class AiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiUnavailableError";
  }
}

/** The prompt file asked for does not exist or its id is not valid. */
export class AiPromptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiPromptError";
  }
}
