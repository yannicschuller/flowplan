"use client";
// The list view (docs/specs/workflows.md §10.2, §10.10): the same graph as
// an ordered outline – triggers first, branches indented below the output
// they start from. Arrow keys move between the nodes, Enter opens the
// settings, Delete removes, A appends behind, C connects. Read-only on
// phones (and for people who may not edit).
import { useMemo, useRef, type KeyboardEvent } from "react";
import { ArrowElbowDownRight, WarningCircle, Warning } from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import type { WorkflowGraph } from "@/modules/workflows/graph";
import { displayContext, issuesOf, nodeSummary, outline, portLabel, typeName, worstLevel, type Issue, type Workspace, useStableT } from "./model";
import { NodeIcon } from "./node-icon";
import { stepStatus } from "./node-panel";
import type { NodeStatus } from "./canvas";
import { shortcutLetter } from "@/modules/ui/keymap";
import { cn } from "@/modules/ui/cn";

export function ListView({
  graph,
  ws,
  issues,
  statuses,
  selected,
  editable,
  onSelect,
  onDelete,
  onAppend,
  onConnect,
}: {
  graph: WorkflowGraph;
  ws: Workspace;
  issues: Issue[];
  statuses: Map<string, NodeStatus>;
  selected: string | null;
  editable: boolean;
  onSelect: (id: string) => void;
  onDelete?: (id: string) => void;
  onAppend?: (id: string) => void;
  onConnect?: (id: string) => void;
}) {
  const t = useStableT();
  const locale = useLocale();
  const ctx = useMemo(() => displayContext(graph, locale, ws), [graph, locale, ws]);
  const rows = useMemo(() => outline(graph), [graph]);
  const list = useRef<HTMLOListElement>(null);
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const move = (from: HTMLElement, by: number) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-node]") || [])];
    items[Math.max(0, Math.min(items.length - 1, items.indexOf(from) + by))]?.focus();
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (e.key === "ArrowDown") move(e.currentTarget, 1);
    else if (e.key === "ArrowUp") move(e.currentTarget, -1);
    else if (e.key === "Home") move(e.currentTarget, -1000);
    else if (e.key === "End") move(e.currentTarget, 1000);
    else if (editable && (e.key === "Delete" || e.key === "Backspace") && onDelete) onDelete(id);
    else if (editable && shortcutLetter(e) === "a" && !e.metaKey && !e.ctrlKey && onAppend) onAppend(id);
    else if (editable && shortcutLetter(e) === "c" && !e.metaKey && !e.ctrlKey && onConnect) onConnect(id);
    else return;
    e.preventDefault();
  };
  if (!rows.length) return <p className="muted px-0 py-6">{t("Noch keine Knoten.", "No nodes yet.")}</p>;
  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-3 [.wf-run-graph_&]:p-0 [.workflow-page.phone_&]:p-0" ref={list} aria-label={t("Ablauf als Liste", "The flow as a list")}>
      {rows.map(({ node, depth, port, via }) => {
        const level = worstLevel(issuesOf(issues, node.id));
        const st = statuses.get(node.id);
        const summary = nodeSummary(node, ws, ctx, t);
        return (
          <li key={node.id} style={{ marginInlineStart: depth * 22 }}>
            {port && via && (
              <span className="muted mx-0 mt-0.5 mb-0.75 flex items-center gap-1.25 text-sm">
                <ArrowElbowDownRight aria-hidden /> {`${labels.get(via)}: ${portLabel(port, t)}`}
              </span>
            )}
            <button
              type="button"
              data-node={node.id}
              className={cn(
                "wf-list-node flex w-full items-center gap-2.5 rounded-control border border-border [background:var(--bg)] px-3 py-2.25 text-start hover-any:[background:var(--hover)]",
                // selected: the global .selected rule (app/globals.css) colours the text.
                node.id === selected && "selected border-primary shadow-wf-ring hover-any:[background:var(--bg)]",
                st?.status === "succeeded" && "border-wf-ok",
                st?.status === "failed" && "border-wf-fail",
              )}
              aria-current={node.id === selected || undefined}
              onClick={() => onSelect(node.id)}
              onKeyDown={(e) => key(e, node.id)}
            >
              <NodeIcon type={node.type} />
              <span className="flex min-w-0 flex-1 flex-col">
                <strong className="font-semibold wrap-anywhere">{node.label}</strong>
                <span className="text-sm-plus wrap-anywhere text-secondary-text">
                  {typeName(node.type, t)}
                  {summary && ` · ${summary}`}
                  {node.disabled && ` · ${t("abgeschaltet", "switched off")}`}
                </span>
              </span>
              {st && (
                <span className="text-sm whitespace-nowrap text-secondary-text">
                  {stepStatus(st.status, t)}
                  {st.duration && ` · ${st.duration}`}
                </span>
              )}
              {level === "error" && <WarningCircle weight="fill" className="selectable text-wf-fail" aria-label={t("Fehler", "Error")} />}
              {level === "warning" && <Warning className="text-wf-warn" aria-label={t("Warnung", "Warning")} />}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
