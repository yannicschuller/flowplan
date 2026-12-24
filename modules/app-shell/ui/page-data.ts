import type { DatabaseData } from "@/modules/database-model/database-data";
import type { JournalDay } from "@/modules/journal/ui/journal-view";
import type { JournalSettings } from "@/modules/journal/ui/journal-parts";
import type { EntryData } from "@/modules/journal/journal-extras";
import type { TemplateDraftInfo } from "@/modules/templates/template-drafts";
import type { SinceVisit, Reader } from "@/modules/documents/ui/page-activity";
import type { ShareLink } from "@/modules/publishing/share-links";
import type { Page, Role } from "@/modules/shared/types";
type DocumentData = Pick<DatabaseData, "comments" | "images" | "rowsWindow"> & {
  database?: never;
  rows?: DatabaseData["rows"];
};
export type PageData = (DatabaseData | DocumentData) & {
  whiteboard?: { state: string; generation: string };
  folder?: { revision: string };
  workflow?: import("@/modules/workflows/ui/model").WorkflowState;
  dashboard?: import("@/modules/home/ui/dashboard-view").DashboardPayload;
  notebook?: import("@/modules/notebooks/notebook").NotebookPayload;
  journal?: { days: JournalDay[]; settings?: JournalSettings };
  journalDay?: {
    journalId: string;
    date: string;
    trackers: JournalSettings["trackers"];
    options?: { place: boolean; events: boolean; completed?: boolean };
    entry: EntryData;
  };
  // Behind a journal PIN that was not entered yet – or a protected page
  // whose space this session has not unlocked (#950).
  locked?: { journalId: string; canReset?: boolean; passkey?: boolean; appUnlock?: import("@/modules/auth/ui/app-unlock").AppUnlockInfo; protected?: import("@/modules/page-locks/ui/protected-lock").ProtectedLockInfo };
  // An unlocked protected page (#950): its space, the protected page above
  // (or itself) and until when the space stays open.
  protection?: { spaceId: string; rootId: string; until: number | null };
  // Inside a journal with a PIN: until when it stays unlocked.
  journalUnlock?: { journalId: string; until: number };
  // Today's journal day before it exists (modules/journal/journal-days.ts): created by
  // the first change, until then nothing is stored.
  // `local`: written offline, kept on this device until the day exists
  // (#333, modules/journal/journal-offline.ts).
  draft?: { journalId: string; date: string; local?: boolean };
  // A page made offline that the server does not have yet (#370,
  // modules/offline/offline-create.ts): built on this device, its content kept here.
  offlineNew?: boolean;
  // A page of an end-to-end encrypted space (modules/screens/ui/encrypted-page.tsx).
  encrypted?: { spaceId: string; keyVersion: number; encryptTitles: boolean };
  // Tags and property values (#70, modules/documents/page-properties-server.ts).
  properties?: import("@/modules/document-model/page-properties").PageMeta;
  // A draft of a saved page template, for its creator (#461).
  templateDraft?: TemplateDraftInfo | null;
  // Whether this person collapsed that bar (#83; null: never chose).
  propertiesCollapsed?: boolean | null;
  sinceVisit?: SinceVisit | null;
  readers?: Reader[];
  following?: boolean;
  followers?: number;
  shareLinks?: ShareLink[];
  publication?: {
    includeChildren: boolean;
    autoChildren?: boolean;
    count: number;
    allowCopy?: boolean;
    externalLinkIcon?: boolean;
    publishedAt?: string | null;
    password?: boolean;
    expiresAt?: number | null;
  };
  page: Page;
  role: Role;
  html: string;
  state: string | null;
  generation: string;
  backlinks: { id: string; title: string; icon: string; kind?: string; rowId?: string; pageTitle?: string }[];
  snapshots: {
    id: string;
    title: string;
    created_at: string;
    kind?: "auto" | "manual" | "unsent";
  }[];
  present: { id: string; name: string }[];
};
// A database with a missing payload must never open in the document editor.
export function isOpenDatabase(data: PageData): data is PageData & DatabaseData {
  if (data.page.kind !== "database") return false;
  if (!data.database) throw new TypeError("Missing database for an open database page");
  return true;
}
