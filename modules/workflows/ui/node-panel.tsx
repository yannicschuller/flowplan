"use client";
// The side panel of the selected node (docs/specs/workflows.md §10.2): name,
// the check's findings for it, its settings (config-form.tsx), "on error",
// a note, and the input and output of the last test run.
import { useId, useState } from "react";
import { Lightning, Trash, X, Warning, WarningCircle } from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { Select } from "@/modules/ui/ui/select";
import { isTrigger, nodeSpec } from "@/modules/workflows/catalog";
import { ERROR_ACTION_KEY, errorActionSchema, isConfigText } from "@/modules/workflows/node-schema";
import { labelSchema, type WorkflowGraph, type WorkflowNode } from "@/modules/workflows/graph";
import { BookingConfig } from "./booking-config";
import { ConfigForm } from "./config-form";
import { FlowletConfig } from "./flowlet-config";
import { PartBoundary } from "./part-boundary";
import { duration, issuesOf, specName, type Issue, type TimelineStep, type Workspace, type WorkflowLabels, useStableT } from "./model";
import { NodeIcon } from "./node-icon";
import { runsInlineHere } from "./node-card";
import type { DatabaseInfo } from "./use-databases";
import { cn } from "@/modules/ui/cn";
import { CHECK, FIELD, FIELD_ERROR, FIELD_LABEL, GROUP, INLINE, INLINE_BADGE, IO_HEADING, IO_PRE, ISSUE, ISSUE_ERROR, ISSUES, PANEL_FIELDS, STEP_ERROR } from "./styles";

