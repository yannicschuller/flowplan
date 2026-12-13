"use client";
// Administration → Grenzen & Aufbewahrung → Workflows (docs/specs/workflows.md
// §12): the main switch, outside e-mail (also to addresses from
// placeholders) and the limits of wave 1. Stored values take
// precedence, empty follows the environment (its value is the placeholder);
// beside them the current load (monitoring counters). The AI tokens per
// workflow and day (#1049) also show the limit in force and go back to the
// server's default with a button.
import type { WorkflowLimitName, WorkflowSwitchName, WorkflowLimits as Limits } from "@/modules/platform/limits";
import { useSettingsResource } from "../panel-resource";
import { useId } from "react";
import { Info } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { adminRequestError } from "../admin-directory";
import { api } from "@/modules/ui/ui/ui";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";
import { NumberInput } from "./parts";

type Answer = {
  limits: Limits;
  stored: Partial<Record<WorkflowLimitName, number | null> & Record<WorkflowSwitchName, boolean | null>>;
  defaults: Limits;
  monitoring: { activeWorkflows: number; runsPerMinute: number; queuedSteps: number; runningSteps: number; waitingSteps: number; failureRate: number; undispatchedEvents: number };
  // The update to 0.10.0 kept e-mail to addresses from placeholders for these.
  mailMigration: { at: number; workflows: { pageId: string; title: string }[] } | null;
};

// i18n-table: 2 4 – [key, German, English, German help, English help, min, max, unit]
const NUMBERS: [WorkflowLimitName, string, string, string, string, number, number, string][] = [
  ["runsPerMinute", "Läufe je Minute und Workflow", "Runs per minute and workflow", "Mehr Ereignisse warten; ein Workflow kann eine niedrigere Grenze setzen.", "Further events wait; a workflow can set a lower limit.", 1, 1000, ""],
  ["workspaceRunsPerMinute", "Läufe je Minute und Arbeitsbereich", "Runs per minute and workspace", "Alle Workflows eines Arbeitsbereichs zusammen.", "All workflows of a workspace together.", 1, 10000, ""],
  ["stepsPerRun", "Schritte je Lauf", "Steps per run", "Danach endet ein Lauf als Fehler.", "A run ends as failed after that.", 10, 2000, ""],
  ["cascadeDepth", "Tiefe gegenseitiger Auslösung", "Depth of workflows triggering each other", "Wie oft ein Workflow einen anderen auslösen darf, bevor die Kette stoppt.", "How often a workflow may trigger another before the chain stops.", 1, 10, ""],
  ["activePerWorkspace", "Aktive Workflows je Arbeitsbereich", "Active workflows per workspace", "", "", 1, 10000, ""],
  ["parallelRuns", "Gleichzeitige Läufe je Workflow", "Simultaneous runs per workflow", "", "", 1, 100, ""],
  ["testRunsPerMinute", "Testläufe je Minute und Person", "Test runs per minute and person", "", "", 1, 1000, ""],
  ["workers", "Gleichzeitige Schritte je Instanz", "Simultaneous steps per instance", "Gilt nach einem Neustart.", "Applies after a restart.", 1, 64, ""],
  ["runDays", "Läufe aufbewahren", "Keep runs", "Ältere Läufe und ihre Schritte werden gelöscht.", "Older runs and their steps are deleted.", 1, 365, "days"],
];

