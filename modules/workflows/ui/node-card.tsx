"use client";
// A node on the canvas (docs/specs/workflows.md §10.2): symbol, label, one
// line about its settings, a dot for the check's findings, ⚡ for the
// immediate part, labelled outputs; during a test or in a run a status ring
// with a symbol (never the colour alone) and the duration.
import { memo } from "react";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { Lightning, Warning, WarningCircle, Check, X, Clock, MinusCircle } from "@phosphor-icons/react";
import { type NodeCategory, isTrigger, nodeSpec, runsInline } from "@/modules/workflows/catalog";
import { outgoing, type WorkflowGraph, type WorkflowNode } from "@/modules/workflows/graph";
import { NodeIcon } from "./node-icon";
import { cn } from "@/modules/ui/cn";

// A node card: wf-card stays for the kept xyflow rules of workflow.css
// (handles, focus) and the tests, its status-* and wf-mark-* too.
const CARD = cn(
  "wf-card relative w-55 rounded-md border border-border bg-background pt-2.25 pr-3 pb-2.5 pl-3.5 text-sm-plus leading-[1.35] shadow-wf-card before:absolute before:inset-y-2 before:inset-s-0 before:w-0.75 before:rounded-[0_0.1875rem_0.1875rem_0] before:bg-border before:content-['']",
);
// The narrow edge of the category (trigger, logic, records and pages, notify, AI, HTTP).
const CATEGORY_EDGE = {
  trigger: "before:bg-primary",
  logic: "before:bg-muted-foreground",
  records: "before:bg-secondary-text",
  pages: "before:bg-secondary-text",
  notify: "before:bg-signal",
  ai: "before:bg-accent-strong",
  http: "before:bg-foreground",
} satisfies Record<NodeCategory, string>;
const STATUS_RING = new Map(Object.entries({
  succeeded: "shadow-wf-ok",
  failed: "shadow-wf-fail",
  running: "shadow-wf-run",
  queued: "shadow-wf-run",
  waiting: "shadow-wf-run",
  skipped: "shadow-wf-idle",
  cancelled: "shadow-wf-idle",
}));
const SUMMARY = cn("mt-0.5 line-clamp-2 text-secondary-text");
const MANY_PORTS = cn("overflow-hidden pe-14.5 text-ellipsis");
const PORT_LABEL = cn("wf-port-label absolute right-2.5 rounded-[0.25rem] bg-background px-0.75 py-0 text-2xs whitespace-nowrap text-secondary-text");

export type CardData = {
  node: WorkflowNode;
  typeName: string;
  summary: string;
  level: "error" | "warning" | null;
  status: string | null;
  statusText: string;
  duration: string;
  inline: boolean;
  inlineText: string;
  ports: { id: string; label: string }[];
  disabledText: string;
  mark?: "added" | "changed" | null;
  markText?: string;
  // Tablets: tapping an output starts a connection (canvas.tsx).
  onPortTap?: (port: string) => void;
  pending?: string | null;
};
export type CardNode = Node<CardData, "wf">;

// The nodes of the immediate part: reached from an inline-capable trigger
// through nodes that run inline.
export function inlineNodes(graph: WorkflowGraph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Set<string>();
  const stack = graph.nodes.filter((n) => isTrigger(n.type) && nodeSpec(n.type)?.inline).map((n) => n.id);
  while (stack.length) {
    const id = stack.pop()!;
    for (const e of outgoing(graph, id)) {
      const next = byId.get(e.to.node);
      if (next && !out.has(next.id) && runsInline(next)) {
        out.add(next.id);
        stack.push(next.id);
      }
    }
  }
  return out;
}
export const runsInlineHere = (graph: WorkflowGraph, node: WorkflowNode) => inlineNodes(graph).has(node.id);

