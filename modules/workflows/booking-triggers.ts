// The triggers about bookings (#1657, "trigger.booking.…"): what is kept of
// their events, and what they ask of the booking pages. Those
// (modules/appointments) emit the events, so they register here whose
// bookings a person may follow (modules/appointments/registrations.ts, loaded
// by modules/api/data-steps.ts and modules/api/api.ts). Without it a workflow
// would miss its bookings unseen, so asking throws instead.
import { z } from "zod";
import type { Identity } from "@/modules/shared/types";
import type { EmitInput } from "./events";
import type { WorkflowNode } from "./node-schema";

export const FOLLOWED = ["made", "moved", "cancelled"] as const;
export type Followed = (typeof FOLLOWED)[number];
// `before`: when it was, for a moved one.
export type BookingTimes = { start: number; end: number; before?: { start: number; end: number } };
// A booking page with its types; `id` "": the person's own.
export type FollowablePage = { id: string; name: string; types: { id: string; name: string; questions: string[] }[] };

type Person = Pick<Identity, "id">;
type Config = WorkflowNode["config"];
type Payload = NonNullable<EmitInput["payload"]>;
// What a trigger puts out: the times as ISO texts, the answers by question.
export type BookingOutput = {
  booking: { id: string; type: string; start: string; end: string; previousStart: string | null; previousEnd: string | null; page: string; hosts: string[]; url: string | null };
  visitor: { name: string; email: string; phone: string; timeZone: string };
  answers: Record<string, string>;
  // Of a moved or cancelled one.
  reason?: string;
};
export type BookingTriggers = {
  // The person's own page and the team pages they manage; none while the
  // block is off.
  pages: (user: Person, workspaceId: string) => Promise<FollowablePage[]>;
  // Whether a trigger of `runner` is for this booking.
  fits: (config: Config, payload: Payload, runner: Identity | null) => Promise<boolean>;
  // The trigger's output; null for whoever may not follow the booking, and
  // once the visitor's details are gone.
  output: (who: Identity | null, bookingId: Payload[string], times: BookingTimes | undefined, kind: Followed) => Promise<BookingOutput | null>;
};
const runtime: typeof globalThis & { flowplanBookingTriggers?: BookingTriggers } = globalThis;

export class BookingTriggersNotRegisteredError extends Error {
  constructor() {
    super('The booking triggers are not registered: import "@/modules/appointments/registrations" (or "@/modules/api/api" or "@/modules/api/data-steps") before a workflow about bookings runs or is edited (modules/workflows/booking-triggers.ts).');
    this.name = "BookingTriggersNotRegisteredError";
  }
}
export function registerBookingTriggers(triggers: BookingTriggers) {
  runtime.flowplanBookingTriggers = triggers;
}
export function bookingTriggers(): BookingTriggers {
  if (!runtime.flowplanBookingTriggers) throw new BookingTriggersNotRegisteredError();
  return runtime.flowplanBookingTriggers;
}

// Of a real event only the booking and its times are kept for later test runs
// (workflows.last_events); the visitor is read again, with the rights of
// whoever tests.
const time = z.string().min(1);
const timed = z.object({ booking: z.object({ id: z.string(), start: time, end: time, previousStart: time.nullish().catch(null), previousEnd: time.nullish().catch(null) }) });
export function timesOfOutput(output: Parameters<typeof timed.safeParse>[0]) {
  const read = timed.safeParse(output);
  if (!read.success) return null;
  const { id, start, end, previousStart, previousEnd } = read.data.booking;
  const times: BookingTimes = { start: Date.parse(start), end: Date.parse(end) };
  if (previousStart && previousEnd) times.before = { start: Date.parse(previousStart), end: Date.parse(previousEnd) };
  return { id, times };
}
const part = z.unknown().optional();
const kept = z.object({ booking: z.object({ id: part, start: part, end: part, previousStart: part, previousEnd: part }) });
export const keptOutput = (output: Parameters<typeof kept.safeParse>[0]) => kept.safeParse(output).data ?? null;

// What is wrong with a trigger's settings for the person it will run as.
export async function triggerProblem(config: Config, runner: Person, workspaceId: string): Promise<"unknown_booking_page" | "unknown_booking_type" | null> {
  const page = (await bookingTriggers().pages(runner, workspaceId)).find((p) => p.id === String(config.team || ""));
  const types = Array.isArray(config.types) ? config.types : [];
  if (!page) return config.team || types.length ? "unknown_booking_page" : null;
  return types.every((id) => page.types.some((t) => t.id === id)) ? null : "unknown_booking_type";
}
