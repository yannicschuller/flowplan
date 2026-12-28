"use client";
// Runs of a workflow (docs/specs/workflows.md §10.4): the list with
// filters, and one run – its graph (the pinned version, or the draft of a
// test) with the state of every node, the steps in order with attempts,
// durations and errors, and their input and output where the person may
// see them (§9.3). Open runs can be cancelled, failed ones retried from the
// failed node (on the run's own version).
import { useQuery } from "@tanstack/react-query";
import type { Locale } from "@/modules/i18n/i18n";
import { usePanelKey, usePanelQuery, useQuerySession } from "@/modules/ui/ui/query-boundary";
import { useDebouncedValue, useInterval } from "@/modules/ui/ui/browser-effects";
import { displayDateTime } from "@/modules/shared/display-date";
import { useState, type ReactNode, useMemo } from "react";
import { ArrowClockwise, ArrowLeft, Check, Clock, MagnifyingGlass, MinusCircle, X } from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import type { WorkflowErrorHandler } from "./workflow-error-handler";
import { api } from "@/modules/ui/ui/ui";
import { StatusBadge, type Tone } from "@/modules/ui/ui/form-primitives";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import type { WorkflowGraph } from "@/modules/workflows/graph";
import { duration, OPEN_RUN, type RunDetail, type RunSummary, type TimelineStep, useStableT } from "./model";
import { stepStatus } from "./node-panel";
import type { NodeStatus } from "./canvas";
import { cn } from "@/modules/ui/cn";
import { IO_HEADING, IO_PRE, STEP_ERROR } from "./styles";

// A step of the timeline: a stronger edge in the colour of its result.
const TIMELINE_ITEM = cn("rounded-[0.5rem] border border-s-3 border-border px-2.5 py-1.75 text-md");
const RUN_ICON = new Map([
  ["succeeded", { Icon: Check, color: "[background:var(--wf-ok-bg)] text-wf-ok" }],
  ["failed", { Icon: X, color: "[background:var(--wf-error-bg)] text-wf-fail" }],
  ["cancelled", { Icon: MinusCircle, color: "text-muted-foreground" }],
]);

export const runTone = (status: string): Tone => (status === "succeeded" ? "ok" : status === "failed" ? "error" : status === "cancelled" ? "off" : "info");

// The state of each node in a run: its last step.
export function stepStatuses(steps: TimelineStep[], locale: Locale): Map<string, NodeStatus> {
  const out = new Map<string, NodeStatus>();
  for (const s of steps) out.set(s.nodeId, { status: s.status, duration: s.startedAt && s.finishedAt ? duration(s.finishedAt - s.startedAt, locale) : "" });
  return out;
}

export function useRun(runId: string | null, onError: WorkflowErrorHandler, again = 0) {
  const queryKey = usePanelKey(["workflow.run", runId, again]);
  const { data } = useQuery({
    queryKey,
    enabled: !!queryKey[1] && !!runId,
    queryFn: async ({ signal }) => {
      try {
        return await api<RunDetail>(`/api/workflow-runs/${runId}`, undefined, {}, signal);
      } catch (error) {
        if (!signal.aborted) onError(error);
        throw error;
      }
    },
    refetchInterval: ({ state }) => state.status === "success" && state.data && OPEN_RUN.has(state.data.status) ? 700 : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    gcTime: 0,
    networkMode: "always",
  });
  return data ?? null;
}

// i18n-table: 2 – [value, German, English]
const FILTERS = [
  ["", "Alle", "All"],
  ["failed", "Fehlgeschlagen", "Failed"],
  ["waiting", "Wartend", "Waiting"],
  ["open", "Offen", "Open||task status"],
  ["test", "Tests", "Tests"],
] as const;

