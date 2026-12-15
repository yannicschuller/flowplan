"use client";
// Settings → Darstellung & Sprache → Seitenleiste (#589,
// modules/shared/sidebar-tools-pref.ts): a checkbox per symbol of the sidebar's bottom
// row. Each change is saved at once (profile.sidebarTools, all devices);
// "Alle anzeigen" shows every symbol again. The row's own menu ("Leiste
// anpassen …", modules/app-shell/ui/sidebar-tools.tsx) leads here. Above it
// "Seitenleiste mit Tabs" (#1082, modules/shared/sidebar-tabs-pref.ts, all devices).
import { Cards, GearSix, Graph, Images, Question, SquaresFour, Tag, Trash, type Icon } from "@phosphor-icons/react";
import { SIDEBAR_TOOL_IDS, setSidebarToolShown, type SidebarToolId } from "@/modules/shared/sidebar-tools-pref";
import { saveHiddenSidebarTools, useHiddenSidebarTools } from "@/modules/ui/sidebar-tools-pref-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, Switch } from "@/modules/ui/ui/form-primitives";
import { setSidebarTabsLocal, sidebarTabsPref, useSidebarTabsPref } from "@/modules/chat/sidebar-tabs-pref-client";
import { useSettingsSave, useUserSettings } from "../user-context";

type Say = (de: string, en: string) => string;
// The names and symbols of the row (as in modules/app-shell/ui/workspace-app.tsx).
export function sidebarToolNames(t: Say) {
  return {
    templates: { label: t("Vorlagen", "Templates"), icon: SquaresFour },
    media: { label: t("Medien", "Media"), icon: Images },
    study: { label: t("Lernen", "Study"), icon: Cards },
    tags: { label: t("Tags", "Tags"), icon: Tag },
    graph: { label: t("Graph", "Graph"), icon: Graph },
    trash: { label: t("Papierkorb", "Trash"), icon: Trash },
    settings: { label: t("Einstellungen", "Settings"), icon: GearSix },
    shortcuts: { label: t("Hilfe & Feedback", "Help & feedback"), icon: Question },
  } satisfies Record<SidebarToolId, { label: string; icon: Icon }>;
}

export function SidebarToolsSettings() {
  const t = useT();
  const { mutate } = useUserSettings();
  const hidden = useHiddenSidebarTools();
  const [status, run] = useSettingsSave();
  const names = sidebarToolNames(t);
  const tabs = useSidebarTabsPref();
  const [tabsStatus, runTabs] = useSettingsSave();
  const chooseTabs = (on: boolean) => {
    const before = sidebarTabsPref();
    setSidebarTabsLocal(on);
    runTabs(async () => {
      try {
        await mutate({ action: "profile.sidebarTabs", sidebarTabs: on });
      } catch (e) {
        setSidebarTabsLocal(before);
        throw e;
      }
    });
  };
  const save = (next: SidebarToolId[]) => run(() => saveHiddenSidebarTools(next, (delta) => mutate({ action: "profile.sidebarTools", ...delta })));
  return (
    <SettingGroup id="sidebar" title={t("Seitenleiste", "Sidebar")}>
      <SettingRow
        anchor="sidebar-tabs"
        label={t("Seitenleiste mit Tabs", "Sidebar with tabs")}
        description={t(
          "Unter der Navigation wechseln Tabs zwischen Seiten, Chat und Kalender – jeder mit der ganzen Höhe der Seitenleiste. Chat und Kalender erscheinen nur, wenn sie eingeschaltet sind. Mit der rechten Maustaste auf die Tabs (auf Touchscreens lange drücken) blendest du Tabs ein und aus – auch „Aufgaben“ und „Favoriten“ –, und du ziehst sie in eine andere Reihenfolge. Aus: alles untereinander in einer Liste. Gilt auf allen Geräten.",
          "Below the navigation, tabs switch between pages, chat and calendar – each with the sidebar's whole height. Chat and calendar only show while they are on. Right-click the tabs (long-press on touch screens) to show or hide tabs – also “Tasks” and “Favourites” – and drag them into another order. Off: everything in one list. Applies on all devices.",
        )}
      >
        <SaveState status={tabsStatus} />
        <Switch checked={tabs} label={t("Seitenleiste mit Tabs", "Sidebar with tabs")} onChange={chooseTabs} />
      </SettingRow>
      <SettingRow
        anchor="sidebar-tools"
        wide
        label={t("Symbole unten in der Seitenleiste", "Symbols at the bottom of the sidebar")}
        description={t(
          "Was du abwählst, verschwindet aus der Leiste – oder du klickst mit der rechten Maustaste auf ein Symbol (auf Touchscreens lange drücken) und wählst „Aus Leiste ausblenden“. Du erreichst es weiter über die Schnellsuche, und „Einstellungen“ steht dann im Menü oben links und auf dem Handy unter „Mehr“. Gilt auf allen Geräten.",
          "What you untick leaves the toolbar – or right-click a symbol (long-press it on touch screens) and choose “Hide from toolbar”. It stays reachable through the quick search, and “Settings” then shows in the menu at the top left and on phones under “More”. Applies on all devices.",
        )}
      >
        <div className="sidebar-tools-choice display-grid gap-fixed-10">
          <ul role="group" aria-label={t("Symbole unten in der Seitenleiste", "Symbols at the bottom of the sidebar")}>
            {SIDEBAR_TOOL_IDS.map((id) => {
              const { label, icon: ToolIcon } = names[id];
              return (
                <li key={id}>
                  <label className="toolbar-layout-check">
                    <input type="checkbox" checked={!hidden.includes(id)} onChange={(e) => save(setSidebarToolShown(hidden, id, e.target.checked))} />
                    <ToolIcon size={18} aria-hidden />
                    <span>{label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="sidebar-tools-choice-actions flex items-center gap-fixed-8 min-h-fixed-28">
            <SaveState status={status} />
            {hidden.length > 0 && (
              <button type="button" className="button compact" onClick={() => save([])}>
                {t("Alle anzeigen", "Show all")}
              </button>
            )}
          </div>
        </div>
      </SettingRow>
    </SettingGroup>
  );
}
