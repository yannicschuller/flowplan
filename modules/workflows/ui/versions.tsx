"use client";
// The versions of a workflow (docs/specs/workflows.md §3, §10.5): the
// activated versions and the draft states in one timeline; one opened shows
// its graph and what differs from the current draft (nodes added, removed,
// changed with their settings before and after) and can become the draft –
// never the active version directly.
import { displayDateTime } from "@/modules/shared/display-date";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import type { WorkflowErrorHandler } from "./workflow-error-handler";
import { api } from "@/modules/ui/ui/ui";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { isConfigText } from "@/modules/workflows/node-schema";
import { workflowGraphSchema, type WorkflowGraph } from "@/modules/workflows/graph";
import { graphDiff, diffSize, typeName, type GraphDiff, type Person, useStableT, type T } from "./model";
import { cn } from "@/modules/ui/cn";

// A version in the list; the chosen one stays blue when hovered.
const VERSION = cn("flex w-full flex-col gap-0.5 px-3 py-2.25 text-start text-md [background:var(--bg)] hover-any:[background:var(--hover)]");
// The +, − or ~ before a changed step.
const MARK = cn("inline-block w-4 font-bold");

type Versions = {
  versions: { id: string; number: number; activatedBy: Person | null; activated_at: number; note: string }[];
  drafts: { id: string; createdAt: string; createdBy: Person | null }[];
};
type Entry = { id: string; kind: "version" | "draft"; at: number; who: string; title: string; note?: string };

const parse = (g: WorkflowGraph): WorkflowGraph => {
  const r = workflowGraphSchema.safeParse(g);
  return r.success ? r.data : g;
};
const short = (v: GraphDiff["changed"][number]["keys"][number]["before"]) => {
  const s = isConfigText(v) ? v : JSON.stringify(v ?? null);
  return s.length > 120 ? `${s.slice(0, 119)}…` : s;
};

