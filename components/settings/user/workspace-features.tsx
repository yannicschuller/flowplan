"use client";
// Settings → Arbeitsbereich → Funktionen (#836, lib/workspace-modules.ts):
// the owners switch building blocks off for this workspace – nobody can
// create anything of them here any more (hidden for every member, refused
// by the server, also through the API and MCP); what exists stays readable
// and editable. Members see the same cards, read-only. Blocks the
// administration switched off for the instance show greyed.
import { useEffect, useRef, useState } from "react";
import { moduleShownIn, type FeatureModule } from "@/lib/feature-modules";
import { resolveLevels } from "@/lib/feature-levels";
import { listDelta } from "@/lib/list-delta";
import { setWorkspaceModulesOff, useFeatureModules, useHiddenModules } from "@/lib/feature-modules-client";
import { api } from "../../ui";
import { useT } from "../../i18n";
import { confirmDanger } from "../../confirm-dialog";
import { putBack, Select } from "../../select";
import { deletesSooner } from "@/lib/chat-rules";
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

// The chat's retention (#951, lib/chat.ts chat.retention): the workspace's
// owners choose how long messages (and the files uploaded into them) are
// kept; older ones are deleted automatically. Unlimited by default. Shown
// while the chat is on; the others see the choice read-only.
const RETENTION_CHOICES = [30, 90, 180, 365, 730, 1825] as const;
function ChatRetention({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const { mutate } = useUserSettings();
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  const [state, setState] = useState<{ retentionDays: number | null; mayChange: boolean } | null>(null);
  const [status, run] = useSaveState();
  useEffect(() => {
    if (!chatOn) return setState(null);
    let live = true;
    void api<{ retentionDays: number | null; mayChange: boolean }>(`/api/chat/retention?workspace=${encodeURIComponent(workspaceId)}`)
      .then((r) => live && setState(r))
      .catch(() => live && setState(null));
    return () => {
      live = false;
    };
  }, [chatOn, workspaceId]);
  if (!chatOn || !state) return null;
  const label = (days: number) =>
    days % 365 === 0 ? (days === 365 ? t("1 Jahr", "1 year") : t(`${days / 365} Jahre`, `${days / 365} years`)) : t(`${days} Tage`, `${days} days`);
  const choices: number[] = [...RETENTION_CHOICES];
  if (state.retentionDays !== null && !choices.includes(state.retentionDays)) choices.push(state.retentionDays);
  const kept = String(state.retentionDays ?? "");
  const change = async (select: HTMLSelectElement) => {
    const days = select.value === "" ? null : Number(select.value);
    const before = state;
    // The worker deletes what is older for good at its next run.
    if (
      deletesSooner(before.retentionDays, days) &&
      !(await confirmDanger(t(`Aufbewahrung auf ${label(days!)} verkürzen? Ältere Nachrichten werden in allen Kanälen und Direktnachrichten mit ihren Dateien endgültig gelöscht.`, `Shorten how long messages are kept to ${label(days!)}? Older messages in all channels and direct messages are deleted for good, with their files.`), t("Verkürzen", "Shorten||retention")))
    )
      return putBack(select, kept);
    setState({ ...state, retentionDays: days });
    void run(async () => {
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
        "Ältere Nachrichten – mit den Dateien, die in sie hochgeladen wurden – löscht Flowplan automatisch. Nur Eigentümer des Arbeitsbereichs können das ändern.",
        "Flowplan deletes older messages automatically – with the files uploaded into them. Only the workspace's owners can change this.",
      )}
    >
      <Select
        aria-label={t("Chatnachrichten aufbewahren", "Keep chat messages")}
        value={kept}
        disabled={!state.mayChange}
        onChange={(e) => void change(e.target)}
      >
        <option value="">{t("Unbegrenzt", "Unlimited")}</option>
        {choices
          .sort((a, b) => a - b)
          .map((days) => (
            <option key={days} value={String(days)}>
              {label(days)}
            </option>
          ))}
      </Select>
      <SaveState status={status} />
    </SettingRow>
  );
}
