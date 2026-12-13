"use client";
// Settings → Arbeitsbereich → Allgemein → Verwandte Seiten und Rückverweise
// (#1015, modules/shared/discovery-panels.ts): the workspace's default for the panels
// below pages and records – for every member who has not chosen for
// themselves under Darstellung & Sprache. All on by default. Owners change
// it, members see what applies.
import type { DiscoveryPanel } from "@/modules/shared/discovery-panels";
import { saveWorkspaceDiscoveryPanels, useDiscoveryPanelsState } from "@/modules/document-model/discovery-panels-prefs";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { useSettingsSave, useUserSettings } from "../user-context";

export function WorkspaceDiscoverySettings() {
  const t = useT();
  const { boot, owner, mutate } = useUserSettings();
  const { workspace } = useDiscoveryPanelsState();
  const [status, run] = useSettingsSave();
  const change = (panel: DiscoveryPanel, on: boolean) => run(() => saveWorkspaceDiscoveryPanels(mutate, boot.workspace.id, { ...workspace, [panel]: on }));
  const rows: { panel: DiscoveryPanel; anchor: string; label: string; description: string }[] = [
    { panel: "related", anchor: "workspace-discovery-related", label: t("Verwandte Seiten", "Related pages"), description: t("Seiten mit ähnlichem Inhalt, gemeinsamen Verweisen oder Tags.", "Pages with similar content, shared links or tags.") },
    {
      panel: "backlinks",
      anchor: "workspace-discovery-backlinks",
      label: t("Verlinkt von", "Linked from"),
      description: t("Seiten, die hierher verlinken, und bei Einträgen „Verknüpft von“.", "Pages that link here and, for records, the records and pages that link to them."),
    },
    {
      panel: "mentions",
      anchor: "workspace-discovery-mentions",
      label: t("Nicht verlinkte Erwähnungen", "Unlinked mentions"),
      description: t("Seiten, die den Titel nennen, ohne zu verlinken – mit „Verlinken“.", "Pages that mention the title without linking to it – with “Link”."),
    },
  ];
  return (
    <SettingGroup
      id="workspace-discovery"
      title={t("Verwandte Seiten und Rückverweise", "Related pages and backlinks")}
      description={
        owner
          ? t(
              "Was unter Seiten und Einträgen erscheint – als Standard für alle Mitglieder. Wer unter Darstellung & Sprache selbst wählt, behält die eigene Auswahl. Ausgeschaltet wird ein Bereich weder angezeigt noch geladen.",
              "What shows below pages and records – as the default for every member. Whoever chooses for themselves under Appearance & language keeps their own choice. Turned off, a panel is neither shown nor loaded.",
            )
          : t(
              "Nur Eigentümer des Arbeitsbereichs ändern diesen Standard. Unter Darstellung & Sprache wählst du selbst.",
              "Only workspace owners change this default. You choose for yourself under Appearance & language.",
            )
      }
    >
      <SettingRow label={t("Standard für Mitglieder", "Default for members")}>
        <SaveState status={status} />
      </SettingRow>
      {rows.map((row) => (
        <SwitchRow
          key={row.panel}
          anchor={row.anchor}
          label={row.label}
          description={row.description}
          checked={workspace[row.panel]}
          disabled={!owner || status.state === "saving"}
          onChange={(on) => change(row.panel, on)}
        />
      ))}
    </SettingGroup>
  );
}
