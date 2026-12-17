import type { z } from "zod";

export type Tier = "fast" | "vision" | "writer";

export type AiInput = { text?: string; images?: string[]; system?: string };

export type AiCallOpts = { tier: Tier; feature: string; prompt: string; essential?: boolean };

export interface AiClient {
  extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T>;
  write(input: AiInput, o: AiCallOpts): Promise<string>;
  classify<K extends string>(options: K[], input: AiInput, o: AiCallOpts): Promise<{ choice: K; confidence: number }>;
}
