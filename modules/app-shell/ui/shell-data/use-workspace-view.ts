import { setCanCreatePages } from "@/modules/workspaces/ui/create-rights";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useState, useMemo } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { setLinkTargetPages } from "@/modules/editor-kit/ui/page-link-icons-store";
import { setMentionTags } from "@/modules/documents/ui/tag-mention-store";
import { onAppCacheClear as subscribeToAppCacheClear } from "@/modules/shared/swr-cache";
import type { Bootstrap, Page } from "@/modules/shared/types";
import { compactHeaderOn } from "@/modules/database-model/compact-header";
import { useDecryptedTitles } from "@/modules/auth/ui/e2ee";
import { useE2ee } from "@/modules/auth/ui/e2ee-store";
import { tabTitle, type TabPlace } from "@/modules/app-shell/tab-title";
import { boardFillsPage } from "@/modules/whiteboards/whiteboard-title-card";
import type { PageDataState } from "./use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { OpenPageView } from "../page-view/use-open-page-view";
import type { Places } from "../navigation/use-places";
export function useWorkspaceView({ core, dialogs, env, pageView, places }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; pageView: OpenPageView; places: Places }) {
  "use no memo";
  const { boot, data, refreshInBackground, screen, signedOut } = core;
  const { sourcePage } = dialogs;
  const { t } = env;
  const { mayEdit, reading } = pageView;
  const { collectionId, libraryPlace, subspaceId } = places;
  // Encrypted titles are decrypted here, in the browser, once unlocked.
  const titledPages = useDecryptedTitles(boot.pages, boot.spaces);
  // The record open in the database page (modules/screens/ui/database-view.tsx,
  // #231): the breadcrumb's last segment; "full": shown as a page of its
  // own, in place of the database's title and actions.
  const [recordView, setRecordView] = useState<{ rowId: string; title: string; icon: string; full: boolean } | null>(null);
  const recordFull = screen === "page" && data?.page.kind === "database" && !!recordView?.full;
  const e2eeState = useE2ee();
  // The browser tab's title (#1083, modules/app-shell/tab-title.ts): the open page's or
  // record's title as shown, a screen's name; in end-to-end encrypted
  // spaces only the space's name.
  const tabSpace = (id: string | null | undefined): { name: string; encrypted?: number } | undefined => (id ? boot.spaces.find((sp) => sp.id === id) : undefined);
  const tabPlaceNow = ((): TabPlace | null => {
    const view = (name: string): TabPlace => ({ kind: "view", name });
    switch (screen) {
      case "page": {
        if (!data) return null;
        const space = tabSpace(data.encrypted?.spaceId || data.page.space_id);
        if (data.encrypted || space?.encrypted) return { kind: "page", encrypted: true, spaceName: space?.name || "" };
        if (data.page.kind === "database" && recordView) return { kind: "page", title: recordView.title };
        return { kind: "page", title: data.page.title };
      }
      case "library": {
        const space = tabSpace(libraryPlace?.spaceId);
        if (space?.encrypted) return { kind: "page", encrypted: true, spaceName: space.name };
        const book = libraryPlace?.bookId ? titledPages.find((p) => p.id === (libraryPlace.chapterId || libraryPlace.bookId)) : undefined;
        return book ? { kind: "page", title: book.title } : view(space?.name || t("Bibliothek", "Library"));
      }
      case "subspace": {
        const space = tabSpace(subspaceId);
        return view(space?.name || t("Unterbereich", "Sub-space"));
      }
      case "collection":
        return view(boot.collections?.find((c) => c.id === collectionId)?.name || t("Sammlung", "Collection"));
      case "settings":
        return view(t("Einstellungen", "Settings"));
      case "inbox":
        return view(t("Posteingang", "Inbox"));
      case "tasks":
        return view(t("Meine Aufgaben", "My tasks"));
      case "tags":
        return view(t("Tags", "Tags"));
      case "graph":
        return view(t("Graph", "Graph"));
      case "media":
        return view(t("Medien", "Media"));
      case "study":
        return view(t("Lernen", "Study"));
      case "trash":
        return view(t("Papierkorb", "Trash"));
      case "chat":
        return view(t("Chat", "Chat"));
      case "meetings":
        return view(t("Meetings", "Meetings"));
      case "home":
        return view(t("Startseite", "Home"));
      default:
        return null;
    }
  })();
  const browserTabTitle = tabTitle(tabPlaceNow, {
    workspaceName: boot.workspace.name,
    multipleWorkspaces: boot.workspaces.length > 1,
    untitled: t("Ohne Titel", "Untitled"),
    encryptedSpace: t("Verschlüsselter Bereich", "Encrypted space"),
  });
  // The library shown (#329) and the library the open page belongs to (its
  // book navigation): only spaces switched to "Als Bibliothek anzeigen".
  const librarySpace = screen === "library" && libraryPlace ? boot.spaces.find((sp) => sp.id === libraryPlace.spaceId && !sp.deleted_at) : undefined;
  // "Bibliothek" in the main navigation: once a space one sees is a library.
  const hasLibrary = boot.spaces.some((sp) => sp.library && !sp.deleted_at);
  // Shelves whose access the person may change ("Wer sieht dieses Regal?").
  const manageableSpaces = useMemo(() => new Set((boot.managedSpaces || []).map((sp) => sp.id)), [boot.managedSpaces]);
  // The spaces the person may write in (#909, modules/workspaces/permissions.ts
  // writableSpaceIds); without the list (older servers) the workspace role.
  const writableSpaces = useMemo(() => (boot.writableSpaces ? new Set(boot.writableSpaces) : null), [boot.writableSpaces]);
  const pageLibrary = screen === "page" && data && !data.journalDay ? boot.spaces.find((sp) => sp.id === data.page.space_id && sp.library) : undefined;
  // A whiteboard fills the page, its head in a card over the board (#994).
  const boardFull = screen === "page" && !!data && boardFillsPage(data.page, data);
  // "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts): the title in the view
  // tabs' row; a locked database (its lock screen) keeps the full head.
  const compactHead = screen === "page" && !!data && !data.locked && compactHeaderOn(data.page, data.database?.settings);
  // Drafts of saved templates (#461) are opened from the templates only:
  // not in the tree, the pickers or the lists.
  const activePages = useMemo(() => titledPages.filter((p) => !p.deleted_at && !p.template_draft), [titledPages]);
  // Database pickers group by space and name twins apart (#520).
  const databaseLabels = useMemo(() => ({ spaces: boot.spaces.filter((sp) => !sp.deleted_at).map((sp) => ({ id: sp.id, name: sp.name })), pages: activePages }), [boot.spaces, activePages]);
  // The tree's levels in one pass: sub pages per parent, top-level pages
  // per space ("space:<id>") – no search through all pages per row.
  const treeIndex = useMemo(() => {
    // Archived pages (#806) stay readable but leave the tree.
    const treePages = activePages.filter((p) => !p.archived_at);
    const ids = new Set(treePages.map((p) => p.id));
    // Pages below a record (#231) sit below the record ("row:<db>:<row>"),
    // when the record is readable; otherwise below the database.
    const records = new Set((boot.recordParents || []).map((r) => `${r.pageId}:${r.rowId}`));
    const index = new Map<string, Page[]>();
    for (const p of treePages) {
      const key =
        p.parent_id && ids.has(p.parent_id)
          ? p.parent_row_id && records.has(`${p.parent_id}:${p.parent_row_id}`)
            ? `row:${p.parent_id}:${p.parent_row_id}`
            : p.parent_id
          : `space:${p.space_id}`;
      const list = index.get(key);
      if (list) list.push(p);
      else index.set(key, [p]);
    }
    return index;
  }, [activePages, boot.recordParents]);
  // The records of a database that have sub-pages, by title.
  const recordItems = useMemo(() => {
    const byDatabase = new Map<string, NonNullable<Bootstrap["recordParents"]>>();
    for (const r of boot.recordParents || []) {
      if (!treeIndex.has(`row:${r.pageId}:${r.rowId}`)) continue;
      byDatabase.set(r.pageId, [...(byDatabase.get(r.pageId) || []), r]);
    }
    for (const list of byDatabase.values()) list.sort((a, b) => (a.title || "").localeCompare(b.title || "", LOCALE_TAG));
    return byDatabase;
  }, [boot.recordParents, treeIndex]);
  const editable = mayEdit && !reading;
  const sourceOpen = !!data && data.page.kind === "document" && !data.locked && sourcePage === data.page.id;
  // The page's text is the document editor, with block handles while
  // editable: its head starts where the text starts, the handles' room
  // left of it (#603, .with-block-room in app/globals.css). The same
  // cases as the views below.
  const blockRoom =
    !!data &&
    editable &&
    !data.locked &&
    !data.encrypted &&
    !(
      data.page.kind === "database" ||
      (data.page.kind === "journal" && !!data.journal) ||
      (data.page.kind === "notebook" && !!data.notebook) ||
      (data.page.kind === "dashboard" && !!data.dashboard) ||
      (data.page.kind === "workflow" && !!data.workflow) ||
      (data.page.kind === "whiteboard" && !!data.whiteboard)
    );
  const canCreate = boot.workspace.role !== "viewer" && !boot.workspace.guest;
  const writesIn = (spaceId: string) => canCreate && (!writableSpaces || writableSpaces.has(spaceId));
  const favorites = activePages.filter((p) => boot.favorites.includes(p.id));
  // Journals whose "Heute" link is a favourite (#537), at the journal's
  // place among the favourites.
  const todayFavorites = activePages.filter((p) => p.kind === "journal" && !!boot.todayFavorites?.includes(p.id));
  // The journal whose "Heute" favourite the open page (the journal or one
  // of its days) can add or remove.
  const todayJournal = data?.page.kind === "journal" ? data.page : data?.journalDay ? activePages.find((p) => p.id === data.journalDay!.journalId) : undefined;
  const shareSpace = boot.spaces.find((s) => s.id === data?.page.space_id);
  // Links in documents show the icons of these pages (#96) and follow
  // their changes like titles do (modules/editor-kit/ui/page-link-icons.tsx).
  // Tags in the text (#984, modules/documents/ui/tag-mention-view.tsx): their look and where they lead.
  // Editors deep below read whether pages may be created here (#118).
  useSubscription(() => {
    if (signedOut) return () => {};
    setLinkTargetPages(activePages);
    setMentionTags(boot.taxonomy?.tags ?? []);
    setCanCreatePages(canCreate);
    return subscribeToAppCacheClear(() => {
      setLinkTargetPages([]);
      setMentionTags([]);
      setCanCreatePages(false);
    });
  }, [activePages, boot.taxonomy, canCreate, signedOut]);
  // A page created from inside a document (a table turned into a database,
  // #118) shows in the sidebar at once instead of on the next poll.
  useWindowListener("flowplan:pages-changed", refreshInBackground);
  // The person picked another AI model (#538, modules/ai/ui/ai-model-choice.tsx).
  useWindowListener("flowplan:ai-changed", refreshInBackground);
  const encryptedSpaces = useMemo(() => new Set(boot.spaces.filter((sp) => (sp as { encrypted?: number }).encrypted).map((sp) => sp.id)), [boot.spaces]);
  return { titledPages, recordView, setRecordView, recordFull, e2eeState, browserTabTitle, librarySpace, hasLibrary, manageableSpaces, writableSpaces, pageLibrary, boardFull, compactHead, activePages, databaseLabels, treeIndex, recordItems, editable, sourceOpen, blockRoom, canCreate, writesIn, favorites, todayFavorites, todayJournal, shareSpace, encryptedSpaces };
}
export type WorkspaceView = ReturnType<typeof useWorkspaceView>;
