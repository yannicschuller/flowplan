// The widget kinds of the personal start page (modules/home), as plain data:
// feature switches and workspace places name them without loading home.
// New kinds go at the end.
export const homeWidgetKinds = [
  "greeting",
  "recent",
  "quick",
  "pages",
  "favorites",
  "tasks",
  "inbox",
  "journal",
  "calendar",
  "database",
  "pinned",
  "capture",
  "focus",
  "habits",
  "counter",
  "notes",
  "activity",
  "stats",
  "links",
  "instance",
  "myActivity",
  "study",
  "flowlet",
] as const;
export type HomeWidgetKind = (typeof homeWidgetKinds)[number];
