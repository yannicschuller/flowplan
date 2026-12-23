// What the editor and its publish dialog know of a Flowlet (GET /api/flowlets/editor).
export type FlowletState = {
  pluginId: string;
  workspaceId: string;
  draft: { hash: string; source: string; savedAt: number } | null;
  base: string;
  files: { path: string; size: number; text: string | null; sum: string }[];
  active: { hash: string; version: string; grants: string[] } | null;
  published: string[];
};
