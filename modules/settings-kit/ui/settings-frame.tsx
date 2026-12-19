"use client";
// How the settings screen is framed (docs/settings-architecture.md): on wide
// screens (768px and up) a large dialog over the app – the person's place
// stays where it was and comes back on close (Escape or ✕); on phones the
// page itself, as before. The hash routes (#settings/…) are the same in both,
// so every address still opens its section.
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { TABLET_UP_MEDIA } from "@/modules/ui/phone-media";
import { leaveTo, recentPlaces } from "../history-nav";
import { parseSettingsHash } from "../settings-sections";

// Where the settings are a dialog: the width the sidebar, the nav and one
// readable column need side by side.
export const SETTINGS_DIALOG_MEDIA = TABLET_UP_MEDIA;

// The place the person came from: the last place visited in this tab that
// is no settings address, else the start page.
export function placeBeforeSettings(): string {
  return recentPlaces().find((place) => !parseSettingsHash(place)) ?? "home";
}

export function closeSettings() {
  leaveTo(placeBeforeSettings());
}

const FrameContext = createContext(false);
// True while the settings are shown as a dialog (wide screens).
export const useSettingsDialog = () => useContext(FrameContext);

export function useSettingsDialogOpen(open: boolean) {
  // The frame is chosen once per opening: a window resized across 768px
  // keeps it, since switching would mount the settings anew and drop what
  // was typed but not saved. On the client the first read decides, so a
  // page rendered on the server still takes the dialog on a wide screen.
  const frame = useMemo(() => {
    let chosen: boolean | undefined;
    return { snapshot: () => open && (chosen ??= window.matchMedia(SETTINGS_DIALOG_MEDIA).matches), subscribe: () => () => {} };
  }, [open]);
  return useSyncExternalStore(frame.subscribe, frame.snapshot, () => false);
}

export function SettingsFrame({ children, wide }: { children: ReactNode; wide: boolean }) {
  const t = useT();
  if (!wide) return <FrameContext.Provider value={false}>{children}</FrameContext.Provider>;
  return (
    <FrameContext.Provider value>
      <Modal open onClose={closeSettings} title={t("Einstellungen & Mitglieder", "Settings & members")} className="settings-modal">
        {children}
      </Modal>
    </FrameContext.Provider>
  );
}
