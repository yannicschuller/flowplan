// The data a database page loads (GET /api/pages/:id of a database) and
// the view shows (modules/screens/ui/database-view.tsx), with the contacts
// part of it (modules/contacts/ui/contacts.tsx) and a contact's hover card: types only, so the feature
// files that load a database view (a related record, a linked database, a
// dashboard tile) need not import the host screen for them.
import type { PageImage } from "@/modules/ui/page-appearance";
import type { RelationPair } from "./relation-sync";
import type { Database, Row, Field, Comment, FilterGroup } from "@/modules/shared/types";
import type { DateReminder } from "./date-reminder-options";
import type { FormConfig } from "./form-settings";
import type { RecordPropertiesChoice } from "@/modules/document-model/page-view-prefs";
import type { ThisRecord } from "./this-record";
import type { FeedFolds } from "./feed-folds";
import type { RowWindowInfo } from "./ui/page-rows";

export type ContactsData = { ldapFields: string[]; synced: Record<string, { missing: boolean }>; lastSync: number | null };
// A database a calendar on a phone or Mac fills (modules/calendar/ui/device-calendar-notice.tsx).
export type DeviceCalendarData = { title: string; deviceName: string; platform: string; fields: string[]; rows: string[]; lastSync: number | null; color?: string | null };
// The card of a mentioned contact (modules/contacts/contacts-io.ts contactCard),
// shown on hover by modules/documents/ui/link-preview.tsx.
export type ContactCardData = {
  pageId: string;
  rowId: string;
  database: string;
  name: string;
  firstName: string;
  lastName: string;
  company: string;
  position: string;
  email: string;
  phone: string;
  mobile: string;
  city: string;
  photo: string;
  ldap: boolean;
  missing: boolean;
};
export type DatabaseData = {
  images?: PageImage[];
  relationPairs?: RelationPair[];
  database: Database;
  rows: Row[];
  rowTemplates: { id: string; name: string; is_default: number }[];
  reminders?: DateReminder[];
  files?: { url: string; name: string; mime: string }[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  // Related databases in which this person may create a record (#1517).
  relatedCreate?: string[];
  form: {
    token: string;
    enabled: number;
    internal: number;
    anonymous: number;
    config: FormConfig;
  } | null;
  comments: Comment[];
  role?: string;
  groups?: { id: string; name: string }[];
  // Visible properties this person may not change (modules/record-access/field-access.ts).
  readOnlyFields?: string[];
  // Contacts databases: records the LDAP directory keeps (modules/contacts/contacts.ts).
  contacts?: ContactsData;
  // A calendar on a phone or Mac fills it: records the device keeps (modules/calendar/device-calendars.ts).
  deviceCalendar?: DeviceCalendarData;
  // Whether this person folds the records' properties, on phones and on
  // larger screens (#186; null: the default applies).
  recordPropertiesCollapsed?: RecordPropertiesChoice;
  // Whether this person folds "Verwandte Seiten" below the records (null:
  // never chosen, folded).
  recordRelatedCollapsed?: boolean | null;
  // This person's own filters on top of the views' (#1347, per view).
  personalFilters?: Record<string, FilterGroup>;
  // The records this person folded in the feed views (#981, per view).
  feedFolds?: FeedFolds;
  // A linked view in a record's content (#649): the record it sits in, for
  // "Relation = this record" (modules/database-model/this-record.ts).
  thisRecord?: ThisRecord;
  // An embedded view (modules/databases/linked-databases.ts): the source database's version.
  sourceVersion?: number;
  // A large database (modules/databases/row-delta.ts, modules/databases/ui/row-window.ts): the
  // records' cursor; `rowsPaged` when the page came without records, and
  // what the view loaded into `rows` since.
  rowsCursor?: string;
  rowsPaged?: { total: number };
  rowsWindow?: RowWindowInfo;
};
