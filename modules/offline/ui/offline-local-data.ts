// Opening a page made offline (#370), loaded only when such a page opens:
// what the server will create – the database setups and template records,
// an empty board, a notebook's first sheet with the handwriting kept here.
// Kept out of the workspace shell (its JavaScript budget, scripts/quality-check.mjs).
import { settingsSchema } from "@/modules/shared/database-settings-schema";
import { recordLayoutSchema } from "@/modules/shared/record-layout-schema";
import type { Page } from "@/modules/shared/types";
import type { OfflinePageChange } from "@/modules/offline/offline-queue";
import type { CatalogTemplate } from "@/modules/document-model/template-catalog-types";
import type { Translate } from "@/modules/database-model/database-setup";
import { localDatabase } from "@/modules/offline/offline-local-database";
import { fullPaper } from "@/modules/shared/notebook-paper";
import { emptyInk } from "@/modules/shared/ink/model";
import { OFFLINE_BOARD_GENERATION, keptInk } from "./offline-uploads";

// The data a page made offline opens with, as the server would send it.
// Typed as the workspace's PageData by its caller.
export function localPageData(change: OfflinePageChange, page: Page, tr: Translate, template?: CatalogTemplate) {
  const data = {
    page,
    role: "editor" as const,
    comments: [],
    snapshots: [],
    present: [],
    backlinks: [],
    images: [],
    shareLinks: [],
    rows: [],
    related: {},
    rowTemplates: [],
    form: null,
    state: null,
    html: change.pageKind === "document" ? template?.html || "" : "",
    generation: "1",
    offlineNew: true,
  };
  if (change.pageKind === "database") {
    const db = localDatabase(change, tr, template);
    const database = {
      page_id: change.pageId,
      fields: db.fields,
      views: db.views,
      version: 1,
      ...(!!db.settings && { settings: settingsSchema.parse(db.settings) }),
      ...(!!db.recordLayout && { recordLayout: recordLayoutSchema.parse(db.recordLayout) }),
    };
    return { ...data, database, rows: db.rows };
  }
  if (change.pageKind === "whiteboard") return { ...data, whiteboard: { state: "AAA=", generation: OFFLINE_BOARD_GENERATION } };
  if (change.pageKind === "notebook" && change.sheetId) {
    const ink = emptyInk();
    const kept = keptInk(change.pageId);
    if (kept[change.sheetId]) ink.pages[change.sheetId] = kept[change.sheetId];
    const notebook = { paper: fullPaper({}), sheets: [{ id: change.sheetId, position: 0, paper: {}, background: null, ink, version: 0 }], canEdit: true, outline: [] };
    return { ...data, notebook };
  }
  return data;
}
