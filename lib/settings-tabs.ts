// The tabs of long settings sections (components/settings/settings-tabs.tsx)
// and which tab each anchor of the section belongs to. Every tab has its own
// address (#settings/<section>/<tab>, #settings/instance/<section>/<tab>);
// an address of a card or row inside a tab (from the search, the docs, a
// hint) opens that tab and scrolls to it. Tab ids never equal an element id
// of their section, so choosing a tab does not scroll. Plain data –
// tests/settings-tabs.test.ts checks that every anchor of these sections
// (registry entries and links in the code) has its tab.
import type { SettingsArea } from "./settings-sections";

export type SettingsTabDef = { id: string; anchors: readonly string[] };
export type SectionTabs = { area: SettingsArea; section: string; tabs: readonly SettingsTabDef[] };

const define = <T extends SectionTabs>(def: T) => def;

export const SECTION_TABS = {
  // Administration → Name & Version (components/settings/admin/general.tsx).
  general: define({
    area: "admin",
    section: "general",
    tabs: [
      { id: "basics", anchors: ["instance", "version"] },
      { id: "brand", anchors: ["branding", "branding-logo", "branding-icon", "branding-background", "branding-app-name", "branding-profiles"] },
      { id: "features", anchors: ["modules-off", "instance-feature-assistant", "modules-default"] },
      { id: "new-accounts", anchors: ["editor", "toolbar-layout-default", "starter"] },
      { id: "calls", anchors: ["calls-media"] },
      { id: "mail", anchors: ["mail-client"] },
      { id: "file", anchors: ["settings-file"] },
    ],
  }),
  // Administration → KI (components/settings/admin/ai.tsx).
  ai: define({
    area: "admin",
    section: "ai",
    tabs: [
      { id: "provider", anchors: ["ai-admin", "ai-switch", "ai-device", "ai-provider", "ai-who", "ai-access", "ai-instructions", "ai-allowed", "ai-semantic"] },
      { id: "quotas-prices", anchors: ["quotas", "quota-limits", "ai-prices"] },
      { id: "usage", anchors: ["quota-usage", "ai-statistics"] },
    ],
  }),
  // Administration → Angriffe & Vorfälle (components/settings/admin/security-center.tsx).
  // An incident's own page (…/threats/incident/<id>) has no tabs.
  threats: define({
    area: "admin",
    section: "threats",
    tabs: [
      { id: "overview", anchors: ["incidents"] },
      { id: "events-sessions", anchors: ["events", "sessions", "access"] },
      { id: "blocks-rules", anchors: ["addresses", "blocks", "setup"] },
    ],
  }),
  // Administration → Speicher & Sicherung (components/settings/admin/storage.tsx).
  storage: define({
    area: "admin",
    section: "storage",
    tabs: [
      { id: "backups", anchors: ["backup-overview", "backup-list", "backup", "sftp-backup", "instance-backup"] },
      { id: "space", anchors: ["storage-chart", "usage", "contents", "sftp-space"] },
      { id: "move-restore", anchors: ["instance-move", "move-in", "restore"] },
    ],
  }),
  // Einstellungen → Benachrichtigungen (components/settings/user/notifications.tsx).
  notifications: define({
    area: "settings",
    section: "notifications",
    tabs: [
      { id: "what", anchors: ["kinds"] },
      { id: "channels", anchors: ["notification-sound", "task-done-sound", "messengers", "weekly-digest", "push", "desktop-notification-test", "push-test", "freebusy"] },
    ],
  }),
  // Einstellungen → Darstellung & Sprache (components/settings/user/appearance.tsx).
  appearance: define({
    area: "settings",
    section: "appearance",
    tabs: [
      {
        id: "display",
        anchors: [
          "language",
          "ui-language",
          "clock",
          "week-numbers",
          "color-theme",
          "whiteboard-canvas",
          "motion",
          "corners",
          "workspace-look",
          "font",
          "text-size",
          "page-icon",
          "external-link-icon",
          "vocabulary-marks",
          "google-embeds",
          "nextcloud-embeds",
          "discovery",
          "discovery-related",
          "discovery-backlinks",
          "discovery-mentions",
          "discovery-linked",
          "discovery-spaces",
          "discovery-group",
          "discovery-mention-look",
          "discovery-record-place",
          "subpage-list",
          "edge-swipe",
        ],
      },
      { id: "navigation", anchors: ["sidebar", "sidebar-tabs", "sidebar-tools", "start", "start-screen", "page-open", "page-mode"] },
      // Themes (docs/specs/themes.md, components/settings/user/themes.tsx).
      { id: "theme-gallery", anchors: ["themes", "theme-choice", "workspace-theme-default", "theme-editor"] },
      {
        id: "editing",
        anchors: [
          "editor",
          "text-menu",
          "formatting-toolbar",
          "toolbar-layout",
          "full-width-pages",
          "strike-done-tasks",
          "postpone-options",
          "comment-margin",
          "page-comments",
          "quote-shortcut",
          "block-handles",
          "line-numbers",
          "drawio-theme",
          "drawio-ui",
          "help",
          "keyboard-shortcuts",
          "introduction",
          "update-notes",
          "whats-new",
        ],
      },
    ],
  }),
} as const;

export type TabbedSection = keyof typeof SECTION_TABS;

// The tab an anchor opens: a tab's own id, the tab holding that card or
// row, else the first tab.
export function tabOfAnchor(def: SectionTabs, anchor: string | null | undefined): string {
  if (anchor) {
    for (const tab of def.tabs) if (tab.id === anchor || tab.anchors.includes(anchor)) return tab.id;
  }
  return def.tabs[0].id;
}

// Whether the anchor names a tab itself (not a card inside one).
export const isTabAnchor = (def: SectionTabs, anchor: string | null | undefined) => !!anchor && def.tabs.some((tab) => tab.id === anchor);
