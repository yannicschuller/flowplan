import type { Tone } from "@/modules/ui/ui/form-primitives";

export const iconColors = {
  ok: "bg-instance-ok-surface text-ok",
  warn: "bg-move-banner text-instance-warn-text dark:bg-move-banner-dark dark:text-push-problem-dark",
  error: "bg-instance-danger-surface text-danger",
  info: "bg-health-info text-health-info-foreground",
  off: "bg-health-off text-health-off-foreground",
} satisfies Record<Tone, string>;
