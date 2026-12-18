import { dockState, evictDock, serverDockState, subscribeDock } from "@/modules/ui/side-dock";
import { useState, useRef, useSyncExternalStore } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { PaletteHandleState } from "../use-palette-handle";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
export function useSidePanels({ dialogs, frames, paletteHandle, prefs }: { dialogs: ShellDialogs; frames: ShellFrames; paletteHandle: PaletteHandleState; prefs: ShellPreferences }) {
  "use no memo";
  const { ask, setAsk, comments, setComments } = dialogs;
  const { commentsAbove, setCommentsReveal } = prefs;
  const { askNarrowWindow, askPinned, desktopCollapsed, setDesktopCollapsed, setMobile } = frames;
  const { palette } = paletteHandle;
  // "KI fragen" (#59): a panel beside the page, not a dialog. Every entry
  // point (sidebar, command palette, search, shortcut) opens it this way.
  const askRef = useRef(ask);
  const openAsk = (question: string) => {
    setMobile(false);
    setAskMounted(true);
    setComments(false);
    evictDock();
    setAsk({ question, n: Date.now() + Math.random() });
  };
  // The panel and the comments share the right edge: opening one closes
  // the other, so neither squeezes the page or covers the other.
  const askOpen = !!ask;
  const [askMounted, setAskMounted] = useState(false);
  // The panel was open when the comments moved above the text: closed, and
  // the comments there brought into view.
  if (comments && commentsAbove) {
    setComments(false);
    setCommentsReveal((n) => n + 1);
  }
  // Comments above the text (#1282): the speech bubble (and the menu, the
  // palette, the shortcut) brings them into view instead of opening the
  // panel, which leaves the AI panel and the dock as they are.
  const showCommentsPanel = () => {
    if (commentsAbove) {
      setCommentsReveal((n) => n + 1);
      return;
    }
    setAsk(null);
    evictDock();
    setComments(true);
  };
  // The docked side panel of a record or a PDF (#392, modules/app-shell/side-dock.ts)
  // takes the same edge: opening it closes the other two.
  const dock = useSyncExternalStore(subscribeDock, dockState, serverDockState);
  useSubscription(() => {
    let owner: string | undefined;
    const changed = () => {
      const next = dockState()?.owner;
      if (next === owner) return;
      owner = next;
      if (next === undefined) return;
      setAsk(null);
      setComments(false);
      if (palette.current?.isOpen()) palette.current.close();
    };
    const stop = subscribeDock(changed);
    changed();
    return stop;
  }, [setComments, palette, setAsk]);
  // Narrow wide screens (an iPad, a small window): the panel lies over the
  // page; pinned beside it, the sidebar makes room while the panel is open
  // and comes back when it closes or lies over the page again – unless the
  // person changed it in between.
  const askDockedNarrow = askOpen && askPinned && askNarrowWindow;
  const [askCollapsed, setAskCollapsed] = useState(false);
  const [askNarrowSeen, setAskNarrowSeen] = useState<boolean | null>(null);
  if (askNarrowSeen !== askDockedNarrow) {
    const mounting = askNarrowSeen === null;
    setAskNarrowSeen(askDockedNarrow);
    if (askDockedNarrow) {
      if (!desktopCollapsed) {
        if (!mounting) setAskCollapsed(true);
        setDesktopCollapsed(true);
      }
    } else if (askCollapsed) {
      setAskCollapsed(false);
      setDesktopCollapsed(false);
    }
  }
  if (!desktopCollapsed && askCollapsed) setAskCollapsed(false);
  return { askRef, openAsk, askMounted, showCommentsPanel, dock };
}
export type SidePanels = ReturnType<typeof useSidePanels>;
