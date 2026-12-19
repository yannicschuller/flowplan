import { z } from "zod";
import { elementOf } from "@/modules/ui/dom-target";
import { syncThemeColor } from "@/modules/appearance/theme";
import { transitionView } from "@/modules/app-shell/view-transition";
import type { CollectionInfo } from "@/modules/search/collections";
import { useState, useCallback, useMemo, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { showUndo } from "@/modules/ui/ui/toast";
import { useCenterPage } from "../use-center-page";
import { shownLook as lookShown } from "@/modules/appearance/workspace-theme";
import { runWorkspaceAction } from "../background-tasks";
import type { Screen } from "../screen";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import type { PageOpening } from "./use-open-page";
import type { Places } from "./use-places";
export function useNavigation({ core, dialogs, env, frames, pageOpening, places }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; pageOpening: PageOpening; places: Places }) {
  "use no memo";
  const { act, boot, keepNavOnce: keepNavOnceRef, screenRef, setScreen } = core;
  const { t } = env;
  const { setMobile, tabs, toPlace, wide } = frames;
  const { openPage } = pageOpening;
  const { setInboxPanel } = dialogs;
  const { collectionId, setCollectionDraft, setLibraryPlace } = places;
  // A page in the other frame (the split view, #279): "In geteilter Ansicht
  // öffnen", the search for it, a page dropped at the right edge. Without
  // tabs (phones) it opens normally; between 768 and 1024 px in a new tab.
  const tabsRef = useRef(tabs);
  const openSplit = useCallback((id: string, from?: number) => {
    if (!tabsRef.current.on) return runWorkspaceAction(openPage(id));
    tabsRef.current.openPlace(`page=${id}`, "side", from);
  }, [openPage]);
  // A page in the middle (#859, modules/app-shell/ui/center-page.tsx): the
  // three ways to open a page are its hook's (use-center-page.ts).
  const besideRoom = wide && tabs.on;
  const { centerId, setCenterId, centerFocusBack, openPageAs, openPageByClick } = useCenterPage({ besideRoom, openPage, openSplit });
  // Right-click on a page of an overview (an element with data-open-page):
  // the three ways (modules/app-shell/ui/open-as-menu.tsx).
  const [openAsMenu, setOpenAsMenu] = useState<{ x: number; y: number; id: string; title: string; origin: HTMLElement } | null>(null);
  useDocumentListener("contextmenu", (event) => {
    const origin = elementOf(event.target)?.closest<HTMLElement>("[data-open-page]");
    const id = origin?.dataset.openPage;
    if (!origin || !id || event.defaultPrevented) return;
    event.preventDefault();
    const box = origin.getBoundingClientRect();
    setOpenAsMenu({ x: event.clientX || box.left + 12, y: event.clientY || box.bottom, id, title: origin.dataset.openTitle || origin.textContent?.trim() || "", origin });
  });
  // `keepNav`: the drawer on phones stays open – a workspace switched in
  // the sidebar shows its pages there to pick one (see switchWorkspace).
  function go(s: Screen, keepNav = false) {
    // A command picked after the "+" of the tab bar: the screen opens in
    // the new tab, not in the one in front.
    if (toPlace(s)) return;
    // The inbox is a panel over the page; the phone keeps its own screen.
    if (s === "inbox" && !isPhoneLayout()) {
      setInboxPanel(true);
      if (!keepNav) setMobile(false);
      return;
    }
    screenRef.current = s;
    transitionView(
      () => {
        setScreen(s);
        if (!keepNav) setMobile(false);
      },
      { kind: "page" },
    );
    if (keepNav && location.hash !== `#${s}`) keepNavOnceRef.current = true;
    location.hash = s;
  }
  // The library's start with all shelves (#library).
  function openLibraryHome() {
    setLibraryPlace(null);
    go("library");
  }
  // Collections (#86): open, create, duplicate, delete (with undo), order.
  const openCollection = (id: string) => {
    location.hash = `collection/${id}`;
  };
  const newCollection = (query = "") => setCollectionDraft({ name: "", icon: "", query, shared: false });
  const duplicateCollection = async (c: CollectionInfo) => {
    const result = z.object({ id: z.string() }).safeParse(await act({ action: "collection.duplicate", collectionId: c.id })).data;
    if (result?.id) openCollection(result.id);
  };
  const deleteCollection = async (c: CollectionInfo) => {
    if (!(await act({ action: "collection.delete", collectionId: c.id }))) return;
    if (screenRef.current === "collection" && collectionId === c.id) go("home");
    showUndo(t(`Sammlung „${c.name}“ gelöscht.`, `Collection “${c.name}” deleted.`), () => act({ action: "collection.restore", collectionId: c.id }));
  };
  const reorderCollections = (order: string[]) => runWorkspaceAction(act({ action: "collection.reorder", workspaceId: boot.workspace.id, order }));
  // The browser's bars in the background of the workspace's look (#691),
  // or Flowplan's, or the person's own (#796).
  const shownLook = useMemo(
    () => lookShown({ look: boot.look, plainLook: boot.plainLook, lookChoice: boot.lookChoice, personalLook: boot.personalLook }),
    [boot.look, boot.plainLook, boot.lookChoice, boot.personalLook],
  );
  const syncedLook = useRef<typeof shownLook | undefined>(undefined);
  useLayoutSync(() => {
    if (!document.head || syncedLook.current === shownLook) return;
    syncThemeColor();
    syncedLook.current = shownLook;
  }, [shownLook]);
  return { tabsRef, openSplit, besideRoom, centerId, setCenterId, centerFocusBack, openPageAs, openPageByClick, openAsMenu, setOpenAsMenu, go, openLibraryHome, openCollection, newCollection, duplicateCollection, deleteCollection, reorderCollections, shownLook };
}
export type Navigation = ReturnType<typeof useNavigation>;
