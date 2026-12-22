import type { z } from "zod";

// Commands of the administration that change nothing the app's bootstrap
// carries (the sidebar, members, limits, settings …): after them only the
// open section's data loads again, not the bootstrap as well
// (modules/settings/ui/admin-context.tsx act).
const ADMIN_ONLY_ACTIONS = new Set([
  "admin.revoke",
  "admin.resetLink",
  "admin.unconfirmedCancel",
  "admin.unconfirmedMark",
  "admin.unconfirmedPlan",
  "admin.deletePlan",
  "admin.mergePlan",
  "admin.twoFactorReset",
  "admin.confirmEmail",
  "admin.limitsExport",
  "admin.settingsExport",
  "mail.retry",
  "mail.resolve",
  "mail.discard",
]);
export const adminOnlyAction = (body: z.core.$loose["in"]) => ADMIN_ONLY_ACTIONS.has(String(body.action));
