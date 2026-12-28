import type { z } from "zod";
import type { tileSchema } from "@/modules/document-model/dashboard-schema";
import type { Field, Row, View } from "@/modules/shared/types";
import type { TemplateCategory } from "@/modules/platform/template-categories";

// `ref`: the name other example records of a template of several pages use
// for this one in their relation cells (see CatalogPage).
export type CatalogRow = { cells: Row["cells"]; content?: string; ref?: string };
// A database a template of several pages creates below its start page
// (#1064, #1065): a relation property names its target as
// `relationPage: "@<key>"` of another page of the template, a relation cell
// of an example record the `ref`s of the records it links to. The start
// page links to these pages as `href="/#page=@<key>"`.
export type CatalogPage = {
  key: string;
  name: string;
  icon: string;
  // "contacts": a contacts database (modules/contacts/contacts.ts) – its fields keep the
  // fixed ids of CONTACT_FIELDS.
  databaseKind?: "contacts";
  fields: Field[];
  views: View[];
  rows?: CatalogRow[];
  settings?: Record<string, z.JSONType>;
  // The database's form (modules/database-model/form-settings.ts formConfigSchema), enabled
  // for members only – publishing it stays the person's choice (#1092).
  form?: Record<string, z.JSONType>;
};
// A workflow page a template of several pages creates below its start page
// (#1092): a draft – nothing runs until someone activates it. A record
// trigger's `database: "@<key>"` names a database of the template. `Graph`:
// the workflow graph (modules/templates/template-catalog.ts names it).
export type CatalogWorkflow<Graph = unknown> = { key: string; name: string; graph: Graph };
// A dashboard page a template of several pages creates below its start page
// (#1443): its tiles as modules/document-model/dashboard-schema.ts checks them, a tile's
// `source: "@<key>"` naming a database of the template. Left out where
// dashboards are switched off.
export type CatalogDashboard = { key: string; name: string; tiles: z.input<typeof tileSchema>[] };
export type CatalogTemplate<Graph = unknown> = {
  name: string;
  category: Exclude<TemplateCategory, "">;
  description: string;
  icon: string;
  kind: "document" | "database";
  // Database templates: set up as a survey (modules/forms/survey-server.ts).
  survey?: boolean;
  html?: string;
  fields?: Field[];
  views?: View[];
  rows?: CatalogRow[];
  // The page starts in full width (Page menu → Full width).
  fullWidth?: boolean;
  // Opens draw.io for the page's empty diagram as soon as the new page
  // shows (modules/drawio/drawio-prefs.ts, queueDrawioOpen).
  openDiagram?: boolean;
  // Database templates: database settings to start with (the card mapping
  // of a flashcard deck, settings.study – modules/shared/study-schema.ts).
  settings?: Record<string, z.JSONType>;
  // A template of several pages (a document as the start page): the
  // databases created below it, and the two-way relations between them as
  // pairs of "<page key>.<field id>" – the back side of each link of the
  // example records is filled in from the front side (modules/api/starter-templates.ts).
  pages?: CatalogPage[];
  links?: [string, string][];
  workflows?: CatalogWorkflow<Graph>[];
  dashboards?: CatalogDashboard[];
};