export function NodePanel({
  pageId,
  graph,
  node,
  ws,
  databases,
  issues,
  step,
  values,
  editable,
  onChange,
  onDelete,
  onClose,
}: {
  pageId?: string;
  graph: WorkflowGraph;
  node: WorkflowNode;
  ws: Workspace;
  databases: Map<string, DatabaseInfo>;
  issues: Issue[];
  // The node's step in the shown test run or run, if any.
  step: TimelineStep | null;
  values: Map<string, unknown>;
  editable: boolean;
  onChange: (node: WorkflowNode) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = useStableT();
  const locale = useLocale();
  const spec = nodeSpec(node.type);
  const labelId = useId(),
    noteId = useId(),
    retryId = useId(),
    thenId = useId();
  const [label, setLabel] = useState(node.label);
  const [savedLabel, setSavedLabel] = useState(node.label);
  if (savedLabel !== node.label) {
    setSavedLabel(node.label);
    setLabel(node.label);
  }
  const labelOk = labelSchema.safeParse(label).success;
  const own = issuesOf(issues, node.id);
  // Flowlets (#1318): what they offer is in their manifests, not the schema.
  const flowlet = node.type === "action.flowlet.run" || node.type === "trigger.flowlet.event";
  const Config = flowlet ? FlowletConfig : node.type.startsWith("trigger.booking.") ? BookingConfig : ConfigForm;
  const triggerDatabase = graph.nodes.filter((n) => isTrigger(n.type)).map((n) => n.config.database).find(isConfigText) || null;
  const branch = !!spec && spec.ports(node.config).some((p) => p !== "out");
  return (
    <aside className={cn("wf-panel flex min-h-0 flex-col border-s border-s-border bg-background wf-tablet:absolute wf-tablet:inset-y-0 wf-tablet:inset-e-0 wf-tablet:z-10 wf-tablet:w-[min(22.5rem,92%)] wf-tablet:shadow-raised", PANEL_FIELDS)} aria-labelledby={`${labelId}-title`}>
      <header className="flex items-start gap-2.5 border-b border-b-border pt-3 pr-3 pb-2.5 pl-3.5">
        <NodeIcon type={node.type} />
        <div className="min-w-0 flex-1">
          <h2 id={`${labelId}-title`} className="m-0 text-lg wrap-anywhere">{node.label}</h2>
          <p className="muted mx-0 mt-0.5 mb-0 flex flex-wrap items-center gap-2 text-sm-plus">
            {specName(spec, t)}
            {runsInlineHere(graph, node) && (
              <span className={INLINE_BADGE} title={t("Läuft sofort beim Speichern des Eintrags mit", "Runs right away when the record is saved")}>
                <Lightning weight="fill" aria-hidden /> {t("Sofortteil", "Immediate")}
              </span>
            )}
          </p>
        </div>
        <button type="button" className="icon-button" aria-label={t("Panel schließen", "Close the panel")} onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="flex flex-col gap-3 overflow-y-auto px-3.5 pt-3 pb-5">
        {spec && <p className="muted small">{t(spec.description[0], spec.description[1])}</p>}
        {own.length > 0 && (
          <ul className={ISSUES} aria-label={t("Prüfung", "Check||noun")}>
            {own.map((i, n) => (
              <li key={n} className={cn(ISSUE, i.level === "error" && ISSUE_ERROR)}>
                {i.level === "error" ? <WarningCircle weight="fill" aria-hidden /> : <Warning aria-hidden />}
                <span>
                  <span className="sr-only">{i.level === "error" ? t("Fehler: ", "Error: ") : t("Warnung: ", "Warning: ")}</span>
                  {i.message}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={labelId}>
            {t("Bezeichnung", "Label")}
          </label>
          <input
            id={labelId}
            value={label}
            disabled={!editable}
            maxLength={60}
            aria-invalid={!labelOk || undefined}
            aria-describedby={!labelOk ? `${labelId}-error` : undefined}
            onChange={(e) => {
              setLabel(e.target.value);
              if (labelSchema.safeParse(e.target.value).success) onChange({ ...node, label: e.target.value.trim() });
            }}
          />
          {!labelOk && (
            <small className={FIELD_ERROR} id={`${labelId}-error`}>
              {t("1–60 Zeichen, ohne . | { } [ ]", "1–60 characters, without . | { } [ ]")}
            </small>
          )}
        </div>
        {/* A field, its placeholders or the picker that fails shows an error here – the builder stays (#182). */}
        <PartBoundary key={node.id} part={`settings of ${node.type}`}>
          <Config
            ctx={{ pageId, node, ws, databases, picker: { graph, nodeId: node.id, ws, values }, triggerDatabase, disabled: !editable }}
            onChange={(config) => onChange({ ...node, config })}
          />
        </PartBoundary>
        {!isTrigger(node.type) && (
          <fieldset className={GROUP}>
            <legend>{t("Bei Fehler", "On error")}</legend>
            <div className={INLINE}>
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={retryId}>
                  {t("Wiederholen", "Retries")}
                </label>
                <input
                  id={retryId}
                  type="number"
                  className="max-w-30"
                  min={0}
                  max={5}
                  value={node.onError?.retry ?? 0}
                  disabled={!editable}
                  onChange={(e) => onChange({ ...node, onError: { [ERROR_ACTION_KEY]: node.onError?.then || "fail", retry: Math.max(0, Math.min(5, Number(e.target.value) || 0)) } })}
                />
              </div>
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={thenId}>
                  {t("Danach", "Then||next")}
                </label>
                <Select
                  id={thenId}
                  value={node.onError?.then || "fail"}
                  disabled={!editable}
                  onChange={(e) => onChange({ ...node, onError: { retry: node.onError?.retry ?? 0, [ERROR_ACTION_KEY]: errorActionSchema.parse(e.target.value) } })}
                >
                  <option value="fail">{t("Lauf abbrechen", "Fail the run")}</option>
                  <option value="port">{t("Über den Ausgang „Fehler“ weiter", "Continue through the “Error” output")}</option>
                  <option value="continue">{t("Fehler übergehen", "Ignore the error")}</option>
                </Select>
              </div>
            </div>
            {!branch && (
              <label className={CHECK}>
                <input type="checkbox" checked={!!node.disabled} disabled={!editable} onChange={(e) => onChange({ ...node, disabled: e.target.checked })} />
                <span>{t("Abgeschaltet (wird übersprungen)", "Switched off (skipped)")}</span>
              </label>
            )}
          </fieldset>
        )}
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={noteId}>
            {t("Notiz", "Note")}
          </label>
          <textarea id={noteId} rows={2} value={node.note || ""} maxLength={2000} disabled={!editable} onChange={(e) => onChange({ ...node, note: e.target.value })} />
        </div>
        {step && (
          <details className="rounded-[0.5rem] border border-border px-2.5 py-2 text-md" open>
            <summary className="cursor-pointer font-[550]">
              {t("Ein- und Ausgabe des Laufs", "Input and output of the run")} · {stepStatus(step.status, t)}
              {step.startedAt && step.finishedAt ? ` · ${duration(step.finishedAt - step.startedAt, locale)}` : ""}
            </summary>
            {step.error && <p className={STEP_ERROR}>{localizedMessage(step.error, locale)}</p>}
            {step.input?.config !== undefined && (
              <>
                <h3 className={IO_HEADING}>{t("Eingabe", "Input")}</h3>
                <pre className={IO_PRE}>{JSON.stringify(step.input.config, null, 2)}</pre>
              </>
            )}
            {step.input?.warnings?.length ? <p className="muted">{step.input.warnings.map((w) => localizedMessage(w, locale)).join(" · ")}</p> : null}
            {step.output !== null && step.output !== undefined && (
              <>
                <h3 className={IO_HEADING}>{t("Ausgabe", "Output")}</h3>
                <pre className={IO_PRE}>{JSON.stringify(step.output, null, 2)}</pre>
              </>
            )}
          </details>
        )}
        {editable && (
          <button type="button" className="button compact danger" onClick={onDelete}>
            <Trash /> {t("Knoten löschen", "Delete the node")}
          </button>
        )}
      </div>
    </aside>
  );
}

// i18n-table: 1 – [German, English] pairs (step and run states)
export const STATUS_TEXT: WorkflowLabels = {
  queued: ["Wartet", "Queued"],
  running: ["Läuft", "Running"],
  waiting: ["Wartet", "Waiting"],
  held: ["Angehalten", "Held"],
  succeeded: ["Erfolgreich", "Succeeded"],
  failed: ["Fehlgeschlagen", "Failed"],
  cancelled: ["Abgebrochen", "Cancelled"],
  skipped: ["Übersprungen", "Skipped"],
};
export const stepStatus = (s: string, t: (de: string, en: string) => string) => (STATUS_TEXT[s] ? t(STATUS_TEXT[s][0], STATUS_TEXT[s][1]) : s);
