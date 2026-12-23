// A live message for a Flowlet as a window event: every page of the
// workspace passes it on (modules/ui/ui/use-workspace-signals.ts), only a
// running Flowlet hears it (modules/flowlets/ui/flowlet-live.ts). A module of its own,
// so that the workspace does not load the Flowlet code.
export const FLOWLET_LIVE_EVENT = "flowplan:flowlet-live";
export type FlowletLiveMessage = { room: string; from: string; data: unknown };
