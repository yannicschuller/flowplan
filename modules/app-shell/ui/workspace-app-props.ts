import type { Bootstrap } from "@/modules/shared/types";
import type { MaintenanceNotice } from "@/modules/admin/admin-ops";
import type { StoredLayout } from "@/modules/app-shell/layout-cookie";
export type WorkspaceAppProps = {
  initial: Bootstrap;
  // A scheduled maintenance (Administration → Operations), read by the
  // server with the page; later changes come over the live stream.
  maintenance?: MaintenanceNotice | null;
  // The layout kept on this device (modules/app-shell/layout-cookie.ts), read by the
  // server from the cookie; null on the first load without one.
  layout?: StoredLayout | null;
  // Public gallery: create a page from this template once signed in.
  useTemplate?: string;
  // Opened through an invitation link (?invite=…).
  inviteResult?: "accepted" | "invalid";
  // Opened through an invitation link for several people (?join=…, #320):
  // joined, a member already, or why the link did not open.
  joinResult?: string;
};
