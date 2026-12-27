import { z } from "zod";
import { zTime } from "@linglot/core";

/**
 * Results from K12 and the LINGLOT web page. Vinh cannot open either site, so he asks cô Hiền in the operations group at fixed
 * times and reads what she sends (pictures, a pasted table, a CSV file). Machine-wide.
 */
export const resultsImportSettingsSchema = z.object({
  /** Friday: K12 and the web page both. */
  fridayAt: zTime,
  /** Sunday: K12 again, after the week closes. */
  sundayAt: zTime,
  /** Monday: the web page, for the week that ended. */
  mondayAt: zTime,
  /** The Sunday hour after which a hand-in no longer counts for the week. */
  closesAt: zTime,
  /** Minutes between two reminders while nothing has arrived: never less than an hour (BS-8). */
  repeatMinutes: z.number().int().min(60).max(240),
  /** Minutes after the first ask when Vinh stops asking. */
  giveUpMinutes: z.number().int().min(10).max(600),
  /** Minutes after the first ask when the owner is told that nothing has arrived. */
  ownerAfterMinutes: z.number().int().min(1).max(600),
  /** How the asked person and the owner are named in the messages. */
  coordinatorName: z.string().min(1).max(40),
  ownerName: z.string().min(1).max(40),
  /** Their Zalo ids, to tag them in the group. Empty: nobody is tagged. Read-only on the page. */
  coordinatorId: z.string().max(60),
  ownerId: z.string().max(60),
  /** Limits on what is read in one message: pictures, a file's size, rows, characters of pasted text. */
  maxPictures: z.number().int().min(1).max(10),
  maxFileKb: z.number().int().min(10).max(5000),
  maxRows: z.number().int().min(20).max(1000),
  maxPasteChars: z.number().int().min(1000).max(100000),
});

export type ResultsImportSettings = z.infer<typeof resultsImportSettingsSchema>;

export const RESULTS_IMPORT_DEFAULTS: ResultsImportSettings = {
  fridayAt: "19:30",
  sundayAt: "20:00",
  mondayAt: "05:30",
  closesAt: "20:00",
  repeatMinutes: 60,
  giveUpMinutes: 120,
  ownerAfterMinutes: 60,
  coordinatorName: "cô Hiền",
  ownerName: "cô Hà",
  coordinatorId: "",
  ownerId: "",
  maxPictures: 6,
  maxFileKb: 512,
  maxRows: 300,
  maxPasteChars: 30000,
};
