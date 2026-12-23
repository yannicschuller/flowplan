import { setPageModeOverride } from "@/modules/document-model/read-mode";
import { useOpenMode } from "@/modules/document-model/page-mode-client";
import { PAGE_KIND_MODULE } from "@/modules/instance/feature-modules";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { PaletteHandleState } from "../use-palette-handle";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { ShortcutState } from "../shortcuts/use-shortcut-state";
export function useOpenPageView({ core, env, frames, paletteHandle, prefs, shortcutState }: { core: PageDataState; env: ShellEnvironment; frames: ShellFrames; paletteHandle: PaletteHandleState; prefs: ShellPreferences; shortcutState: ShortcutState }) {
  "use no memo";
  const { boot, data, dataRef, notify, readHtml, screenRef } = core;
  const { t } = env;
  const { setPresenting, tabs, wideRef } = frames;
  const { openSearch, palette } = paletteHandle;
  const { offModules } = prefs;
  const { setShortcuts } = shortcutState;
  // Editing or reading by default (#938, modules/document-model/page-mode-client.ts).
  const openMode = useOpenMode();
  // A page whose kind is switched off for the instance (#386,
  // modules/feature-modules/instance-modules.ts) opens read-only with a notice.
  const offModule = data ? (data.page.journal_date ? "journal" : PAGE_KIND_MODULE[data.page.kind]) : undefined;
  const kindOff = !!offModule && offModules.includes(offModule);
  // May edit the open page – and does, unless it is open for reading.
  const mayEdit = !!data && ["editor", "owner"].includes(data.role) && !data.page.locked && !kindOff;
  const canRead = mayEdit && data?.page.kind === "document";
  // Documents open for reading as the person switched them on this device,
  // else as the space or the personal setting says (#938, modules/shared/page-mode.ts).
  const reading = canRead && openMode({ id: data!.page.id, spaceId: data!.page.space_id, offline: data!.page.offline }) === "read";
  const toggleReading = () => {
    if (!data || !canRead) return;
    setPageModeOverride(data.page.id, reading ? "edit" : "read");
  };
  // Open page comments (not those of database rows), counted on the comments
  // button that phones show only then.
  const openComments = data ? data.comments.filter((c) => !c.row_id && !c.resolved).length : 0;
  // The open document as slides (modules/documents/ui/presentation.tsx).
  const startPresentation = () => {
    const d = dataRef.current;
    if (!d || screenRef.current !== "page" || d.page.kind !== "document" || d.locked) {
      notify(t("Präsentieren geht mit einem geöffneten Dokument.", "Presenting works with an open document."));
      return;
    }
    palette.current?.hide();
    setShortcuts(false);
    setPresenting({ html: readHtml(), title: d.page.title || t("Ohne Titel", "Untitled") });
  };
  // On a display of the workspace (#1479), where one is opened for it.
  const presentDisplays = !!boot.instance?.presentDisplays;
  const splitShown = !!tabs.side;
  // The tab bars: from two tabs on, or with two frames (#279). Only the
  // frames on screen count: a narrow window hides the right one, and its
  // tabs alone must not bring the bar back over a single tab (#291).
  const tabBars = tabs.on && !!tabs.layout && (splitShown || tabs.layout.frames[0].tabs.length > 1);
  // The quick search in split mode: the chosen page opens next to this one.
  const openSplitSearch = () => {
    if (!wideRef.current) {
      notify(t("Die geteilte Ansicht braucht ein Fenster breiter als 1024 Pixel.", "Split view needs a window wider than 1024 pixels."));
      return;
    }
    openSearch({ split: true });
  };
  return { kindOff, mayEdit, canRead, reading, toggleReading, openComments, startPresentation, presentDisplays, splitShown, tabBars, openSplitSearch };
}
export type OpenPageView = ReturnType<typeof useOpenPageView>;
