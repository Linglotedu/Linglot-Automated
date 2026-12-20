import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/** A weekday (1 = Monday … 7 = Sunday) and a time of day, Vietnam time, in the week before the one planned. */
const dayTime = z.object({ weekday: zWeekday, at: zTime });

export const weeklyPlanSettingsSchema = z.object({
  /** The new week is copied into the class's file and the teachers are told (Sunday 08:00). */
  copyAt: dayTime,
  /** The teachers post the plan in the main group before this time of that day; also the last moment to copy the week. */
  postBefore: zTime,
  /** How often the KẾ HOẠCH tab of a class is read. */
  readEveryMinutes: z.number().int().min(1).max(120),
  /** Questions about the file are asked between these times only. */
  askFrom: zTime,
  askUntil: zTime,
  /** A lesson moved by more than this many hours is asked about. */
  oddHours: z.number().min(0.5).max(24),
  /** Mistakes are looked for in this many past weeks of the file, and in what comes after. */
  checkWeeksBack: z.number().int().min(0).max(30),
  /** Pictures of one class and week that are read at most to find the posted plan. */
  pictureReads: z.number().int().min(0).max(10),
  /** The time of the Saturday that closes the week's homework. */
  saturdayDeadline: zTime,
  /** Days the teachers are asked whether the class is off: "dd/mm" every year or "dd/mm/yyyy" once, for `days` days. */
  holidays: z.array(z.object({ name: z.string().min(1), from: z.string().regex(/^\d{2}\/\d{2}(?:\/\d{4})?$/u), days: z.number().int().min(1).max(30) })),
});

export type WeeklyPlanSettings = z.infer<typeof weeklyPlanSettingsSchema>;

export const WEEKLY_PLAN_DEFAULTS: WeeklyPlanSettings = {
  copyAt: { weekday: 7, at: "08:00" },
  postBefore: "13:30",
  readEveryMinutes: 10,
  askFrom: "07:00",
  askUntil: "22:30",
  oddHours: 2,
  checkWeeksBack: 4,
  pictureReads: 3,
  saturdayDeadline: "23:59",
  holidays: [
    { name: "Tết Dương lịch", from: "01/01", days: 1 },
    { name: "Tết Nguyên đán", from: "04/02/2027", days: 8 },
    { name: "Giỗ Tổ Hùng Vương", from: "16/04/2027", days: 1 },
    { name: "Tết Nguyên đán", from: "24/01/2028", days: 8 },
    { name: "Giỗ Tổ Hùng Vương", from: "04/04/2028", days: 1 },
    { name: "lễ 30/4 và 1/5", from: "30/04", days: 2 },
    { name: "Quốc khánh", from: "02/09", days: 1 },
  ],
};
