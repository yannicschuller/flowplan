"use client";
// Settings → Arbeitsbereich → Funktionen (#836, modules/feature-modules/workspace-modules.ts):
// the owners switch building blocks off for this workspace – nobody can
// create anything of them here any more (hidden for every member, refused
// by the server, also through the API and MCP); what exists stays readable
// and editable. Members see the same cards, read-only. Blocks the
// administration switched off for the instance show greyed.
import { useCallback, useRef, useState } from "react";
import { z } from "zod";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { hiddenModulesOf, moduleShownIn, type FeatureModule } from "@/modules/instance/feature-modules";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import { listDelta } from "@/modules/shared/list-delta";
import { setWorkspaceModulesOff, useFeatureModules, useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { api } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { FeatureCards, useFeatureCounts } from "@/modules/feature-modules/ui/feature-cards";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { useSettingsSave, useUserSettings } from "../user-context";

const savedModules = z.object({ workspaceOff: z.unknown(), workspaceOffBy: z.string().nullish() });

export default function WorkspaceFeaturesSection() {
  const t = useT();
  const { boot, mutate, owner } = useUserSettings();
  const state = useFeatureModules();
  const [status, , run] = useSettingsSave();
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
    const previous = queue.current;
    queue.current = run(async () => {
      await previous;
      try {
        const saved = savedModules.parse(await mutate({ action: "workspace.modules", workspaceId, turnOff, turnOn }));
        // Every entry point of this browser follows at once.
        setWorkspaceModulesOff(hiddenModulesOf(saved.workspaceOff), saved.workspaceOffBy);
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
        "Ausgeschaltet kann niemand in diesem Arbeitsbereich mehr etwas davon erstellen: Die Einstiege sind für alle Mitglieder weg, und der Server lehnt es ab – auch über die API und MCP. Vorhandenes bleibt lesbar und bearbeitbar. Jede Person kann darüber hinaus für sich selbst ausblenden.",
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
      <ChatRetention workspaceId={workspaceId} />
    </SettingGroup>
  );
}

// The chat's retention (#951, modules/chat/chat.ts chat.retention): the workspace's
// owners choose how long messages (and the files uploaded into them) are
// kept; older ones are deleted automatically. Unlimited by default. Shown
// while the chat is on; the others see the choice read-only.
const RETENTION_CHOICES = [30, 90, 180, 365, 730, 1825] as const;
function ChatRetention({ workspaceId }: { workspaceId: string }) {
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  return chatOn ? <RetentionSetting key={workspaceId} workspaceId={workspaceId} /> : null;
}

type Retention = { retentionDays: number | null; mayChange: boolean };
function RetentionSetting({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const { mutate } = useUserSettings();
  const [state, setState] = useState<Retention | null>(null);
  const [status, run] = useSettingsSave();
  const load = useCallback((signal: AbortSignal) =>
    api<Retention>(`/api/chat/retention?workspace=${encodeURIComponent(workspaceId)}`, undefined, {}, signal), [workspaceId]);
  useAbortableTask(load, { onSuccess: setState, onError: () => setState(null) });
  if (!state) return null;
  const label = (days: number) =>
    days % 365 === 0 ? (days === 365 ? t("1 Jahr", "1 year") : t(`${days / 365} Jahre`, `${days / 365} years`)) : t(`${days} Tage`, `${days} days`);
  const choices: number[] = [...RETENTION_CHOICES];
  if (state.retentionDays !== null && !choices.includes(state.retentionDays)) choices.push(state.retentionDays);
  const change = (value: string) => {
    const days = value === "" ? null : Number(value);
    const before = state;
    setState({ ...state, retentionDays: days });
    run(async () => {
      try {
        await mutate({ action: "chat.retention", workspaceId, days });
      } catch (e) {
        setState(before);
        throw e;
      }
    });
  };
  return (
    <SettingRow
      label={t("Chatnachrichten aufbewahren", "Keep chat messages")}
      description={t(
        "Ältere Nachrichten – mit den Dateien, die in sie hochgeladen wurden – löscht K-Note automatisch. Nur Eigentümer des Arbeitsbereichs können das ändern.",
        "K-Note deletes older messages automatically – with the files uploaded into them. Only the workspace's owners can change this.",
      )}
    >
      <select
        className="input"
        aria-label={t("Chatnachrichten aufbewahren", "Keep chat messages")}
        value={state.retentionDays === null ? "" : String(state.retentionDays)}
        disabled={!state.mayChange}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{t("Unbegrenzt", "Unlimited")}</option>
        {choices
          .sort((a, b) => a - b)
          .map((days) => (
            <option key={days} value={String(days)}>
              {label(days)}
            </option>
          ))}
      </select>
      <SaveState status={status} />
    </SettingRow>
  );
}
