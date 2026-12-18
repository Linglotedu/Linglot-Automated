import { z } from "zod";

/** A Linglot class code: level A1-C2 plus a number ("B1.10"), or an IELTS class ("IE9"). Always upper case. */
export const CLASS_ID_PATTERN = /^(?:[ABC][12]\.\d+|IE\d+)$/;

export const zClassId = z.string().regex(CLASS_ID_PATTERN, "Mã lớp không hợp lệ (ví dụ B1.10 hoặc IE9)");

export type ClassId = z.infer<typeof zClassId>;