export function VersionsView({
  pageId,
  current,
  activeId,
  canRestore,
  onRestored,
  onError,
  renderGraph,
}: {
  pageId: string;
  // The draft (editors) or the active version (readers) to compare with.
  current: WorkflowGraph | null;
  activeId: string | null;
  canRestore: boolean;
  onRestored: () => void;
  onError: WorkflowErrorHandler;
  renderGraph: (graph: WorkflowGraph, marks: Map<string, "added" | "changed">) => ReactNode;
}) {
  const t = useStableT();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data } = usePanelQuery(["workflow.versions", pageId], async (signal) => {
    try {
      return await api<Versions>(`/api/workflows/${pageId}/versions`, undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(error);
      throw error;
    }
  });
  const { data: graph } = usePanelQuery(["workflow.version", pageId, open], async (signal) => {
    try {
      const version = await api<{ graph: WorkflowGraph }>(`/api/workflows/${pageId}/versions/${open}`, undefined, {}, signal);
      return parse(version.graph);
    } catch (error) {
      if (!signal.aborted) onError(error);
      throw error;
    }
  }, !!open);
  const entries = useMemo<Entry[]>(() => {
    if (!data) return [];
    const v: Entry[] = data.versions.map((x) => ({
      id: x.id,
      kind: "version",
      at: x.activated_at,
      who: x.activatedBy?.name || "",
      title: x.id === activeId ? t(`Version ${x.number} · aktiv`, `Version ${x.number} · active`) : t(`Version ${x.number}`, `Version ${x.number}`),
      note: x.note,
    }));
    const d: Entry[] = data.drafts.map((x) => ({ id: x.id, kind: "draft", at: Date.parse(x.createdAt.includes("T") ? x.createdAt : `${x.createdAt.replace(" ", "T")}Z`), who: x.createdBy?.name || "", title: t("Entwurfsstand", "Draft state") }));
    return [...v, ...d].sort((a, b) => b.at - a.at);
  }, [data, activeId, t]);
  const diff = useMemo(() => (graph && current ? graphDiff(graph, current) : null), [graph, current]);
  const marks = useMemo(() => new Map<string, "added" | "changed">(), []);
  if (!data) return <p className="muted">{t("Versionen werden geladen …", "Loading versions …")}</p>;
  return (
    <section className="mt-2.5 display-grid grid-cols-[minmax(13.75rem,18.75rem)_minmax(0,1fr)] gap-3.5 wf-tablet:grid-cols-[minmax(0,1fr)]" aria-label={t("Versionen", "Versions")}>
      <ol className="m-0 max-h-[calc(100dvh-15rem)] list-none [align-self:start] overflow-x-hidden overflow-y-auto rounded-md border border-border p-0 [&>li+li]:border-t [&>li+li]:border-t-border">
        {entries.map((e) => (
          <li key={e.id}>
            <button type="button" className={cn(VERSION, open === e.id && "chosen [background:var(--blue-light)] hover-any:[background:var(--blue-light)]")} aria-pressed={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
              <strong>{e.title}</strong>
              <span className="muted">
                {Number.isFinite(e.at) ? displayDateTime(e.at) : ""}
                {e.who ? ` · ${e.who}` : ""}
              </span>
              {e.note && <span className="text-sm-plus italic">{e.note}</span>}
            </button>
          </li>
        ))}
        {!entries.length && <li className="muted">{t("Noch keine Versionen.", "No versions yet.")}</li>}
      </ol>
      {open && (
        <div className="flex min-w-0 flex-col gap-2.5 [&>.button]:self-start">
          {!graph ? (
            <p className="muted">{t("Wird geladen …", "Loading …")}</p>
          ) : (
            <>
              {diff && <DiffList diff={diff} t={t} />}
              {canRestore && (
                <button
                  type="button"
                  className="button compact"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api("/api/command", { action: "workflow.restore", pageId, versionId: open });
                      onRestored();
                    } catch (e) {
                      onError(e);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <ArrowCounterClockwise /> {t("Als Entwurf wiederherstellen", "Restore as the draft")}
                </button>
              )}
              <div className="wf-version-graph">{renderGraph(graph, marks)}</div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

// What changed from a state to the current draft.
export function DiffList({ diff, t }: { diff: ReturnType<typeof graphDiff>; t: T }) {
  if (!diffSize(diff)) return <p className="muted">{t("Gleich wie der aktuelle Stand.", "Same as the current state.")}</p>;
  return (
    <div className="wf-diff">
      <p className="muted small">{t("Bis zum aktuellen Stand:", "Up to the current state:")}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-md">
        {diff.added.map((n) => (
          <li key={n.id}>
            <span className={cn(MARK, "text-wf-ok")} aria-hidden>
              +
            </span>
            <span className="sr-only">{t("Hinzugefügt: ", "Added: ")}</span>
            <strong>{n.label}</strong> · {typeName(n.type, t)}
          </li>
        ))}
        {diff.removed.map((n) => (
          <li key={n.id}>
            <span className={cn(MARK, "text-wf-fail")} aria-hidden>
              −
            </span>
            <span className="sr-only">{t("Entfernt: ", "Removed: ")}</span>
            <strong>{n.label}</strong> · {typeName(n.type, t)}
          </li>
        ))}
        {diff.changed.map((c) => (
          <li key={c.node.id}>
            <span className={cn(MARK, "text-primary")} aria-hidden>
              ~
            </span>
            <span className="sr-only">{t("Geändert: ", "Changed: ")}</span>
            <strong>{c.node.label}</strong>
            <dl className="mt-0.5 mr-0 mb-0 ml-4 text-sm">
              {c.keys.slice(0, 8).map((k) => (
                <div key={k.key} className="flex flex-wrap gap-1.5">
                  <dt className="text-muted-foreground">{k.key}</dt>
                  <dd className="m-0 wrap-anywhere">
                    <del className="text-wf-fail">{short(k.before)}</del> → <ins className="text-wf-ok no-underline">{short(k.after)}</ins>
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
        {(diff.edgesAdded > 0 || diff.edgesRemoved > 0) && (
          <li className="muted">
            {t(`Verbindungen: ${diff.edgesAdded} neu, ${diff.edgesRemoved} entfernt`, `Connections: ${diff.edgesAdded} new, ${diff.edgesRemoved} removed`)}
          </li>
        )}
      </ul>
    </div>
  );
}
