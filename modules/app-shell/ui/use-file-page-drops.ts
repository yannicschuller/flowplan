import type { PageLocation } from "@/modules/ui/page-location";
import { useT } from "@/modules/i18n/ui/i18n";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { Bootstrap, Page } from "@/modules/shared/types";
import type { CreatedFilePage, FilePagePlace } from "@/modules/files/file-page-uploads";
import { useFilePageUploads } from "@/modules/files/ui/file-page-uploads";
import { folderChanged, folderZipUrl, FOLDER_UPLOAD_EVENT, type DraggedFiles, type FolderUpload } from "@/modules/folders/folder-client";
import { useFolderTreeUploads } from "@/modules/folders/ui/folder-tree-uploads";
import { ownDragImage } from "@/modules/ui/drag-image";
import { useSubscription } from "@/modules/ui/ui/effects";
import { runWorkspaceAction } from "./background-tasks";
import { showUndo } from "@/modules/ui/ui/toast";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { useState } from "react";
import type { FileFieldOptions } from "@/modules/databases/ui/page-to-record";
import { type Dropped, hasFolders, resolveDropped } from "@/modules/files/dropped-files";
import { needsConnection, reportError, api, showNotice, offlineNotice as offlineNoteText } from "@/modules/ui/ui/ui";
import { useWindowListener, useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { isPendingPage } from "@/modules/ui/offline-pending";
import type { Command } from "@/modules/app-shell/optimistic-commands";
export function useFilePageDrops({ foldPage, foldSpace, openPage, refreshInBackground, t, act, notifyError, canCreate, boot, activePages }: {
  foldPage: (id: string, fold: boolean) => void;
  foldSpace: (id: string, fold: boolean) => void;
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
  refreshInBackground: () => void;
  t: ReturnType<typeof useT>;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
  notifyError: (cause: unknown, retry?: () => void) => void;
  canCreate: boolean;
  boot: Bootstrap;
  activePages: Page[];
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
    onStored: (folderId) => folderChanged(folderId),
    // Files dropped on a database (#905): the view shows the new records;
    // "Rückgängig" moves them all to the trash again.
    onRecords: (records) => {
      refreshInBackground();
      const byDatabase = new Map<string, string[]>();
      for (const r of records) byDatabase.set(r.pageId, [...(byDatabase.get(r.pageId) || []), r.rowId]);
      showUndo(
        records.length === 1 ? t("1 Eintrag aus einer Datei erstellt.", "1 record created from a file.") : t(`${records.length} Einträge aus Dateien erstellt.`, `${records.length} records created from files.`),
        async () => {
          for (const [db, rows] of byDatabase)
            for (let i = 0; i < rows.length; i += ROWS_BULK_MAX)
              await act({ action: "rows.bulk", pageId: db, operation: "delete", rows: rows.slice(i, i + ROWS_BULK_MAX).map((id) => ({ id, version: 1 })) });
          refreshInBackground();
        },
      );
    },
  });
  // Whole folders (#1660): into a folder, below another page or at the top
  // of a space. The tree hears of the new folders once per step.
  const folderTrees = useFolderTreeUploads({
    onFolders: ({ spaceId, parentId }) => {
      if (parentId) foldPage(parentId, false);
      else foldSpace(spaceId, false);
      window.dispatchEvent(new Event("flowplan:pages-changed"));
    },
  });
  const treePlace = (spaceId: string, parentId: string | null) => ({
    spaceId,
    parentId,
    name: (parentId ? activePages.find((p) => p.id === parentId)?.title : boot.spaces.find((s) => s.id === spaceId)?.name) || t("Ohne Titel", "Untitled"),
  });
  const pickFolderTree = (sid: string) => {
    if (filePagesAllowed(sid, null, true)) folderTrees.pick(treePlace(sid, null));
  };
  // Files for a folder (#1658): chosen or dropped in its view (also in the
  // split view), or dropped on it in the tree – as entries, not as pages.
  const uploadIntoFolder = ({ folderId, spaceId, files, tree }: FolderUpload) => {
    if ((!files.length && !tree) || needsConnection()) return;
    if (tree) folderTrees.add(tree, treePlace(spaceId, folderId));
    else filePages.upload(files, { spaceId, parentId: null, folder: folderId });
  };
  useWindowListener(FOLDER_UPLOAD_EVENT, (event) => uploadIntoFolder(event.detail));
  // Files of a folder dragged onto another one in the tree.
  const [folderDrop, setFolderDrop] = useState<{ files: DraggedFiles; targetId: string } | null>(null);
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
  useSubscription(() => ownDragImage(), []);
  // Dropped elsewhere or dragged out of the window: no highlight left.
  useWindowListener("drop", () => setFileDrop(null));
  useWindowListener("dragend", () => setFileDrop(null));
  useDocumentListener("dragleave", (event) => {
    if (!event.relatedTarget) setFileDrop(null);
  });
  const filePagesAllowed = (sid: string, parentId: string | null, folders = false) => {
    if (!canCreate) return false;
    const space = boot.spaces.find((s) => s.id === sid);
    if (!space) return false;
    if (space.encrypted || space.encrypt_titles) {
      showNotice(
        folders
          ? t("In verschlüsselten Bereichen gibt es noch keine Ordner.", "There are no folders in encrypted spaces yet.")
          : t(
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
  // folder) goes up zipped (#799), another folder with everything in it
  // (#1660). Files dropped along with it go into the folder it is dropped
  // on; elsewhere they become pages, as ever.
  const uploadFilePages = (everything: Dropped, sid: string, parentId: string | null) => {
    const folders = hasFolders(everything);
    if (!everything.length || !filePagesAllowed(sid, parentId, folders)) return;
    const folderId = parentId && activePages.some((p) => p.id === parentId && p.kind === "folder") ? parentId : null;
    let dropped = everything;
    if (folders) {
      const trees = folderId ? everything : everything.filter((item) => hasFolders([item]));
      folderTrees.add({ dropped: trees }, treePlace(sid, parentId));
      dropped = everything.filter((item) => !trees.includes(item));
      if (!dropped.length) return;
    }
    runWorkspaceAction(resolveDropped(dropped).then(({ files, errors }) => {
      for (const error of errors) reportError(error);
      if (folderId) uploadIntoFolder({ folderId, spaceId: sid, files });
      else if (files.length) filePages.upload(files, { spaceId: sid, parentId });
    }));
  };
  // A folder with its subfolders as a ZIP (#1660).
  const downloadFolder = async (id: string) => {
    if (!needsConnection()) await (await import("@/modules/folders/ui/folder-zip")).downloadZip(folderZipUrl(id), t);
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
    folderTrees,
    pickFolderTree,
    folderDrop,
    setFolderDrop,
    downloadFolder,
  };
}
declare global {
  interface WindowEventMap {
    [FOLDER_UPLOAD_EVENT]: CustomEvent<FolderUpload>;
  }
}
