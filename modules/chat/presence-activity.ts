// When a tab tells the server that the person works in it (#1103, chat
// presence #951, modules/chat/chat-presence.ts). Any use of Flowplan in a workspace
// tab counts – a key, a click, the wheel, a touch, typing in the editor –,
// whichever sidebar tab or view is shown: before, only the chat's views
// said so, and someone writing in a document showed as "away".
//
// Driven by the input itself, no timer: the first input after REPORT_MS
// since the last report sends one, so an idle tab sends nothing, a busy one
// at most one request a minute. A hidden tab (another browser tab, a
// background view of the desktop app, the app in the background) never
// reports. The chat's presence requests say "active" too (active=1); they
// count as reports here (sent), so both together stay at one a minute.
// Pure, without the browser (tests/presence-activity.test.ts).

export const REPORT_MS = 60_000;
// Input within this long makes a presence request say "active" (active=1).
export const INPUT_MS = 60_000;

export type ActivityReporter = {
  // A key, a click … in this tab.
  input(): void;
  // Whether there was input within INPUT_MS.
  active(): boolean;
  // The workspace this tab works in (null: none – nothing is reported).
  follow(workspaceId: string | null): void;
  // An "active" request for this workspace went out (the chat's own).
  sent(workspaceId: string): void;
};

export function activityReporter(options: { now: () => number; visible: () => boolean; send: (workspaceId: string) => void }): ActivityReporter {
  let workspace: string | null = null;
  let lastInput = Number.NEGATIVE_INFINITY;
  const reported = new Map<string, number>();
  const report = () => {
    const now = options.now();
    if (!workspace || !options.visible() || now - lastInput >= INPUT_MS) return;
    if (now - (reported.get(workspace) ?? Number.NEGATIVE_INFINITY) < REPORT_MS) return;
    reported.set(workspace, now);
    options.send(workspace);
  };
  return {
    input() {
      lastInput = options.now();
      report();
    },
    active: () => options.now() - lastInput < INPUT_MS,
    follow(workspaceId) {
      workspace = workspaceId;
      report();
    },
    sent(workspaceId) {
      reported.set(workspaceId, options.now());
    },
  };
}
