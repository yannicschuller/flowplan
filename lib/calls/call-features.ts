// The in-call features with server state (calls package): what the call's
// view carries of them and what follows every change of a call
// (lib/calls/store.ts announce). Each lives in a module of its own:
//
//   lib/calls/roles.ts       co-moderators of this call; asking someone to
//                            switch on their microphone or camera
//   lib/calls/captions.ts    live captions through the own Whisper only
//   lib/calls/device-captions.ts  … and recognised on the speakers' devices
//   lib/calls/polls.ts       polls, their results into the minutes or the
//                            conversation at the end
//   lib/calls/history.ts     attendance of meetings, the call log of
//                            conversations with missed calls
//   lib/calls/page-share.ts  "Seite freigeben": a page with a right for
//                            everyone in the call while the share runs
import type { CallRow } from "./store";
import type { CaptionView } from "./device-captions";
import type { PollView } from "./polls";
import type { PageShareView } from "./page-share";

export type CallExtrasView = {
  // People a moderator made co-moderators of this call.
  coModerators: string[];
  polls: PollView[];
  pageShare: PageShareView | null;
  // "Send to a display" (#1518): this call can go to one.
  displays: boolean;
  // Live captions switched on (null: off), whether they could be, and how.
} & CaptionView;

export async function callExtrasView(row: CallRow): Promise<CallExtrasView> {
  const { coModeratorsOf } = await import("./store");
  const { captionView } = await import("./device-captions");
  const { pollsView } = await import("./polls");
  const { pageShareView } = await import("./page-share");
  const { encryptedContext } = await import("./captions");
  const { routeOfRow, usesMediaServer } = await import("./route");
  const { sendDisplays } = await import("../displays/store");
  return {
    coModerators: coModeratorsOf(row),
    ...(await captionView(row)),
    polls: await pollsView(row.id),
    pageShare: await pageShareView(row.id),
    displays: usesMediaServer(routeOfRow(row)) && (await sendDisplays()) && !(await encryptedContext(row)),
  };
}

// After every change (someone came or went, the call ended): attendance
// and the call log, a shared page's guests, and at the end the polls'
// results and the share's end.
export async function afterCallChange(row: CallRow, ended: boolean) {
  const { noteCallChange } = await import("./history");
  const { guestsChanged, endPageShare } = await import("./page-share");
  const { finishPolls } = await import("./polls");
  await noteCallChange(row, ended);
  // The instance's statistics of calls (lib/comms-stats.ts) – counts only.
  await (await import("../comms-stats")).noteCallChanged(row, ended).catch((error) => console.error("Call statistics", error));
  // The displays of the meeting's rooms (#1475).
  await (await import("./extras")).extrasChanged(row, ended);
  if (ended) {
    await finishPolls(row);
    await endPageShare(row.id);
  } else await guestsChanged(row.id);
}
