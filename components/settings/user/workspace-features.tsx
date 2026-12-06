"use client";
// Settings → Arbeitsbereich → Funktionen (#836, lib/workspace-modules.ts):
// the owners switch building blocks off for this workspace – nobody can
// create anything of them here any more (hidden for every member, refused
// by the server, also through the API and MCP); what exists stays readable
// and editable. Members see the same cards, read-only. Blocks the
// administration switched off for the instance show greyed.
import { useRef, useState } from "react";
import type { FeatureModule } from "@/lib/feature-modules";
import { resolveLevels } from "@/lib/feature-levels";
import { listDelta } from "@/lib/list-delta";
import { setWorkspaceModulesOff, useFeatureModules } from "@/lib/feature-modules-client";
import { useT } from "../../i18n";
import { FeatureCards, useFeatureCounts } from "../../feature-cards";
import { SaveState, SettingGroup, SettingRow, useSaveState } from "../../settings-ui";
import { useUserSettings } from "../user-context";

export default function WorkspaceFeaturesSection() {
  const t = useT();
  const { boot, mutate, owner } = useUserSettings();
  const state = useFeatureModules();
  const [status, run] = useSaveState();
  const [local, setLocal] = useState<FeatureModule[] | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const workspaceId = boot.workspace.id;
  const off = local ?? state.workspaceOff;
  const counts = useFeatureCounts(mutate, owner ? { scope: "workspace", workspaceId } : null);
  const change = (next: FeatureModule[]) => {
    const before = off;
    setLocal(next);
    // Only what changed (#945): merged on the server into the list as it is
    // stored, so a change another owner or tab made meanwhile stays.
    const { hide: turnOff, show: turnOn } = listDelta(before, next);
    void run(async () => {
      const done = queue.current.then(() => mutate({ action: "workspace.modules", workspaceId, turnOff, turnOn }));
      queue.current = done.catch(() => undefined);
      try {
        const saved = (await done) as { workspaceOff: FeatureModule[]; workspaceOffBy: string | null };
        // Every entry point of this browser follows at once.
        setWorkspaceModulesOff(saved.workspaceOff, saved.workspaceOffBy);
        setLocal(null);
      } catch (e) {
        setLocal(before);
        throw e;
      }
    });
  };
  const resolved = resolveLevels({ instanceOff: state.off, workspaceOff: off });
  return (
    <SettingGroup
      id="workspace-modules"
      title={t("Funktionen dieses Arbeitsbereichs", "Features of this workspace")}
      description={t(
        "Ausgeschaltet kann niemand in diesem Arbeitsbereich mehr etwas davon anlegen: Die Einstiege sind für alle Mitglieder weg, und der Server lehnt es ab – auch über die API und MCP. Vorhandenes bleibt lesbar und bearbeitbar. Jede Person kann darüber hinaus für sich selbst ausblenden.",
        "Switched off, nobody in this workspace can create anything of it any more: the ways in are gone for every member, and the server refuses it – also through the API and MCP. What exists stays readable and editable. Everyone can also hide more for themselves.",
      )}
    >
      <SettingRow
        label={owner ? t("In diesem Arbeitsbereich eingeschaltet", "On in this workspace") : t("Nur Eigentümer können das ändern", "Only owners can change this")}
        description={state.workspaceOffBy && state.workspaceOff.length ? t(`Zuletzt geändert von ${state.workspaceOffBy}.`, `Last changed by ${state.workspaceOffBy}.`) : undefined}
      >
        <SaveState status={status} />
      </SettingRow>
      <FeatureCards level="workspace" off={off} resolved={resolved} onChange={change} counts={owner ? counts : null} disabled={!owner} />
    </SettingGroup>
  );
}
