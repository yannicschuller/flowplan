export type Role = "owner" | "editor" | "viewer";

export type FieldType =
  | "text"
  | "number"
  | "date"
  | "select"
  | "multiselect"
  | "checkbox"
  | "url"
  | "email"
  | "phone"
  | "checklist"
  | "person"
  | "relation"
  | "rollup"
  | "formula"
  | "created_at"
  | "updated_at"
  | "created_by"
  | "updated_by"
  | "files"
  | "id"
  | "progress"
  | "time"
  | "sprint"
  // Other names of the record (at most one per database): found by @
  // mentions, search and unlinked mentions like the title (modules/shared/aliases.ts).
  | "aliases"
  // The state of a record's SLA (#1264, modules/sla/sla.ts): filled by the server,
  // never typed – "ok", "risk", "missed", "paused" or "met".
  | "sla"
  // CRM (#1440, modules/shared/record-contact.ts): filled by the server, never typed –
  // the newest contact with the record (a call, meeting, attached
  // mail or past appointment) and the earliest open task or coming
  // appointment linked to it, each a date value.
  | "last_contact"
  | "next_step";

export const LINK_DISPLAYS = ["icon"] as const;
export type LinkDisplay = (typeof LINK_DISPLAYS)[number];

export type Field = {
  id: string;
  name: string;
  type: FieldType;
  options?: string[];
  // Colour per option (#242, modules/database-model/option-colors.ts); options without one
  // keep the look they had before.
  optionColors?: Record<string, import("@/modules/shared/page-properties").PageTagColor>;
  formula?: string;
  relationPage?: string;
  // "relation": "Filter beim Auswählen" (#1709, modules/database-model/relation-default-filter.ts)
  // – the conditions its picker opens with, on properties of the linked
  // database.
  pickerFilter?: import("@/modules/shared/picker-filter").PickerFilter;
  relationField?: string;
  rollupField?: string;
  aggregate?: import("@/modules/shared/rollup-aggregates").RollupAggregate;
  rollupDisplay?: "number" | "bar" | "ring" | "rating";
  rollupMax?: number;
  format?: string;
  timeFormat?: "24" | "12";
  // "date": without a time of day ("Mit Uhrzeit" off, #327). Values that
  // already have a time keep it; no new time can be added (modules/shared/date-values.ts
  // newTimeRefused). Unset: dates may have a time.
  noTime?: boolean;
  // "person": "Mehrere Personen" (#535, modules/database-model/person-values.ts) – the value
  // is a list of member ids. Unset: one person, stored as one id.
  multiPerson?: boolean;
  decimals?: number;
  // "number" (and formulas with a number result): an own unit like "kg"
  // shown after the value (#522, modules/database-model/field-format.ts fieldUnit); ignored for
  // currencies and percent.
  unit?: string;
  // "id": the ticket prefix, e.g. WEB for WEB-123.
  prefix?: string;
  // "relation" to the own database holding the parent record (subtasks).
  parent?: boolean;
  // "progress": share of done subtasks below a record. The done rule is
  // copied from the database settings by the server.
  parentField?: string;
  doneField?: string;
  doneValues?: string[];
  // "time": a number property with the estimate in hours.
  estimateField?: string;
  // AI property (text, select, multiselect or number): a prompt over other
  // properties ({Name}); `auto` recomputes when they change, as `autoBy`
  // (set by the server: the person who switched it on). modules/ai/database.ts
  ai?: { prompt: string; auto?: boolean; autoBy?: string };
  // Who reads and who changes this property (modules/record-access/field-access.ts); unset
  // means everyone with access reads and editors write.
  access?: import("@/modules/shared/field-access-rules").FieldAccess;
  // "multiselect": the workspace's tags are the options (issue #79,
  // modules/databases/tag-fields.ts); cells keep the tag names, `options` mirrors them.
  tagOptions?: boolean;
  // "Standardwert" (#411, modules/database-model/field-defaults.ts): a fixed value, "Heute"/
  // "Jetzt" (dates) or "Ersteller" (people) for new records without a value.
  defaultValue?: import("@/modules/shared/field-default-schema").FieldDefault;
  // "Pflichtfeld" (#443, modules/database-model/field-required.ts): new records get a value
  // where one can be found, and the value cannot be cleared.
  required?: boolean;
  // "url" and formulas with the format "Link": "Als Symbol" (#1079,
  // modules/database-model/cell-links.ts showsLinkIcon) – a small icon by the file type instead
  // of the address. Unset: the address as a link.
  linkDisplay?: LinkDisplay;
  // "In Suche einbeziehen" off (#1170): the view's search (all columns) and
  // the workspace search leave the property out; it can still be chosen
  // as the one column to search. Unset: searched.
  searchable?: boolean;
};

export type Row = {
  id: string;
  page_id: string;
  cells: Record<string, unknown>;
  position: number;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
  version: number;
  // Running number in its database (ticket numbers).
  number?: number | null;
  content?: string;
  icon?: string;
  cover?: string;
  recurrence?: string;
  // Repeating record: rule for the successor once it is done (JSON, modules/shared/recurrence.ts).
  repeat?: string;
  access?: import("./row-access-modes").RowAccessMode;
  // The viewer's role on this record (from the record permissions).
  role?: Role;
  grants?: { user_id: string; group_id: string; role: "viewer" | "editor" }[];
  preview?: import("@/modules/shared/document-preview-types").DocumentPreview;
  // SLA tracking (#1264, modules/sla/sla-server.ts slaInfo): the record's status –
  // the target that counts and its working time left – for the traffic
  // light, which counts it down.
  sla?: import("./sla-schema").SlaStatus;
};