export function WorkflowLimits() {
  const t = useT();
  const { query, replace: setData } = useSettingsResource<Answer>("/api/admin/workflows");
  const data = query.data;
  const [status, run] = useSaveState();
  if (query.isError) return <p role="alert">{adminRequestError(query.error, t)}</p>;
  const save = (patch: Record<string, number | boolean | null>) =>
    run(async () => {
      let result: Answer | undefined;
      try {
        result = await api<Answer>("/api/command", { action: "admin.workflowLimits", limits: patch });
        await setData(result);
      } catch (error) {
        throw new Error(adminRequestError(result ? undefined : error, t, t("Nicht gespeichert", "Not saved")));
      }
    });
  const m = data?.monitoring;
  return (
    <SettingGroup
      id="workflows"
      title={t("Workflows", "Workflows")}
      description={
        m
          ? t(
              `${m.activeWorkflows} aktiv · ${m.runsPerMinute} Läufe in der letzten Minute · ${m.queuedSteps + m.runningSteps} Schritte in der Warteschlange · ${Math.round(m.failureRate * 100)} % Fehler`,
              `${m.activeWorkflows} active · ${m.runsPerMinute} runs in the last minute · ${m.queuedSteps + m.runningSteps} steps queued · ${Math.round(m.failureRate * 100)} % failed`,
            )
          : t("Grenzen für Workflows. Leer = Wert aus der Umgebung.", "Limits for workflows. Empty = value from the environment.")
      }
      actions={<SaveState status={status} />}
    >
      {data && (
        <>
          <SettingRow
            label={t("Workflows erlaubt", "Workflows allowed")}
            description={t("Aus: keine neuen Workflow-Seiten, alle Workflows pausiert.", "Off: no new workflow pages, every workflow paused.")}
          >
            <Switch checked={data.limits.enabled !== false} label={t("Workflows erlaubt", "Workflows allowed")} onChange={(on) => save({ enabled: on })} />
          </SettingRow>
          <SettingRow
            label={t("E-Mails an Adressen außerhalb der Mitglieder", "E-mail to addresses outside the members")}
            description={t("Aus: Workflows schreiben nur Mitgliedern des Arbeitsbereichs.", "Off: workflows only write to members of the workspace.")}
          >
            <Switch checked={data.limits.externalMail !== false} label={t("E-Mails an Adressen außerhalb der Mitglieder", "E-mail to addresses outside the members")} onChange={(on) => save({ externalMail: on })} />
          </SettingRow>
          <SettingRow
            label={t("… auch an Adressen aus Platzhaltern", "… also to addresses from placeholders")}
            description={t(
              "Aus (Standard): nach außen nur an Adressen, die fest im Knoten stehen. An eine Adresse aus einer Formularantwort, einer E-Mail oder einer KI-Antwort könnte sonst jeder, der diese Daten schickt, E-Mails der Instanz lenken.",
              "Off (default): outside only to addresses written in the node. Otherwise anyone sending a form answer, an e-mail or text for an AI answer could direct the instance's e-mail to an address of their choice.",
            )}
          >
            <Switch
              checked={data.limits.externalMailDynamic === true}
              disabled={data.limits.externalMail === false}
              label={t("E-Mails auch an Adressen aus Platzhaltern", "E-mail also to addresses from placeholders")}
              onChange={(on) => save({ externalMailDynamic: on })}
            />
          </SettingRow>
          {data.mailMigration && (
            <div className="callout admin-update" role="note">
              <Info size={20} aria-hidden="true" />
              <span>
                {data.mailMigration.workflows.length === 1
                  ? t(
                      "Beim Update auf 0.10.0 eingeschaltet geblieben, weil ein aktiver Workflow E-Mails an Adressen aus Platzhaltern schickt. Prüfe ihn und schalte es aus, wenn es nicht gebraucht wird – dieser Hinweis verschwindet, sobald du hier entscheidest.",
                      "Left on by the update to 0.10.0 because an active workflow sends e-mail to addresses from placeholders. Check it and switch it off if it is not needed – this note goes away once you decide here.",
                    )
                  : t(
                      `Beim Update auf 0.10.0 eingeschaltet geblieben, weil ${data.mailMigration.workflows.length} aktive Workflows E-Mails an Adressen aus Platzhaltern schicken. Prüfe sie und schalte es aus, wenn es nicht gebraucht wird – dieser Hinweis verschwindet, sobald du hier entscheidest.`,
                      `Left on by the update to 0.10.0 because ${data.mailMigration.workflows.length} active workflows send e-mail to addresses from placeholders. Check them and switch it off if it is not needed – this note goes away once you decide here.`,
                    )}
              </span>
              <span className="admin-update-links flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-14)] ml-auto">
                {data.mailMigration.workflows.map((w) => (
                  <a key={w.pageId} href={`/#page=${w.pageId}`}>
                    {w.title || t("Ohne Titel", "Untitled")}
                  </a>
                ))}
              </span>
            </div>
          )}
          {NUMBERS.map(([key, de, en, helpDe, helpEn, min, max, unit]) => (
            <LimitRow
              key={key}
              label={t(de, en)}
              description={helpDe ? t(helpDe, helpEn) : undefined}
              value={data.stored[key] ?? null}
              placeholder={String(data.defaults[key] ?? "")}
              min={min}
              max={max}
              unit={unit === "days" ? t("Tage", "days") : undefined}
              onCommit={(v) => save({ [key]: v })}
            />
          ))}
          <AiTokensRow
            stored={data.stored.aiTokensPerDay ?? null}
            effective={Number(data.limits.aiTokensPerDay ?? 0)}
            fallback={Number(data.defaults.aiTokensPerDay ?? 0)}
            onCommit={(v) => save({ aiTokensPerDay: v })}
          />
        </>
      )}
    </SettingGroup>
  );
}

