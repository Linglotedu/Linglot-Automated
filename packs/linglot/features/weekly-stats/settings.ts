import { z } from "zod";
import { zTime } from "@linglot/core";

/**
 * The weekly stats of each class. The week closes on its Sunday at `weekClosesAt`; every other time is on the
 * Monday after it. Every value may be overridden per class.
 */
export const weeklyStatsSettingsSchema = z.object({
  /** Sunday: the week closes; work received from then on counts as not done (20:00). Read by the submissions service too. */
  weekClosesAt: zTime,
  /** Work that came after the close counts as handed in all the same; nobody marks it unless told to. Read by the submissions service too. */
  lateCounts: z.boolean(),
  /** Monday: the table is made and shown to the teachers and the operations group, or the teachers hear what is not marked yet (09:00). */
  draftAt: zTime,
  /** Monday: the table is posted; with work unmarked, the teachers and the operations group are told (11:00). */
  postAt: zTime,
  /** Monday: a table that was ready later is still posted until this time (22:00). */
  until: zTime,
  /** From `postAt`, how often the teachers are asked again for marks and the table, until the table is seen in the main group (60 minutes). */
  hourlyMinutes: z.number().int().min(30).max(600),
  /** From the close on the teachers are asked to post the week's stats in the main group (BS-12), and again so long after the last word about them. */
  askForPost: z.boolean(),
  askEveryMinutes: z.number().int().min(60).max(600),
  /** The columns of the table: each kind of homework, in the weeks that have it. */
  kinds: z.object({
    workbook: z.boolean(),
    k12: z.boolean(),
    shadowing: z.boolean(),
    summary: z.boolean(),
    notebook: z.boolean(),
    workbook_fix: z.boolean(),
    writing_fix: z.boolean(),
  }),
  /** The week's results go into Vinh's own tab of the class's file as they come, also while the posts are drafts. */
  writeOwnTab: z.boolean(),
  /** With the post, a gentle private message to each child who still lacks something. */
  notes: z.boolean(),
  /** The week's best notebook goes with the post, with its picture. */
  bestNotebook: z.boolean(),
  /** At most this many notebooks of a class are looked at to choose one (12). */
  notebookReads: z.number().int().min(1).max(40),
  /** A child whose notebook was shown is not chosen again for this many weeks (4). */
  notebookRestWeeks: z.number().int().min(0).max(20),
  /** At most this many pictures of teachers are looked at per class and week to see whether one is the table (6). */
  pictureReads: z.number().int().min(0).max(30),
});

export type WeeklyStatsSettings = z.infer<typeof weeklyStatsSettingsSchema>;

export const WEEKLY_STATS_DEFAULTS: WeeklyStatsSettings = {
  weekClosesAt: "20:00",
  lateCounts: false,
  draftAt: "09:00",
  postAt: "11:00",
  until: "22:00",
  hourlyMinutes: 60,
  askForPost: true,
  askEveryMinutes: 120,
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true, workbook_fix: true, writing_fix: true },
  writeOwnTab: true,
  notes: true,
  bestNotebook: true,
  notebookReads: 12,
  notebookRestWeeks: 4,
  pictureReads: 6,
};
