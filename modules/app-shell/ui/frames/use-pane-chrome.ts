import { usePaneScroll } from "@/modules/app-shell/pane-scroll";
import { useDrawerSwipe } from "../drawer-swipe";
import { useForwardSwipe } from "../forward-swipe";
import { useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useShellDocument, useSoftKeyboard } from "../mobile-tab-bar";
import { useClassicScrollbars } from "../classic-scrollbars";
import { LAST_JOURNAL } from "../journal/last-journal";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellFrames } from "./use-shell-frames";
import type { Places } from "../navigation/use-places";
export function usePaneChrome({ core, frames, places }: { core: PageDataState; frames: ShellFrames; places: Places }) {
  "use no memo";
  const { data, screen } = core;
  const { mobile, setMobile, tabs } = frames;
  const { collectionId, libraryPlace } = places;
  // The journal used last ("Journal: Heute", its shortcut).
  const usedJournal = data?.page.kind === "journal" ? data.page.id : data?.journalDay?.journalId || null;
  useLayoutSync(() => {
    if (!usedJournal) return;
    try {
      window.localStorage.setItem(LAST_JOURNAL, usedJournal);
    } catch {}
  }, [usedJournal]);
  // Phones: the bottom bar steps aside while the keyboard is open.
  const keyboardOpen = useSoftKeyboard();
  // Phones: swipe from the left edge to pull the sidebar in, and back out.
  useDrawerSwipe(mobile, setMobile);
  // In the app, with the left edge on "Zurück": the right edge goes forward (#647).
  useForwardSwipe(mobile);
  // Only the panes scroll, never the document (no rubber band under the bars).
  useShellDocument();
  // Scrollbars that take room: the page keeps the room of its own (#870).
  useClassicScrollbars();
  // Another page – or another place of the app – starts at its top (#224,
  // #262); back and forward bring a place back where it was left in that
  // step (modules/app-shell/pane-scroll.ts). The pane keeps its position across renders:
  // a page whose kept copy (modules/shared/swr-cache.ts) came in at full height at once
  // showed up as far down as the page before. A block or comment link
  // scrolls to its target after this (modules/app-shell/jump.ts); the same page
  // re-rendered keeps its position; the right page of the split view
  // scrolls on its own.
  const mainScroll = useRef<HTMLDivElement>(null);
  // A page still loading is no place yet (null).
  const shownPlace =
    screen === "page"
      ? data
        ? `page:${data.page.id}`
        : null
      : screen === "library"
        ? `library:${libraryPlace?.spaceId ?? ""}:${libraryPlace?.bookId ?? ""}:${libraryPlace?.chapterId ?? ""}`
        : `${screen}:${collectionId ?? ""}`;
  usePaneScroll(mainScroll, shownPlace, tabs.on ? tabs.entryKey : undefined);
  return { keyboardOpen, mainScroll };
}
export type PaneChrome = ReturnType<typeof usePaneChrome>;
