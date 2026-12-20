import { z } from "zod";
import { validZone } from "@/modules/shared/date-values";

export const calendarSchema = z.object({
  mode: z.enum(["month", "week", "day"]),
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone."),
  // First column of weeks (default: the reader's, Sunday in the US, else
  // Monday) and whether Sat/Sun are shown.
  weekStart: z.enum(["monday", "sunday"]).optional(),
  showWeekends: z.boolean().optional(),
  // Entries show their record's icon (default on) and wrap long titles
  // instead of cutting them (default off).
  showIcons: z.boolean().optional(),
  wrapTitles: z.boolean().optional(),
});

export type CalendarConfig = z.infer<typeof calendarSchema>;
