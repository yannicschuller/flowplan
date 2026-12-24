import { pageChange } from "@/modules/offline/offline-create";
import { isPendingPage } from "@/modules/ui/offline-pending";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { pageLocationHash } from "@/modules/ui/page-location";
import { frameOfElement } from "../frame-tabs";
import { setSubPageCreator, type SubPageCreator } from "@/modules/documents/ui/sub-page-create";
import { useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { Field, Page, PageKind, View } from "@/modules/shared/types";
import { showUndo } from "@/modules/ui/ui/toast";
import type { StartViewType } from "@/modules/documents/ui/empty-page-start";
import { api, ApiError, deviceOffline, offlineNotice as offlineNoteText, showNotice, needsConnection } from "@/modules/ui/ui/ui";
import { encryptTitle, openSpace } from "@/modules/auth/ui/e2ee-store";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { runWorkspaceAction } from "../background-tasks";
import { useFilePageDrops } from "../use-file-page-drops";
import { typeAhead } from "@/modules/editor-kit/typed-ahead";
import type { TitleFocus } from "./use-title-focus";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
import type { ShellEnvironment } from "../use-shell-environment";
import type { PageOpening } from "../navigation/use-open-page";
import { rememberedDatabaseKind } from "@/modules/databases/ui/database-kind-picker";
import { undoing, type PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { NewPageDraft } from "./use-new-page-draft";
import type { NewPageFlow } from "./use-new-page-flow";
import type { TreeBranch } from "../sidebar/use-tree-branch";
import type { TreeFolds } from "../sidebar/use-tree-folds";
export function useAddPage({ core, dialogs, env, frames, newPageDraft, newPageFlow, pageOpening, titleFocus, treeBranchState, treeFolds, view }: { core: PageDataState; dialogs: ShellDialogs; frames: ShellFrames; newPageDraft: NewPageDraft; newPageFlow: NewPageFlow; treeBranchState: TreeBranch; treeFolds: TreeFolds; pageOpening: PageOpening; env: ShellEnvironment; view: WorkspaceView; titleFocus: TitleFocus }) {
  "use no memo";
  const { newPageShown } = titleFocus;
  const { activePages, canCreate, e2eeState, writesIn } = view;
  const { t } = env;
  const { openPage } = pageOpening;
  const { act, boot, data, mutate, notifyError, offlineQueue, refreshInBackground, screen } = core;
  const { setE2eeDialog, setNewSpace } = dialogs;
  const { setMobile, tabs } = frames;
  const { setCreate, setDatabaseChoice, setNewKind, setNewTitle, setParent, setParentRow, setSpaceId } = newPageDraft;
  const { setSavedTemplate, setStarterTemplate, setSuggestedTitle } = newPageFlow;
  const { openSpaceId } = treeBranchState;
  const { foldPage, foldSpace, folds } = treeFolds;
  // The space one is in (#317) – where the template gallery looks and a page
  // made from a template goes: the open page's, else the one of the page
  // opened last in this visit, else the first space open in the sidebar,
  // else the first space.
  const [lastSpaceId, setLastSpaceId] = useState<string | null>(null);
  const shownSpaceId = openSpaceId ?? (screen === "page" ? data?.page.space_id : undefined);
  if (shownSpaceId && shownSpaceId !== lastSpaceId) setLastSpaceId(shownSpaceId);
  const liveSpaces = boot.spaces.filter((sp) => !sp.deleted_at);
  const currentSpaceId =
    [shownSpaceId, lastSpaceId].find((sid) => sid && liveSpaces.some((sp) => sp.id === sid)) ??
    liveSpaces.find((sp) => !folds.has(`s:${sp.id}`))?.id ??
    liveSpaces[0]?.id ??
    "";
  // "New page" (the sidebar, the start page, the phone's bar): an untitled
  // document in the space one is in, opened with its title selected; the
  // kind, space and template are chosen on the page or – held Shift – in
  // the "Neue Seite" dialog (addPage).
  const creating = useRef(false);
  async function newBlankPage(preferred?: string) {
    if (!boot.spaces.length) {
      setNewSpace(true);
      return;
    }
    const usable = (id?: string) => (id && liveSpaces.some((sp) => sp.id === id) && writesIn(id) ? id : undefined);
    const sid =
      usable(preferred) ??
      usable(currentSpaceId) ??
      usable(liveSpaces.find((sp) => sp.visibility === "team")?.id) ??
      usable(liveSpaces.find((sp) => writesIn(sp.id))?.id);
    // No space to write in here: the dialog says why or lets one choose.
    if (!sid) return addPage("document");
    if (creating.current) return;
    creating.current = true;
    try {
      const space = boot.spaces.find((sp) => sp.id === sid);
      const title = t("Ohne Titel", "Untitled");
      const encrypted = !!space?.encrypt_titles;
      // Offline the page is made on this device (#370); pages of encrypted
      // spaces need the connection.
      const offline = deviceOffline();
      if (offline && (space?.encrypted || encrypted)) {
        showNotice(offlineNoteText());
        return;
      }
      if (!offline && encrypted && !e2eeState.unlocked) {
        setE2eeDialog("unlock");
        return;
      }
      // What is typed until the page is open goes into its title.
      const typing = typeAhead();
      let id: string | null = null;
      if (offline) {
        id = crypto.randomUUID();
        offlineQueue.addPage(
          pageChange({ id, workspaceId: boot.workspace.id, spaceId: sid, parentId: null, kind: "document", title, newId: () => crypto.randomUUID(), key: newIdempotencyKey(), at: Date.now() }),
        );
      } else {
        const result = await act({ action: "page.create", workspaceId: boot.workspace.id, spaceId: sid, parentId: null, title: encrypted ? ENCRYPTED_TITLE : title, kind: "document" });
        id = result?.id ? String(result.id) : null;
        if (id && encrypted)
          try {
            await openSpace(sid);
            await act({ action: "e2ee.title", pageId: id, cipher: await encryptTitle(sid, id, title) });
          } catch (error) {
            notifyError(error);
          }
      }
      if (!id) {
        typing.cancel();
        return;
      }
      runWorkspaceAction(openPage(id));
      typing.into("title", newPageShown(id));
    } finally {
      creating.current = false;
    }
  }
  // "Datenbank" on an empty page (modules/documents/ui/empty-page-start.tsx): the page
  // becomes a database with one view of the chosen type – a new database in
  // the same place, with the page's title and icon, and the empty page goes
  // to the trash; "Rückgängig" brings it back. Nothing else of the page is
  // lost: it has no text and no sub-pages (the chips are shown only then).
  const [converting, setConverting] = useState(false);
  const canConvert = !!data?.properties && !data.page.protected_at && !data.properties.tags.length && !Object.keys(data.properties.values).length;
  async function emptyPageToDatabase(page: Page, type: StartViewType, viewName: string) {
    if (converting || !canConvert || data.page.id !== page.id) return;
    if (deviceOffline()) {
      showNotice(offlineNoteText());
      return;
    }
    setConverting(true);
    try {
      const made = await act({
        action: "page.create",
        workspaceId: page.workspace_id,
        spaceId: page.space_id,
        parentId: page.parent_id,
        ...(!!page.parent_id && !!page.parent_row_id && { parentRowId: page.parent_row_id }),
        title: page.title || t("Ohne Titel", "Untitled"),
        kind: "database",
        databaseKind: "tasks",
      });
      const id = made?.id ? String(made.id) : null;
      if (!id) return;
      // Anything that goes wrong from here takes the new database away again
      // and leaves the page as it is.
      const dropNew = async () => {
        const trashNew = { action: "page.delete", pageId: id };
        undoing.add(trashNew);
        await act(trashNew);
      };
      // The new database starts with every view type; keep the chosen one.
      try {
        const { database } = await api<{ database?: { version: number; fields: Field[]; views: View[] } }>(`/api/pages/${id}`);
        const chosen = database?.views.find((v) => v.type === type);
        if (!database || !chosen) throw new Error(t("Die Datenbank konnte nicht eingerichtet werden.", "The database could not be set up."));
        // mutate, not act: a refusal throws and lands in the catch below.
        await mutate({ action: "database.update", pageId: id, version: database.version, fields: database.fields, views: [{ ...chosen, name: viewName, default: undefined }] });
        if (page.icon) await mutate({ action: "page.update", pageId: id, patch: { icon: page.icon } });
      } catch (error) {
        await dropNew();
        notifyError(error);
        return;
      }
      // The one notice below says what happened; the page's own "in den Papierkorb gelegt" stays out.
      // The server trashes it only while it is still empty (no text, no
      // sub-page): someone may have written in it since the chips were shown.
      const trashOld = { action: "page.delete", pageId: page.id, onlyIfEmpty: true };
      undoing.add(trashOld);
      try {
        // Without the reload: a reload failing after the page went must not count as a refusal.
        await mutate(trashOld, { refresh: false });
      } catch (error) {
        // Refused by the server: the page stays, the new database goes. No
        // answer: it is unknown whether the page went, so both stay.
        const refused = error instanceof ApiError && !error.transient;
        if (refused) await dropNew();
        if (refused && error.status === 412) showNotice(t("Die Seite hat inzwischen Inhalt und bleibt, wie sie ist.", "The page has content by now and stays as it is."));
        else notifyError(error);
        return;
      }
      refreshInBackground();
      runWorkspaceAction(openPage(id));
      showUndo(t("Die Seite ist jetzt eine Datenbank.", "The page is now a database."), async () => {
        // The old page first, so the database being left has somewhere to go;
        // without it the database stays.
        if (!(await act({ action: "page.restore", pageId: page.id }))) return;
        await openPage(page.id);
        const trashNew = { action: "page.delete", pageId: id };
        undoing.add(trashNew);
        await act(trashNew);
      });
    } finally {
      setConverting(false);
    }
  }
  function newPageFromNavigation(choose = false) {
    setMobile(false);
    // Prefer the open page's space when the reader can edit there.
    const here = screen === "page" && data && ["editor", "owner"].includes(data.role) ? data.page.space_id : undefined;
    if (choose) addPage("document", null, here);
    else runWorkspaceAction(newBlankPage(here));
  }
  function addPage(
    kind: PageKind = "document",
    parentId: string | null = null,
    sid?: string,
    // Below this record of the parent database (#231).
    rowId: string | null = null,
  ) {
    // Offline the dialog opens too (#370): what can be made on the device
    // is made there; the rest says it needs the connection when chosen.
    if (rowId && needsConnection()) return;
    setParentRow(rowId);
    if (!boot.spaces.length) {
      setNewSpace(true);
      return;
    }
    setNewKind(kind);
    setDatabaseChoice(rememberedDatabaseKind());
    setStarterTemplate(null);
    setSavedTemplate(null);
    setSuggestedTitle(null);
    setParent(parentId);
    setSpaceId(
      sid ||
        boot.spaces.find((s) => s.visibility === "team")?.id ||
        boot.spaces[0]?.id ||
        "",
    );
    setNewTitle("");
    setCreate(true);
  }
  // "Seite „…“ erstellen" in the quick search, where nothing was found: the
  // page at once, in the space of the open page when the reader may write
  // there, else where "Neue Seite" puts it – never one they cannot write in.
  const namedPageSpaces = liveSpaces.filter((s) => writesIn(s.id));
  const namedPageSpace =
    (screen === "page" && data && ["editor", "owner"].includes(data.role) ? namedPageSpaces.find((s) => s.id === data.page.space_id) : undefined) ??
    namedPageSpaces.find((s) => s.visibility === "team") ??
    namedPageSpaces[0];
  const createNamedPage = async (title: string) => {
    if (!namedPageSpace) return;
    // Offline and in an encrypted space the dialog knows the way.
    if (deviceOffline() || namedPageSpace.encrypted || namedPageSpace.encrypt_titles) {
      addPage("document", null, namedPageSpace.id);
      setNewTitle(title);
      return;
    }
    const typing = typeAhead();
    const result = await act({ action: "page.create", workspaceId: boot.workspace.id, spaceId: namedPageSpace.id, title, kind: "document" }, () => runWorkspaceAction(createNamedPage(title)));
    if (!result?.id) {
      typing.cancel();
      return;
    }
    const id = String(result.id);
    runWorkspaceAction(openPage(id));
    typing.into("text", newPageShown(id));
  };
  const {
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
  } = useFilePageDrops({ foldPage, foldSpace, openPage, refreshInBackground, t, act, notifyError, canCreate, boot, activePages, e2eeState, setE2eeDialog });
  // A book, chapter or page from a library's own small dialog (#329,
  // modules/documents/ui/library-view.tsx): a document with the given name; the
  // library then shows where it goes. Titles of an encrypted space are
  // encrypted here as in "Neue Seite"; offline it needs the connection.
  async function createLibraryPage(sid: string, parentId: string | null, title: string): Promise<string | null> {
    if (deviceOffline()) {
      showNotice(offlineNoteText());
      return null;
    }
    const encrypted = !!(boot.spaces.find((s) => s.id === sid))?.encrypt_titles;
    if (encrypted && !e2eeState.unlocked) {
      setE2eeDialog("unlock");
      return null;
    }
    const result = await act({ action: "page.create", workspaceId: boot.workspace.id, spaceId: sid, parentId, title: encrypted ? ENCRYPTED_TITLE : title, kind: "document" });
    const id = result?.id ? String(result.id) : null;
    if (id && encrypted)
      try {
        await openSpace(sid);
        await act({ action: "e2ee.title", pageId: id, cipher: await encryptTitle(sid, id, title) });
      } catch (error) {
        notifyError(error);
      }
    return id;
  }
  // "/Seite" in the editor (#444, modules/documents/ui/sub-page-create.ts): an empty
  // sub-page of the page (of a record: below the record, #231) – offline
  // made on this device as from "Neue Seite" (#370; a record's sub-page
  // and pages of encrypted spaces need the connection), encrypted titles
  // as there – and opened where the editor is, its title focused.
  const subPageImpl = useRef<SubPageCreator | null>(null);
  // Those of spaces with encrypted titles, by their space.
  const encryptedSubPages = useRef(new Map<string, string>());
  const subPageCreator: SubPageCreator = {
    create: async (hostId, rowId, kind = "document") => {
      // A page the list does not have yet (made elsewhere a moment ago): asked for.
      const host =
        activePages.find((p) => p.id === hostId) ??
        (deviceOffline() ? undefined : (await api<{ page: Page }>(`/api/pages/${hostId}`)).page);
      if (!host) throw new Error(t("Die Seite wurde nicht gefunden.", "The page was not found."));
      const title = t("Ohne Titel", "Untitled");
      const space = boot.spaces.find((s) => s.id === host.space_id);
      if (deviceOffline() || isPendingPage(host.id)) {
        if (rowId || kind === "database" || space?.encrypted || space?.encrypt_titles) {
          showNotice(offlineNoteText());
          return null;
        }
        const id = crypto.randomUUID();
        offlineQueue.addPage(
          pageChange({
            id,
            workspaceId: host.workspace_id,
            spaceId: host.space_id,
            parentId: host.id,
            kind: "document",
            title,
            newId: () => crypto.randomUUID(),
            key: newIdempotencyKey(),
            at: Date.now(),
          }),
        );
        return { id, title };
      }
      const encrypted = !!space?.encrypt_titles;
      if (encrypted && !e2eeState.unlocked) {
        setE2eeDialog("unlock");
        return null;
      }
      const result = await act({
        action: "page.create",
        workspaceId: host.workspace_id,
        spaceId: host.space_id,
        parentId: host.id,
        ...(!!rowId && { parentRowId: rowId }),
        title: encrypted ? ENCRYPTED_TITLE : title,
        kind,
        ...(kind === "database" && { databaseKind: "tasks" }),
      });
      const id = result?.id ? String(result.id) : null;
      if (!id) return null;
      if (encrypted) encryptedSubPages.current.set(id, host.space_id);
      if (encrypted)
        try {
          await openSpace(host.space_id);
          await act({ action: "e2ee.title", pageId: id, cipher: await encryptTitle(host.space_id, id, title) });
        } catch (error) {
          notifyError(error);
        }
      window.dispatchEvent(new Event("flowplan:pages-changed"));
      return { id, title };
    },
    rename: async (id, title) => {
      const sid = encryptedSubPages.current.get(id);
      if (sid) await openSpace(sid);
      await act(sid ? { action: "e2ee.title", pageId: id, cipher: await encryptTitle(sid, id, title) } : { action: "page.update", pageId: id, patch: { title } });
      window.dispatchEvent(new Event("flowplan:pages-changed"));
    },
    open: (id, origin) => {
      // In another frame than the main one it stays there.
      const from = frameOfElement(origin);
      if (tabs.on && from && tabs.openPlace(`page=${id}`, "here", from)) return;
      // "Ohne Titel" (#444) is selected: typing replaces it.
      const typing = typeAhead();
      location.hash = pageLocationHash({ pageId: id });
      typing.into("title", newPageShown(id));
    },
  };
  useSubscription(
    () =>
      setSubPageCreator({
        create: (hostId, rowId, kind) => subPageImpl.current!.create(hostId, rowId, kind),
        rename: (id, title) => subPageImpl.current!.rename(id, title),
        open: (id, origin) => subPageImpl.current!.open(id, origin),
      }),
    [],
  );
  return { liveSpaces, currentSpaceId, newBlankPage, emptyPageToDatabase: canConvert ? emptyPageToDatabase : undefined, converting, newPageFromNavigation, addPage, namedPageSpace, createNamedPage, filePagesCreated, filePages, setSheetDatabases, filesDrop, setFilesDrop, dropFilesOnDatabase, sheetDatabases, fileDrop, setFileDrop, fileUploadDialog, setFileUploadDialog, uploadFilePages, pickFilePages, folderTrees, pickFolderTree, folderDrop, setFolderDrop, downloadFolder, createLibraryPage, subPageImpl, subPageCreator };
}
export type AddPage = ReturnType<typeof useAddPage>;
