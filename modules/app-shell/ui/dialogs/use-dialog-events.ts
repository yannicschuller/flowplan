import { aiUsable } from "@/modules/ai/client";
import { FLASHCARDS_AI_EVENT, FLASHCARDS_AI_PROBE_EVENT, type AiCardsStart } from "@/modules/ui/ui/flashcards-ai";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { type ContentManagerOpen } from "../lazy-views";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "./use-shell-dialogs";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { ShortcutState } from "../shortcuts/use-shortcut-state";
export function useDialogEvents({ core, dialogs, prefs, shortcutState }: { core: PageDataState; dialogs: ShellDialogs; prefs: ShellPreferences; shortcutState: ShortcutState }) {
  "use no memo";
  const { boot } = core;
  const { setAiCards, setContentManager, setNewWorkspace, setOnboarding } = dialogs;
  const { uiAi } = prefs;
  const { setShortcuts } = shortcutState;
  // Settings → Konto opens the introduction and the shortcut overlay again.
  useWindowListener("flowplan:onboarding", () => setOnboarding(true));
  useWindowListener("flowplan:shortcuts", () => setShortcuts(true));
  // The study view, the editor's text menu, the PDF viewer (openFlashcardsAi).
  useWindowListener(FLASHCARDS_AI_EVENT, (event) => setAiCards(event.detail || {}));
  // Settings → Arbeitsbereich: the content manager of the workspace (#806).
  useWindowListener("flowplan:content-manager", (event) => setContentManager(event.detail || {}));
  // The PDF viewer (outside the workspace's tree) asks whether to offer
  // "Lernkarten erstellen": answered at once on the event's detail.
  const flashcardsUsable = aiUsable(uiAi, "flashcards") && !boot.workspace.guest;
  useWindowListener(FLASHCARDS_AI_PROBE_EVENT, (event) => {
    const detail = event.detail;
    if (detail) detail.available = flashcardsUsable;
  });
  // "Arbeitsbereich erstellen" from elsewhere (Settings → Arbeitsbereich →
  // Allgemein): the configurator opens over it.
  useWindowListener("flowplan:create-workspace", () => setNewWorkspace(true));
}

declare global {
  interface WindowEventMap {
    [FLASHCARDS_AI_EVENT]: CustomEvent<AiCardsStart>;
    "flowplan:content-manager": CustomEvent<ContentManagerOpen>;
    [FLASHCARDS_AI_PROBE_EVENT]: CustomEvent<{ available?: boolean }>;
  }
}
