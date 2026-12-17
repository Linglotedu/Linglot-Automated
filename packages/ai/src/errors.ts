/** A non-essential call was refused because the daily or monthly budget is used up. */
export class AiBudgetError extends Error {
  constructor(
    readonly period: "day" | "month",
    readonly spentUsd: number,
    readonly capUsd: number,
  ) {
    super(`AI budget for the ${period} is used up (${spentUsd.toFixed(2)} of ${capUsd.toFixed(2)} USD)`);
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

/** No provider could answer: none is ready for the tier, or every ready one failed. */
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