export function RunList({ pageId, graph, onOpen, onError }: { pageId: string; graph: WorkflowGraph | null; onOpen: (id: string) => void; onError: WorkflowErrorHandler }) {
  const t = useStableT();
  const locale = useLocale();
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search, 300).trim();
  const session = useQuerySession();
  const { data, refetch } = usePanelQuery(["workflow.runs", pageId, filter, query], async (signal) => {
    const q = [filter === "test" ? "mode=test" : filter ? `status=${filter}` : "", query ? `q=${encodeURIComponent(query)}` : ""].filter(Boolean).join("&");
    try {
      return await api<{ runs: RunSummary[] }>(`/api/workflows/${pageId}/runs?limit=100${q ? `&${q}` : ""}`, undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(error);
      throw error;
    }
  });
  useInterval(() => {
    if (document.visibilityState === "visible") return refetch({ cancelRefetch: false });
  }, session ? 5000 : null);
  const runs = data?.runs ?? null;
  const labels = new Map((graph?.nodes || []).map((n) => [n.id, n.label]));
  return (
    <section aria-label={t("Läufe", "Runs")}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="mx-0 my-2.5 flex flex-wrap gap-1.5" role="group" aria-label={t("Filter||noun", "Filter||noun")}>
          {FILTERS.map(([v, de, en]) => (
            <button key={v} type="button" className={cn("button compact aria-pressed:[background:var(--blue-light)] aria-pressed:border-primary aria-pressed:text-accent-strong", filter === v && "chosen")} aria-pressed={filter === v} onClick={() => setFilter(v)}>
              {t(de, en)}
            </button>
          ))}
        </div>
        <label className="flex min-w-0 flex-[0_1_18.75rem] flex-row items-center gap-1.5 rounded-[0.5rem] border border-border bg-background px-2 py-0 wf-phone:flex-[1_1_100%]">
          <MagnifyingGlass aria-hidden />
          <input className="w-auto min-w-0 flex-1 [border:0] [background:transparent] px-0 py-1.5" type="search" value={search} placeholder={t("Läufe durchsuchen (Fehler, ID) …", "Search runs (error, id) …")} aria-label={t("Läufe durchsuchen", "Search runs")} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      {runs === null ? (
        <p className="muted">{t("Läufe werden geladen …", "Loading runs …")}</p>
      ) : !runs.length ? (
        <p className="muted px-0 py-6">{filter || query ? t("Keine Läufe mit diesem Filter.", "No runs with this filter.") : t("Noch keine Läufe. Ein Testlauf oder das erste Ereignis erscheint hier.", "No runs yet. A test run or the first event shows up here.")}</p>
      ) : (
        <ul className="wf-run-list m-0 list-none overflow-hidden rounded-md border border-border p-0 [&_li+li]:border-t [&_li+li]:border-t-border">
          {runs.map((r) => {
            const { Icon, color } = RUN_ICON.get(r.status) ?? { Icon: Clock, color: "" };
            return (
              <li key={r.id}>
                <button type="button" className="flex w-full items-center gap-3 [background:var(--bg)] px-3.5 py-2.5 text-start wf-phone:gap-2 wf-phone:p-2.5 hover-any:[background:var(--hover)]" onClick={() => onOpen(r.id)}>
                  <span className={cn("display-grid size-6 flex-none place-items-center rounded-[50%] [background:var(--surface)] text-wf-run", color)}>
                    <Icon weight="bold" aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <strong>{displayDateTime(r.createdAt)}</strong>
                    <span className="muted truncate text-sm-plus">
                      {labels.get(r.triggerNodeId) || t("Auslöser", "Trigger")}
                      {r.error ? ` · ${localizedMessage(r.error, locale)}` : ""}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-0.5 text-sm wf-phone:max-w-[40%]">
                    <StatusBadge tone={runTone(r.status)}>{stepStatus(r.status, t)}</StatusBadge>
                    <span className="muted">
                      {r.mode === "test" ? t("Testlauf", "Test run") : r.mode === "dry" ? t("Probelauf", "Dry run") : r.version ? `v${r.version}` : ""}
                      {r.startedAt && r.finishedAt ? ` · ${duration(r.finishedAt - r.startedAt, locale)}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function RunView({
  runId,
  canEdit,
  onBack,
  onError,
  renderGraph,
  onApprovals,
}: {
  runId: string;
  canEdit: boolean;
  onBack: () => void;
  onError: WorkflowErrorHandler;
  onApprovals?: () => void;
  renderGraph: (graph: WorkflowGraph, statuses: Map<string, NodeStatus>, selected: string | null, onSelect: (id: string | null) => void) => ReactNode;
}) {
  const t = useStableT();
  const locale = useLocale();
  const [again, setAgain] = useState(0);
  const run = useRun(runId, onError, again);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const statuses = useMemo(() => stepStatuses(run?.timeline || [], locale), [run, locale]);
  if (!run) return <p className="muted">{t("Lauf wird geladen …", "Loading the run …")}</p>;
  const labels = new Map(run.graph.nodes.map((n) => [n.id, n.label]));
  const steps = selected ? run.timeline.filter((s) => s.nodeId === selected) : run.timeline;
  return (
    <section aria-label={t("Lauf", "Run")}>
      <div className="wf-run-head mx-0 my-2.5 flex flex-wrap items-center gap-2.5 text-md">
        <button type="button" className="button compact" onClick={onBack}>
          <ArrowLeft /> {t("Alle Läufe", "All runs")}
        </button>
        <StatusBadge tone={runTone(run.status)}>{stepStatus(run.status, t)}</StatusBadge>
        <span className="muted">
          {run.mode === "test" ? t("Testlauf", "Test run") : run.mode === "dry" ? t("Probelauf", "Dry run") : t("Echter Lauf", "Live run")}
          {" · "}
          {displayDateTime(run.createdAt)}
          {run.startedAt && run.finishedAt ? ` · ${duration(run.finishedAt - run.startedAt, locale)}` : ""}
          {run.runner ? t(` · als ${run.runner.name}`, ` · as ${run.runner.name}`) : ""}
        </span>
        {canEdit && OPEN_RUN.has(run.status) && (
          <button
            type="button"
            className="button compact"
            onClick={async () => {
              try {
                await api("/api/command", { action: "workflow.run.cancel", runId: run.id });
              } catch (e) {
                onError(e);
              }
            }}
          >
            {t("Abbrechen", "Cancel")}
          </button>
        )}
        {canEdit && run.status === "failed" && run.failedNodeId && run.timeline.some((s) => s.status === "failed") && (
          <button
            type="button"
            className="button compact primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("/api/command", { action: "workflow.run.retry", runId: run.id, fromNode: run.failedNodeId });
                setAgain((n) => n + 1);
              } catch (e) {
                onError(e);
              }
              setBusy(false);
            }}
          >
            <ArrowClockwise /> {t(`Wiederholen ab „${labels.get(run.failedNodeId) || "…"}“`, `Retry from “${labels.get(run.failedNodeId) || "…"}”`)}
          </button>
        )}
      </div>
      {run.error && <p className={STEP_ERROR}>{localizedMessage(run.error, locale)}</p>}
      {run.approvals?.some((a) => !a.decision) && (
        <p className="mx-0 mt-1 mb-0">
          {t("Eine Freigabe wartet.", "An approval is waiting.")}{" "}
          {onApprovals && (
            <button type="button" className="text-button" onClick={onApprovals}>
              {run.approvals.some((a) => a.canDecide) ? t("Jetzt entscheiden", "Decide now") : t("Freigaben ansehen", "View approvals")}
            </button>
          )}
        </p>
      )}
      {run.origin && <p className="muted">{t(`Ausgelöst von einem Lauf in „${run.origin.title || "…"}“`, `Triggered by a run in “${run.origin.title || "…"}”`)}</p>}
      {!run.contentsVisible && <p className="muted">{t("Ein- und Ausgaben sieht nur, wer den Workflow bearbeiten darf.", "Only people who may edit the workflow see inputs and outputs.")}</p>}
      <div className="display-grid grid-cols-[minmax(0,1fr)_minmax(17.5rem,23.75rem)] gap-3.5 wf-tablet:grid-cols-[minmax(0,1fr)]">
        <div className="wf-run-graph">{renderGraph(run.graph, statuses, selected, setSelected)}</div>
        <ol className="wf-timeline m-0 flex max-h-[calc(100dvh-18.75rem)] list-none flex-col gap-1.5 overflow-y-auto p-0 wf-tablet:max-h-none" aria-label={t("Schritte", "Steps")}>
          {selected && (
            <li className={TIMELINE_ITEM}>
              <button type="button" className="text-button" onClick={() => setSelected(null)}>
                {t("Alle Schritte zeigen", "Show all steps")}
              </button>
            </li>
          )}
          {steps.map((s) => (
            <li key={s.id} className={cn(TIMELINE_ITEM, s.status === "succeeded" && "border-s-wf-ok", s.status === "failed" && "border-s-wf-fail")}>
              <details>
                <summary className="cursor-pointer">
                  <strong>{labels.get(s.nodeId) || s.nodeId}</strong>
                  {s.iteration && <span className="ms-1.5 rounded-[0.3125rem] bg-surface px-1.25 py-0 text-xs-plus">#{s.iteration.split(".").map((x) => Number(x) + 1).join(".")}</span>}
                  <span className="muted">
                    {" "}
                    · {stepStatus(s.status, t)}
                    {s.status === "waiting" && s.dueAt && s.dueAt < 7_000_000_000_000_000 ? ` ${t(`bis ${displayDateTime(s.dueAt)}`, `until ${displayDateTime(s.dueAt)}`)}` : ""}
                    {s.attempt > 0 ? t(` · Versuch ${s.attempt + 1}`, ` · attempt ${s.attempt + 1}`) : ""}
                    {s.startedAt && s.finishedAt ? ` · ${duration(s.finishedAt - s.startedAt, locale)}` : ""}
                  </span>
                </summary>
                {s.error && <p className={STEP_ERROR}>{localizedMessage(s.error, locale)}</p>}
                {s.input?.config !== undefined && (
                  <>
                    <h3 className={IO_HEADING}>{t("Eingabe", "Input")}</h3>
                    <pre className={IO_PRE}>{JSON.stringify(s.input.config, null, 2)}</pre>
                  </>
                )}
                {s.output !== null && s.output !== undefined && (
                  <>
                    <h3 className={IO_HEADING}>{t("Ausgabe", "Output")}</h3>
                    <pre className={IO_PRE}>{JSON.stringify(s.output, null, 2)}</pre>
                  </>
                )}
              </details>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
