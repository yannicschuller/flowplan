// The in-call features with server state (calls package): what the call's
// view carries of them and what follows every change of a call
// (modules/calls/store.ts announce). Each lives in a module of its own:
//
//   modules/calls/roles.ts       co-moderators of this call; asking someone to
//                            switch on their microphone or camera
//   modules/calls/captions.ts    live captions through the own Whisper only
//   modules/calls/device-captions.ts  … and recognised on the speakers' devices
//   modules/calls/polls.ts       polls, their results into the minutes or the
//                            conversation at the end
//   modules/calls/history.ts     attendance of meetings, the call log of
//                            conversations with missed calls
//   modules/calls/page-share.ts  "Seite freigeben": a page with a right for
//                            everyone in the call while the share runs
import type { CallExtrasView } from "@/modules/document-model/call-view";
export type { CallExtrasView } from "@/modules/document-model/call-view";
import type { CallRow } from "@/modules/calls/call-row-types";

export async function callExtrasView(row: CallRow): Promise<CallExtrasView> {
  const { coModeratorsOf } = await import("./call-row");
  const { captionView } = await import("./captions-state");
  const { pollsView } = await import("./poll-results");
  const { pageShareView } = await import("./page-share-state");
  const { encryptedContext } = await import("./captions-state");
  const { routeOfRow, usesMediaServer } = await import("./route");
  const { displaysForCalls } = await import("./call-extras-registry");
  return {
    coModerators: coModeratorsOf(row),
    ...(await captionView(row)),
    polls: await pollsView(row.id),
    pageShare: await pageShareView(row.id),
    displays: usesMediaServer(routeOfRow(row)) && (await displaysForCalls()) && !(await encryptedContext(row)),
  };
}

// After every change (someone came or went, the call ended): attendance
// and the call log, a shared page's guests, and at the end the polls'
// results and the share's end.
export async function afterCallChange(row: CallRow, ended: boolean) {
  const { noteCallChange } = await import("./history");
  const { guestsChanged, endPageShare } = await import("./page-share-state");
  const { finishPolls } = await import("./poll-results");
  await noteCallChange(row, ended);
  // The instance's statistics of calls (modules/admin/comms-stats.ts) – counts only.
  await (await import("./call-stats-note")).noteCallChanged(row, ended).catch((error) => console.error("Call statistics", error));
  // The displays of the meeting's rooms (#1475).
  await (await import("./extras")).extrasChanged(row, ended);
  if (ended) {
    await finishPolls(row);
    await endPageShare(row.id);
  } else await guestsChanged(row.id);
}
