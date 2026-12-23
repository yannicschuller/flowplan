export const MARKETPLACE_FORMAT = "flowplan-marketplace-1";
export const MARKETPLACE_KINDS = ["document", "database", "workflow", "whiteboard", "appearance", "link-rules", "theme", "flowlet"] as const;
export type MarketplaceKind = (typeof MARKETPLACE_KINDS)[number];
// Primary entry names written by Flowplan. Readers follow the path in the manifest.
export const PACKAGE_PAYLOAD_PATHS = {
  document: "payload/template.zip",
  database: "payload/template.zip",
  workflow: "payload/workflow.json",
  whiteboard: "payload/whiteboard.json",
  appearance: "payload/theme.json",
  "link-rules": "payload/link-rules.json",
  theme: "payload/theme.json",
  flowlet: "payload/flowlet.zip",
} as const satisfies Record<MarketplaceKind, string>;

export const LOOK_FORMAT = "flowplan.workspace-look";
export const LINK_RULES_FORMAT = "flowplan.link-rules";

export const PACKAGE_LIMITS = {
  packageBytes: 25 * 1024 * 1024,
  manifestBytes: 64 * 1024,
  previewBytes: 1024 * 1024,
  previews: 4,
  title: 120,
  summary: 300,
  description: 10_000,
  tags: 10,
  tag: 32,
  entries: 300,
  // Everything unpacked together, nested ZIPs included.
  unpacked: 60 * 1024 * 1024,
  workflowBytes: 2 * 1024 * 1024,
  jsonBytes: 5 * 1024 * 1024,
} as const;
