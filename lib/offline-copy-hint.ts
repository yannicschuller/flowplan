// The offline copy's word in the sidebar (#1514): nothing while it updates
// (that is in Settings → Offline & devices), only when something is wrong
// that a person can act on or should know before going offline.
//   storage – the last update found too little room on this device
//   old     – the last update did not finish, and the copy is older than a
//             week (a single failed run is caught up by the next one)
export type OfflineRunStatus = "done" | "incomplete" | "signed-out" | "storage" | "busy" | "disabled" | "failed";
export type OfflineCopyHint = "storage" | "old" | null;

// A copy older than this counts as old, here and while offline.
export const OLD_COPY = 7 * 24 * 60 * 60_000;

// `status`: the last update that ran in this window (null: none yet).
export function offlineCopyHint(status: OfflineRunStatus | null, age: number | null): OfflineCopyHint {
  if (status === "storage") return "storage";
  if ((status === "incomplete" || status === "failed") && age !== null && age > OLD_COPY) return "old";
  return null;
}