function LimitRow({ label, description, value, placeholder, min, max, unit, onCommit }: { label: string; description?: string; value: number | null; placeholder: string; min: number; max: number; unit?: string; onCommit: (v: number | null) => void }) {
  const id = useId();
  return (
    <SettingRow id={id} label={label} description={description}>
      <NumberInput id={id} value={value} min={min} max={max} placeholder={placeholder} unit={unit} onCommit={onCommit} />
    </SettingRow>
  );
}

// KI-Tokens pro Workflow und Tag (#1049): FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY
// or the stored override; 0 switches the AI nodes off. Separate from the
// personal AI quotas (Administration → KI → Kontingente).
const AI_TOKENS_MAX = 100_000_000;
function AiTokensRow({ stored, effective, fallback, onCommit }: { stored: number | null; effective: number; fallback: number; onCommit: (v: number | null) => void }) {
  const t = useT();
  const id = useId();
  const n = (value: number) => value.toLocaleString(LOCALE_TAG);
  const state =
    stored === null
      ? effective === 0
        ? t("Gilt: 0 – KI-Knoten aus (Standard des Servers).", "In force: 0 – AI nodes off (server default).")
        : t(`Gilt: ${n(effective)} Tokens (Standard des Servers).`, `In force: ${n(effective)} tokens (server default).`)
      : effective === 0
        ? t(`Gilt: 0 – KI-Knoten aus (hier festgelegt; Standard des Servers: ${n(fallback)}).`, `In force: 0 – AI nodes off (set here; server default: ${n(fallback)}).`)
        : t(`Gilt: ${n(effective)} Tokens (hier festgelegt; Standard des Servers: ${n(fallback)}).`, `In force: ${n(effective)} tokens (set here; server default: ${n(fallback)}).`);
  return (
    <SettingRow
      id={id}
      anchor="workflow-ai-tokens"
      label={t("KI-Tokens pro Workflow und Tag", "AI tokens per workflow per day")}
      description={
        <>
          {t(
            "Das Budget jedes einzelnen Workflows für seine KI-Knoten an einem Tag; ist es aufgebraucht, enden weitere KI-Schritte bis zum nächsten Tag mit einem Fehler. 0 schaltet KI-Knoten ab. Unabhängig von den persönlichen KI-Kontingenten: Ein Workflow kann sein Budget erreichen, auch wenn das Kontingent der Person unbegrenzt ist.",
            "The budget of each single workflow for its AI nodes on one day; once it is used up, further AI steps fail until the next day. 0 switches AI nodes off. Separate from the personal AI quotas: a workflow can reach its budget even when the person’s quota is unlimited.",
          )}{" "}
          {state}
        </>
      }
    >
      <NumberInput id={id} value={stored} min={0} max={AI_TOKENS_MAX} placeholder={String(fallback)} onCommit={onCommit} />
      {stored !== null && (
        <button type="button" className="button compact" onClick={() => onCommit(null)}>
          {t("Auf Standard des Servers zurücksetzen", "Reset to server default")}
        </button>
      )}
    </SettingRow>
  );
}
