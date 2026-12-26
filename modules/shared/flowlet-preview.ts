// What the import dialog shows of a Flowlet from the Marketplace: made by
// flowletPreview (modules/marketplace/flowlet-marketplace.ts), shown by
// modules/flowlets/ui/flowlet-import.tsx, which does not import the Marketplace for it.
export type InstallState = "new" | "update" | "current" | "older" | "other-publisher" | "blocked";
export type FlowletPreview = {
  version: string;
  blocks: { label: string; icon: string }[];
  files: number;
  size: number;
  grants: { grant: string; blocked: boolean }[];
  publisher: string | null;
  problem: string | null;
  url: string | null;
  // By workspace id: what installing would do there, and whether this person may.
  workspaces: Record<string, { state: InstallState; installed: string | null; wider: string[]; may: boolean }>;
};
