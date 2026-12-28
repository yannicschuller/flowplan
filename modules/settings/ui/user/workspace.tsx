"use client";
// Settings → Arbeitsbereich → Allgemein: name and icon, the workspace as a
// library (#564), the default for the panels below pages and records
// (#1015), the content upkeep (#806, owners), inbound e-mail
// (owners), and – in the danger zone at the end – leaving and deleting.
import { useState } from "react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { confirmOf, CONTROL, SaveState, type SaveStatus } from "@/modules/ui/ui/form-primitives";
import { WorkspaceIconPicker } from "@/modules/workspaces/ui/workspace-icon";
import { InboundMailSettings } from "@/modules/capture/ui/inbound-mail-settings";
import { WorkspaceLifecycle } from "@/modules/workspaces/ui/workspace-lifecycle";
import { settingsError, useSettingsSaveButton, useUserSettings } from "../user-context";
import { WorkspaceLibrarySettings } from "./workspace-library";
import { WorkspaceDiscoverySettings } from "./workspace-discovery";

export default function WorkspaceSection() {
  const t = useT();
  const { boot, owner, mutate, reload, onError, onWorkspaceExit } = useUserSettings();
  const [name, setName] = useState(boot.workspace.name);
  const [nameStatus, saveName] = useSettingsSaveButton();
  const [iconSaved, setIconSaved] = useState<SaveStatus>({ state: "idle" });
  const update = (body: { name: string } | { icon: string }) => async () => {
    await mutate({ action: "workspace.update", workspaceId: boot.workspace.id, ...body });
    await reload();
  };
  return (
    <>
      <SettingGroup
        id="identity"
        title={t("Name & Symbol", "Name & icon")}
        description={owner ? t("So erscheint der Arbeitsbereich im Umschalter und in Einladungen.", "This is how the workspace appears in the switcher and in invitations.") : t("Nur Eigentümer ändern Name und Symbol.", "Only owners change the name and icon.")}
      >
        <SettingRow label={t("Symbol", "Icon")} description={t("Ein Emoji, ein Symbol oder ein Bild; sonst der erste Buchstabe.", "An emoji, an icon or a picture; otherwise the first letter.")}>
          <WorkspaceIconPicker
            name={boot.workspace.name}
            icon={boot.workspace.icon}
            disabled={!owner}
            save={async (icon) => {
              // The picker shows a failure itself; the row says "saved".
              setIconSaved({ state: "saving" });
              try {
                await update({ icon })();
                setIconSaved({ state: "saved" });
                setTimeout(() => setIconSaved((s) => (s.state === "saved" ? { state: "idle" } : s)), 3000);
              } catch (e) {
                setIconSaved({ state: "idle" });
                throw new Error(settingsError(e));
              }
            }}
          />
          <SaveState status={iconSaved} />
        </SettingRow>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== boot.workspace.name) saveName(update({ name: name.trim() }));
          }}
        >
          <SettingRow label={t("Name", "Name")} id="workspace-name">
            <input id="workspace-name" className={CONTROL.lg} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} disabled={!owner} />
            {owner && (
              <ConfirmButton type="submit" className="button primary" state={confirmOf(nameStatus)} done={t("Gespeichert", "Saved")} disabled={nameStatus.state === "saving" || name.trim() === boot.workspace.name || !name.trim()}>
                {t("Speichern", "Save")}
              </ConfirmButton>
            )}
            <SaveState status={nameStatus} errorOnly />
          </SettingRow>
        </form>
      </SettingGroup>
      {/* The workspace as a library (#564): members see what applies. */}
      {!boot.workspace.guest && <WorkspaceLibrarySettings />}
      {/* The panels below pages and records for every member (#1015). */}
      {!boot.workspace.guest && <WorkspaceDiscoverySettings />}
      {/* The content manager of the whole workspace (#806): opens over the settings. */}
      {owner && (
        <SettingGroup
          id="content-upkeep"
          title={t("Inhaltspflege", "Content upkeep")}
          description={t(
            "Seiten, die lange niemand bearbeitet hat, ohne Besitzer, mit überfälliger Prüfung oder im Archiv – mit Aktionen für viele Seiten auf einmal.",
            "Pages nobody edited for a long time, without an owner, with an overdue review or in the archive – with actions for many pages at once.",
          )}
        >
          <SettingRow label={t("Alle Bereiche", "All spaces")}>
            <button type="button" className="button" onClick={() => window.dispatchEvent(new CustomEvent("flowplan:content-manager", { detail: {} }))}>
              {t("Inhaltspflege öffnen", "Open content upkeep")}
            </button>
            <button type="button" className="button" onClick={() => window.dispatchEvent(new CustomEvent("flowplan:content-manager", { detail: { filter: "overdue" } }))}>
              {t("Überfällige Prüfungen", "Overdue reviews")}
            </button>
          </SettingRow>
        </SettingGroup>
      )}
      {owner && <InboundMailSettings workspaceId={boot.workspace.id} pages={boot.pages} onError={onError} />}
      {/* Another workspace: the configurator of the workspace menu opens over the settings. */}
      {boot.instance?.allowWorkspaceCreation !== false && (
        <SettingGroup
          id="new-workspace"
          title={t("Weiterer Arbeitsbereich", "Another workspace")}
          description={t(
            "Ein eigener Arbeitsbereich mit Zweck, Funktionen, Bereichen, Mitgliedern und Aussehen – Schritt für Schritt, oder nur mit einem Namen.",
            "A workspace of its own with purpose, features, spaces, members and look – step by step, or with just a name.",
          )}
        >
          <SettingRow label={t("Arbeitsbereich erstellen", "Create workspace")}>
            <button type="button" className="button" onClick={() => window.dispatchEvent(new CustomEvent("flowplan:create-workspace"))}>
              {t("Arbeitsbereich erstellen …", "Create workspace …")}
            </button>
          </SettingRow>
        </SettingGroup>
      )}
      <WorkspaceLifecycle key={boot.workspace.id} boot={boot} onExit={onWorkspaceExit} />
    </>
  );
}
