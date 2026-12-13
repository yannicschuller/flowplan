// The commands of scheduled meetings (#953) – POST /api/command with
// action "scheduling.…" (modules/api/api.ts), the MCP tools and the meeting screen
// use them. Every one belongs to the feature switch "scheduling"
// (modules/feature-modules/instance-modules.ts COMMAND_PREFIXES); guest links check
// "guestlinks" as well.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import "@/modules/calls/call-context";
import { admitGuest, setGuestLink } from "@/modules/calls/guests";
import { cancelMeeting, createMeeting, openMinutes, respondMeeting, setFreeBusyOff, takeActionItems, updateMeeting } from "@/modules/calls/meetings";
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
export const isSchedulingAction = (action: string): action is SchedulingAction => Object.hasOwn(COMMANDS, action);
// Changes that send mail: the queue is flushed once the command committed.
export const MAILING_ACTIONS: readonly SchedulingAction[] = ["scheduling.create", "scheduling.update", "scheduling.cancel", "scheduling.decide"];

export async function schedulingCommand(user: Identity, action: string, input: Parameters<CommandRunner>[1]) {
  if (!isSchedulingAction(action)) throw new HttpError(400, "Unbekannte Aktion.");
  // Not with a read token (modules/api/api.ts refuses those earlier); the free/busy
  // switch is the person's own.
  return await COMMANDS[action](user, input);
}
