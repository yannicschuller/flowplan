import type { PageLocation } from "@/modules/ui/page-location";
import { useT } from "@/modules/i18n/ui/i18n";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { Bootstrap, Page } from "@/modules/shared/types";
import type { CreatedFilePage, FilePagePlace } from "@/modules/files/file-page-uploads";
import { useFilePageUploads } from "@/modules/files/ui/file-page-uploads";
import { runWorkspaceAction } from "./background-tasks";
import { showUndo } from "@/modules/ui/ui/toast";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { useState } from "react";
import type { FileFieldOptions } from "@/modules/databases/ui/page-to-record";
import { type Dropped, resolveDropped } from "@/modules/files/dropped-files";
import { needsConnection, reportError, api, showNotice, offlineNotice as offlineNoteText } from "@/modules/ui/ui/ui";
import { useWindowListener, useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { isPendingPage } from "@/modules/ui/offline-pending";
import type { Command } from "@/modules/app-shell/optimistic-commands";
export function useFilePageDrops({ foldPage, foldSpace, openPage, refreshInBackground, t, act, notifyError, canCreate, boot }: {
  foldPage: (id: string, fold: boolean) => void;
  foldSpace: (id: string, fold: boolean) => void;
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
  refreshInBackground: () => void;
  t: ReturnType<typeof useT>;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
  notifyError: (cause: unknown, retry?: () => void) => void;
  canCreate: boolean;
  boot: Bootstrap;
}) {
  // Files uploaded straight into a space (#569, modules/files/ui/file-page-uploads.tsx):
  // each file a page of its own, at the top level of the space or below a
  // page – dropped on the tree, "Datei hochladen …" ("Neue Seite", a
  // space's menu) and the media view's upload. The pages are made on the
  // server with the file (page.create, as from "Neue Seite"), so they need
  // the connection; encrypted spaces encrypt files and titles in the
  // browser and keep the upload into a page.
  const filePagesCreated = (page: CreatedFilePage) => {
    if (page.parentId) foldPage(page.parentId, false);
    else foldSpace(page.spaceId, false);
    window.dispatchEvent(new Event("flowplan:pages-changed"));
  };
  const filePages = useFilePageUploads({
    onCreated: filePagesCreated,
    onOpen: (id) => runWorkspaceAction(openPage(id)),
    onSheets: (files, place) => setSheetDatabases({ files, place }),
    // Files dropped on a database (#905): the view shows the new records;
    // "Rückgängig" moves them all to the trash again.
    onRecords: (records) => {
      refreshInBackground();
      const byDatabase = new Map<string, string[]>();
      for (const r of records) byDatabase.set(r.pageId, [...(byDatabase.get(r.pageId) || []), r.rowId]);
      showUndo(
        records.length === 1 ? t("1 Eintrag aus einer Datei angelegt.", "1 record created from a file.") : t(`${records.length} Einträge aus Dateien angelegt.`, `${records.length} records created from files.`),
        async () => {
          for (const [db, rows] of byDatabase)
            for (let i = 0; i < rows.length; i += ROWS_BULK_MAX)
              await act({ action: "rows.bulk", pageId: db, operation: "delete", rows: rows.slice(i, i + ROWS_BULK_MAX).map((id) => ({ id, version: 1 })) });
          refreshInBackground();
        },
      );
    },
  });
  // Files dropped on a database view (#905): straight into its one Files
  // property, else after asking which one (or to add one).
  const [filesDrop, setFilesDrop] = useState<{ files: File[]; databaseId: string; spaceId: string; title: string; options: FileFieldOptions } | null>(null);
  const dropFilesOnDatabase = (dropped: Dropped, database: Page) => {
    if (!dropped.length || needsConnection()) return;
    runWorkspaceAction(resolveDropped(dropped).then(async ({ files, errors }) => {
      for (const error of errors) reportError(error);
      if (!files.length) return;
      let options: FileFieldOptions;
      try {
        options = await api<FileFieldOptions>(`/api/pages/${database.id}/file-fields`);
      } catch (error) {
        notifyError(error);
        return;
      }
      const place = { spaceId: database.space_id, parentId: null };
      if (options.fileFields.length === 1) filePages.upload(files, { ...place, record: { databaseId: database.id, fileField: options.fileFields[0].id } });
      else setFilesDrop({ files, databaseId: database.id, spaceId: database.space_id, title: database.title, options });
    }));
  };
  const [sheetDatabases, setSheetDatabases] = useState<{ files: File[]; place: FilePagePlace } | null>(null);
  // Where files from the computer are being dragged: "s:<space>" or "p:<page>".
  const [fileDrop, setFileDrop] = useState<string | null>(null);
  const [fileUploadDialog, setFileUploadDialog] = useState(false);
  // Dropped elsewhere or dragged out of the window: no highlight left.
  useWindowListener("drop", () => setFileDrop(null));
  useWindowListener("dragend", () => setFileDrop(null));
  useDocumentListener("dragleave", (event) => {
    if (!event.relatedTarget) setFileDrop(null);
  });
  const filePagesAllowed = (sid: string, parentId: string | null) => {
    if (!canCreate) return false;
    const space = boot.spaces.find((s) => s.id === sid) as { encrypted?: number; encrypt_titles?: number } | undefined;
    if (!space) return false;
    if (space.encrypted || space.encrypt_titles) {
      showNotice(
        t(
          "In verschlüsselten Bereichen kannst du Dateien nur in eine Seite ziehen, nicht als eigene Seiten hochladen.",
          "In encrypted spaces you can only drop files into a page, not upload them as pages of their own.",
        ),
      );
      return false;
    }
    if (needsConnection()) return false;
    if (parentId && isPendingPage(parentId)) {
      showNotice(offlineNoteText());
      return false;
    }
    return true;
  };
  // Files dropped on the tree: a package (a Pages document that is a
  // folder) goes up zipped, another folder gets a message (#799).
  const uploadFilePages = (dropped: Dropped, sid: string, parentId: string | null) => {
    if (!dropped.length || !filePagesAllowed(sid, parentId)) return;
    runWorkspaceAction(resolveDropped(dropped).then(({ files, errors }) => {
      for (const error of errors) reportError(error);
      if (files.length) filePages.upload(files, { spaceId: sid, parentId });
    }));
  };
  // The file picker, from a click.
  // `databases`: a .csv, .xlsx or .numbers becomes a database ("Neue Seite", #779).
  const pickFilePages = (sid: string, parentId: string | null, databases = false) => {
    if (filePagesAllowed(sid, parentId)) filePages.pick({ spaceId: sid, parentId, databases });
  };
  return {
    filePagesCreated,
    filePages,
    setSheetDatabases,
    filesDrop,
    setFilesDrop,
    dropFilesOnDatabase,
    sheetDatabases,
    fileDrop,
    setFileDrop,
    fileUploadDialog,
    setFileUploadDialog,
    uploadFilePages,
    pickFilePages,
  };
}