const STATUS_ICON = { succeeded: Check, failed: X, running: Clock, queued: Clock, waiting: Clock, held: Clock, skipped: MinusCircle, cancelled: MinusCircle };
const hasStatusIcon = (status: string): status is keyof typeof STATUS_ICON => Object.hasOwn(STATUS_ICON, status);

function NodeCardView({ data, selected }: NodeProps<CardNode>) {
  const { node } = data;
  const trigger = isTrigger(node.type);
  const S = data.status && hasStatusIcon(data.status) ? STATUS_ICON[data.status] : null;
  return (
    <div
      className={cn(
        CARD,
        CATEGORY_EDGE[nodeSpec(node.type)?.category || "logic"],
        data.mark === "added" && "wf-mark-added border-wf-ok shadow-wf-ring-ok",
        data.mark === "changed" && "wf-mark-changed border-dashed border-primary",
        // selected: the global .selected rule (app/globals.css) colours the card.
        selected && "selected border-primary shadow-wf-ring",
        node.disabled && "border-dashed opacity-60",
        data.status && `status-${data.status}`,
        data.status && STATUS_RING.get(data.status),
      )}
    >
      {data.mark && <span className={cn("absolute -top-2.25 inset-e-2.5 rounded-control border border-current bg-background px-1.5 py-0 text-2xs leading-4 font-demibold", data.mark === "added" ? "text-wf-ok" : "text-primary")}>{data.markText}</span>}
      {!trigger && <Handle type="target" position={Position.Left} id="in" className="wf-handle-in" />}
      <div className="flex items-center gap-1.5 text-xs-plus text-secondary-text">
        <NodeIcon type={node.type} />
        <span className="min-w-0 flex-1 truncate">{data.typeName}</span>
        {data.inline && <Lightning weight="fill" className="text-primary" aria-label={data.inlineText} />}
        {data.level === "error" && <WarningCircle weight="fill" className="selectable text-wf-fail" aria-hidden />}
        {data.level === "warning" && <Warning className="text-wf-warn" aria-hidden />}
      </div>
      <div className={cn("mt-0.75 text-md-plus font-semibold wrap-anywhere text-foreground", data.ports.length > 1 && MANY_PORTS)}>{node.label}</div>
      {data.summary && <div className={cn(SUMMARY, data.ports.length > 1 && MANY_PORTS)}>{data.summary}</div>}
      {node.disabled && <div className={cn(SUMMARY, data.ports.length > 1 && MANY_PORTS)}>{data.disabledText}</div>}
      {S && (
        <div className={cn("mt-1.5 flex items-center gap-1 text-sm font-[550]", data.status === "succeeded" && "text-wf-ok", data.status === "failed" && "text-wf-fail")}>
          <S weight="bold" aria-hidden /> {data.statusText}
          {data.duration && <span> · {data.duration}</span>}
        </div>
      )}
      <div className="absolute inset-y-0 inset-e-0 w-0">
        {data.ports.map((p, i) => (
          <div key={p.id} className="wf-port absolute top-1/2 right-0 flex items-center [transform:translateY(-50%)]" style={{ top: data.ports.length > 1 ? `${((i + 1) / (data.ports.length + 1)) * 100}%` : undefined }}>
            {data.onPortTap ? (
              <button type="button" className={cn(PORT_LABEL, "nodrag pointer-events-auto min-h-7 cursor-pointer rounded-control border border-border px-2 py-0.5", data.pending === p.id && "border-primary bg-blue-light")} aria-pressed={data.pending === p.id} onClick={(e) => (e.stopPropagation(), data.onPortTap!(p.id))}>
                {p.label}
              </button>
            ) : data.ports.length > 1 || p.id !== "out" ? (
              <span className={PORT_LABEL}>{p.label}</span>
            ) : null}
            <Handle type="source" position={Position.Right} id={p.id} className={`wf-handle-out port-${p.id}`} />
          </div>
        ))}
      </div>
    </div>
  );
}
export const NodeCard = memo(NodeCardView);
