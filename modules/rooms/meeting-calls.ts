// The running call of a booked meeting, for the room's display. The calls are
// built on the rooms (modules/calls/meetings.ts books them), so they register
// here how a meeting's call is found (modules/calls/room-calls.ts, loaded by
// modules/api/data-steps.ts and modules/api/api.ts). Without it a display
// would say "not started" during a call, so asking throws instead.
export type MeetingCall = { mediaServer: boolean };
type FindMeetingCall = (meetingId: string) => Promise<MeetingCall | null>;
const runtime: typeof globalThis & { flowplanMeetingCall?: FindMeetingCall } = globalThis;

export class MeetingCallsNotRegisteredError extends Error {
  constructor() {
    super('The calls of booked meetings are not registered: import "@/modules/calls/room-calls" (or "@/modules/api/api" or "@/modules/api/data-steps") before a room is shown (modules/rooms/meeting-calls.ts).');
    this.name = "MeetingCallsNotRegisteredError";
  }
}
export function registerMeetingCalls(find: FindMeetingCall) {
  runtime.flowplanMeetingCall = find;
}
export async function meetingCall(meetingId: string) {
  if (!runtime.flowplanMeetingCall) throw new MeetingCallsNotRegisteredError();
  return await runtime.flowplanMeetingCall(meetingId);
}
