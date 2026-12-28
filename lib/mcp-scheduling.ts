// Scheduled meetings through MCP (#953, lib/scheduling/): listing the
// meetings one sees and planning one – with the token owner's rights (full
// members of the workspace only; meetings they organise, are invited to or
// moderate). Planning goes through the scheduling.create command, as in the
// browser: invitations, the minutes page, the mails with their calendar
// files. The feature switch "scheduling" applies (lib/instance-modules.ts
// toolModule: names with "scheduled_meeting").
import { z } from "zod";
import { command } from "./api";
import { listMeetings } from "./scheduling/meetings";
import type { Identity } from "./types";

export type SchedulingTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  run: (user: Identity, args: never) => unknown;
};

const id = (what: string) => z.uuid().describe(what);
const DAY = 86_400_000;

export const schedulingTools: SchedulingTool[] = [
  {
    name: "list_scheduled_meetings",
    title: "List scheduled meetings",
    description:
      "The scheduled meetings of a workspace you organise, are invited to or moderate, one entry per occurrence in the time span (default: the next 14 days, at most 60), and polls that are still running. Each with its id, title, start and end (ISO 8601), time zone, whether it is part of a series and your answer. Meetings must be switched on for the workspace (feature “scheduling”).",
    input: z.object({
      workspaceId: id("Workspace ID from list_workspaces"),
      from: z.string().max(40).optional().describe("Start of the span, ISO 8601 (default: now)"),
      days: z.number().int().min(1).max(60).optional().describe("Length of the span in days (default 14)"),
    }),
    write: false,
    run: (async (user: Identity, args: { workspaceId: string; from?: string; days?: number }) => {
      const from = args.from ? Date.parse(args.from) : Date.now();
      if (!Number.isFinite(from)) throw new Error("Invalid start: use ISO 8601.");
      const { meetings } = await listMeetings(user, { workspaceId: args.workspaceId, from, to: from + (args.days ?? 14) * DAY });
      return {
        meetings: meetings.map((m) => ({
          id: m.id,
          title: m.title,
          ...(m.status === "poll" ? { poll: true } : m.allDay ? { allDay: true, day: m.day } : { start: new Date(m.start).toISOString(), end: new Date(m.end).toISOString() }),
          timeZone: m.timeZone,
          ...(m.series ? { series: true } : {}),
          ...(m.organizer ? { organizer: true } : { response: m.response }),
        })),
      };
    }) as SchedulingTool["run"],
  },
  {
    name: "create_scheduled_meeting",
    title: "Plan a meeting",
    description:
      "Plans a meeting in a workspace as you: title, start as a local time (YYYY-MM-DDTHH:MM) in an IANA time zone, length in minutes, members to invite (user ids of full members of the workspace), optionally addresses to invite by e-mail (needs the instance to send e-mail; they answer through a link), an agenda (one item per line), a space for the agenda and minutes page (you need edit rights there) and a repeat rule. Everyone invited gets a notification and an e-mail with the calendar file. Meetings must be switched on for the workspace.",
    input: z.object({
      workspaceId: id("Workspace ID from list_workspaces"),
      title: z.string().min(1).max(200),
      start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).describe("Local start time, e.g. 2026-12-10T10:00"),
      timeZone: z.string().max(100).describe("IANA time zone, e.g. Europe/Berlin"),
      duration: z.number().int().min(5).max(1440).describe("Length in minutes"),
      allDay: z.boolean().optional().describe("A whole day: the date of start, without a time, a call or a reminder; duration is ignored"),
      members: z.array(z.uuid()).max(100).optional().describe("User ids of members to invite"),
      emails: z.array(z.object({ email: z.email(), name: z.string().max(120).optional() })).max(50).optional(),
      agenda: z.string().max(5000).optional(),
      spaceId: z.uuid().optional().describe("Space for the agenda and minutes page"),
      repeat: z
        .object({ freq: z.enum(["daily", "weekly", "monthly", "yearly"]), interval: z.number().int().min(1).max(99), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), count: z.number().int().min(2).max(1000).optional() })
        .optional()
        .describe("A series: frequency, interval and until (date) or count"),
    }),
    write: true,
    run: (async (user: Identity, args: Record<string, unknown>) => {
      const { repeat, ...rest } = args;
      const m = (await command(user, { action: "scheduling.create", ...rest, ...(repeat ? { rule: repeat } : {}) })) as { id: string; title: string; startsAt: number; pageId: string | null; link: string };
      return { id: m.id, title: m.title, start: new Date(m.startsAt).toISOString(), pageId: m.pageId, link: m.link };
    }) as SchedulingTool["run"],
  },
];
