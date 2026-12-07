// The commands of scheduled meetings (#953) – POST /api/command with
// action "scheduling.…" (lib/api.ts), the MCP tools and the meeting screen
// use them. Every one belongs to the feature switch "scheduling"
// (lib/instance-modules.ts COMMAND_PREFIXES); guest links check
// "guestlinks" as well.
import { HttpError } from "../auth";
import type { Identity } from "../types";
import "./call-context";
import { admitGuest, setGuestLink } from "./guests";
import { cancelMeeting, createMeeting, openMinutes, respondMeeting, setFreeBusyOff, takeActionItems, updateMeeting } from "./meetings";
import { decideMeeting, voteMeeting } from "./poll";

const COMMANDS = {
  "scheduling.create": createMeeting,
  "scheduling.update": updateMeeting,
  "scheduling.cancel": cancelMeeting,
  "scheduling.respond": respondMeeting,
  "scheduling.vote": voteMeeting,
  "scheduling.decide": decideMeeting,
  "scheduling.minutes": openMinutes,
  "scheduling.actions": takeActionItems,
  "scheduling.guestLink": setGuestLink,
  "scheduling.guest": admitGuest,
  "scheduling.freebusy": setFreeBusyOff,
} as const;
export type SchedulingAction = keyof typeof COMMANDS;
export const SCHEDULING_ACTIONS = Object.keys(COMMANDS) as SchedulingAction[];
export const isSchedulingAction = (action: string): action is SchedulingAction => Object.hasOwn(COMMANDS, action);
// Changes that send mail: the queue is flushed once the command committed.
export const MAILING_ACTIONS: readonly SchedulingAction[] = ["scheduling.create", "scheduling.update", "scheduling.cancel", "scheduling.decide"];

export async function schedulingCommand(user: Identity, action: string, input: Record<string, unknown>) {
  if (!isSchedulingAction(action)) throw new HttpError(400, "Unbekannte Aktion.");
  // Not with a read token (lib/api.ts refuses those earlier); the free/busy
  // switch is the person's own.
  return await COMMANDS[action](user, input);
}
