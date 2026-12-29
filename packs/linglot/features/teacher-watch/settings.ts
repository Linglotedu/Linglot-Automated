import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/** When teachers are reminded. Every value may be overridden per class. */
export const watchSettingsSchema = z.object({
  /** Minutes before the lesson when the teachers are told that no lesson link was posted; a link after it is late (T−5). */
  linkAlertBeforeMin: z.number().int().min(0).max(180),
  /** BS-11: how long before a lesson the teacher is reminded of it; for how many first lessons of a new student or class (0: none); `every`: of the other lessons too. */
  beforeLesson: z.object({ min: z.number().int().min(5).max(120), first: z.number().int().min(0).max(10), every: z.boolean() }),
  /** Minutes after the lesson ends when the teachers are asked for the lesson report. */
  reportNudgeAfterMin: z.number().int().min(1).max(1440),
  /** Minutes after the lesson ends when a missing report becomes a fact for the management (pay). */
  reportLateAfterMin: z.number().int().min(1).max(1440),
  /** Minutes after a report without a recording link before it is called missing: the link often follows in its own message. */
  recordingWaitMin: z.number().int().min(1).max(120),
  /** When the teachers are asked to finish marking the week's work. */
  markingAt: z.object({ weekday: zWeekday, at: zTime }),
  /** When the class file is checked for the previous day's report and attendance. */
  sheetCheckAt: zTime,
  /** Minutes without a heart or a reply before "đã nhận được tin nhắn chưa ạ?". */
  seenAfterMin: z.number().int().min(5).max(1440),
  /** Minutes after the request when work still undone is asked for again. */
  remindAfterMin: z.number().int().min(10).max(2880),
  /** Minutes after that reminder when the operations group is told. */
  escalateAfterMin: z.number().int().min(10).max(2880),
  /** The Zalo id of whoever is asked, and tagged, for the class's work in its main teacher's place, by every feature; "": the main teacher. Set for one class. */
  asked: z.string().max(60),
  /** Nothing is repeated to teachers from here… */
  quietFrom: zTime,
  /** …until here. */
  quietUntil: zTime,
});

export type WatchSettings = z.infer<typeof watchSettingsSchema>;

export const WATCH_DEFAULTS: WatchSettings = {
  linkAlertBeforeMin: 5,
  beforeLesson: { min: 15, first: 0, every: false },
  reportNudgeAfterMin: 60,
  reportLateAfterMin: 180,
  recordingWaitMin: 5,
  markingAt: { weekday: 6, at: "21:30" },
  sheetCheckAt: "08:00",
  seenAfterMin: 60,
  remindAfterMin: 480,
  escalateAfterMin: 120,
  asked: "",
  quietFrom: "22:30",
  quietUntil: "07:00",
};
