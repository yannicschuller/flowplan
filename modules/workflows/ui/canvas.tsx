"use client";
// The canvas of a workflow (docs/specs/workflows.md §10.1, §10.10), with
// @xyflow/react: nodes from the draft, dragged (snapped to a 20 px grid)
// and connected by their outputs; Tab goes from node to node in graph
// order, Enter opens the panel, arrows move the selected node (Shift:
// further), Delete removes it, A appends, C connects, Ctrl/Cmd+Z/Y undo and
// redo, Ctrl/Cmd+D duplicates, L shows the list, F fits the view. Loaded
// with the workflow page only (dynamic import), never on phones.
import "@xyflow/react/dist/base.css";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MiniMap,
  applyNodeChanges,
  getBezierPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type NodeChange,
  type NodeSelectionChange,
} from "@xyflow/react";
import { Plus } from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import { isTrigger } from "@/modules/workflows/catalog";
import { nodePorts, outgoing, type WorkflowGraph } from "@/modules/workflows/graph";
import { displayContext, issuesOf, nodeSummary, orderedNodes, portLabel, typeName, worstLevel, type Issue, type Workspace, useStableT } from "./model";
import { cn } from "@/modules/ui/cn";
import { NodeCard, inlineNodes, type CardNode } from "./node-card";
import { DRAG_TYPE } from "./palette";
import { stepStatus } from "./node-panel";
import { shortcutLetter } from "@/modules/ui/keymap";

export type NodeStatus = { status: string; duration: string };
export type CanvasProps = {
  graph: WorkflowGraph;
  ws: Workspace;
  // Draft changes since the active version (§10.2), shown on the cards.
  marks?: Map<string, "added" | "changed">;
  issues: Issue[];
  editable: boolean;
  selected: string | null;
  statuses: Map<string, NodeStatus>;
  onSelect: (id: string | null) => void;
  onMove: (moves: { id: string; x: number; y: number }[]) => void;
  onConnect: (from: { node: string; port: string }, to: string) => void;
  onDeleteNode: (id: string) => void;
  onDeleteEdge: (id: string) => void;
  onAdd: (type: string, position: { x: number; y: number }) => void;
  onAppend: (afterId: string | null) => void;
  onInsert: (edgeId: string) => void;
  onConnectDialog: (id: string) => void;
  onDuplicate: (id: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onList: () => void;
};

const nodeTypes = { wf: NodeCard };

// "+" on a connection: shown while the pointer is over the canvas, the
// connection or its label, or the canvas has the focus; always on touch.
// String.raw keeps the escaped underscores of xyflow's class names.
const EDGE_ADD = cn(
  String.raw`nodrag nopan [pointer-events:all] absolute display-grid h-5.5 w-5.5 place-items-center rounded-[50%] border border-border [background:var(--bg)] text-secondary-text opacity-0 [transition:opacity_0.12s] hover-none:opacity-100 focus-visible:border-primary focus-visible:text-primary focus-visible:opacity-100 motion-reduce:[transition:none] [&_svg]:h-3 [&_svg]:w-3 [&:hover]:border-primary [&:hover]:text-primary [&:hover]:opacity-100 [.react-flow\_\_edge:hover~*_&]:opacity-100 [.react-flow\_\_edgelabel-renderer:hover_&]:opacity-100 [.wf-canvas:focus-within_&]:opacity-100 [.wf-canvas:hover_&]:opacity-100`,
);

// A connection with "+" to insert a node in between.
function InsertEdge(props: EdgeProps<Edge<{ onInsert?: (id: string) => void; label: string }>>) {
  const [path, x, y] = getBezierPath(props);
  return (
    <>
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={props.style} />
      {props.data?.onInsert && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className={EDGE_ADD}
            style={{ transform: `translate(-50%, -50%) translate(${x}px,${y}px)` }}
            aria-label={props.data.label}
            title={props.data.label}
            onClick={() => props.data?.onInsert?.(props.id)}
          >
            <Plus weight="bold" aria-hidden />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
const edgeTypes = { wf: InsertEdge };

function Flow(props: CanvasProps) {
  const t = useStableT();
  const locale = useLocale();
  const { graph, ws, issues, editable, selected, statuses } = props;
  const flow = useReactFlow();
  // Tablets (§10.9): connect by tapping an output, then the target node.
  const [touch, setTouch] = useState(false);
  useSubscription(() => {
    const m = window.matchMedia("(pointer: coarse)");
    const on = () => setTouch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const [pending, setPending] = useState<{ node: string; port: string } | null>(null);
  const ctx = useMemo(() => displayContext(graph, locale, ws), [graph, locale, ws]);
  const inline = useMemo(() => inlineNodes(graph), [graph]);
  const derived = useMemo<CardNode[]>(
    () =>
      orderedNodes(graph).map((n) => {
        const summary = nodeSummary(n, ws, ctx, t);
        const st = statuses.get(n.id);
        const outs = outgoing(graph, n.id).length;
        const level = worstLevel(issuesOf(issues, n.id));
        return {
          id: n.id,
          type: "wf",
          position: n.position,
          selected: n.id === selected,
          deletable: false,
          ariaLabel: [
            `${typeName(n.type, t)}: ${n.label}`,
            summary,
            st ? stepStatus(st.status, t) : "",
            level === "error" ? t("mit Fehlern", "with errors") : level === "warning" ? t("mit Warnungen", "with warnings") : "",
            outs === 1 ? t("1 Verbindung ausgehend", "1 outgoing connection") : t(`${outs} Verbindungen ausgehend`, `${outs} outgoing connections`),
          ]
            .filter(Boolean)
            .join(", "),
          data: {
            node: n,
            typeName: typeName(n.type, t),
            summary,
            level,
            status: st?.status || null,
            statusText: st ? stepStatus(st.status, t) : "",
            duration: st?.duration || "",
            inline: inline.has(n.id),
            inlineText: t("Sofortteil: läuft beim Speichern mit", "Immediate part: runs as the record is saved"),
            ports: nodePorts(n).map((p) => ({ id: p, label: portLabel(p, t, n) })),
            disabledText: t("abgeschaltet", "switched off"),
            mark: props.marks?.get(n.id) || null,
            markText: props.marks?.get(n.id) === "added" ? t("neu", "new") : props.marks?.get(n.id) === "changed" ? t("geändert", "changed") : "",
            onPortTap: touch && editable ? (port: string) => setPending({ node: n.id, port }) : undefined,
            pending: pending?.node === n.id ? pending.port : null,
          },
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, ws, ctx, t, statuses, issues, selected, inline, props.marks, touch, editable, pending],
  );
  const [nodes, setNodes] = useState<CardNode[]>(derived);
  const [previous, setPrevious] = useState(derived);
  if (previous !== derived) {
    setPrevious(derived);
    const old = new Map(nodes.map((n) => [n.id, n]));
    setNodes(derived.map((n) => {
      const o = old.get(n.id);
      return o ? { ...n, measured: o.measured, position: o.dragging ? o.position : n.position, dragging: o.dragging } : n;
    }));
  }
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const edges = useMemo<Edge[]>(() => {
    const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
    return graph.edges.map((e) => ({
      id: e.id,
      source: e.from.node,
      sourceHandle: e.from.port,
      target: e.to.node,
      targetHandle: "in",
      type: editable ? "wf" : "default",
      ariaLabel: t(`Verbindung von „${labels.get(e.from.node)}“ (${portLabel(e.from.port, t)}) nach „${labels.get(e.to.node)}“`, `Connection from “${labels.get(e.from.node)}” (${portLabel(e.from.port, t)}) to “${labels.get(e.to.node)}”`),
      className: `port-${e.from.port}`,
      selected: e.id === selectedEdge,
      data: { onInsert: editable ? props.onInsert : undefined, label: t("Knoten dazwischen einfügen", "Insert a node in between") },
    }));
  }, [graph, editable, props.onInsert, t, selectedEdge]);

  const onNodesChange = useCallback(
    (changes: NodeChange<CardNode>[]) => {
      setNodes((ns) => applyNodeChanges(changes, ns));
      // Selection by the person (click, Enter, Esc, the pane): the panel follows.
      const picked = changes.find((c): c is NodeSelectionChange => c.type === "select" && c.selected);
      if (picked) props.onSelect(picked.id);
      else if (changes.some((c) => c.type === "select" && !c.selected && c.id === selected)) props.onSelect(null);
      const moves = changes.flatMap((c) => (c.type === "position" && c.position && !c.dragging ? [{ id: c.id, x: Math.round(c.position.x), y: Math.round(c.position.y) }] : []));
      if (moves.length && editable) props.onMove(moves);
    },
    [editable, props, selected],
  );
  const wrapper = useRef<HTMLDivElement>(null);
  const focusedNode = () => {
    const el = document.activeElement?.closest?.(".react-flow__node");
    return el?.getAttribute("data-id") || selected;
  };
  const fitView = useCallback((initial: boolean) => {
    const options = initial ? { padding: 0.25, maxZoom: 1.1 } : { padding: 0.2 };
    flow.fitView({ ...options, duration: 0 }).catch(console.error);
  }, [flow]);
  const key = (e: KeyboardEvent) => {
    if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable=true]")) return;
    const mod = e.metaKey || e.ctrlKey;
    const id = focusedNode();
    const k = shortcutLetter(e);
    if (mod && k === "z" && !e.shiftKey) props.onUndo();
    else if (mod && (k === "y" || (k === "z" && e.shiftKey))) props.onRedo();
    else if (mod && k === "d" && id && editable) props.onDuplicate(id);
    else if (mod || e.altKey) return;
    else if ((e.key === "Delete" || e.key === "Backspace") && editable) {
      const edge = document.activeElement?.closest?.(".react-flow__edge");
      const edgeId = edge?.getAttribute("data-id") || selectedEdge;
      if (edgeId && (edge || !id)) {
        props.onDeleteEdge(edgeId);
        setSelectedEdge(null);
      }
      else if (id) props.onDeleteNode(id);
      else return;
    } else if (k === "a" && editable) props.onAppend(id || null);
    else if (k === "c" && id && editable) props.onConnectDialog(id);
    else if (k === "l") props.onList();
    else if (k === "f") fitView(false);
    else if (e.key === "Escape" && selected) props.onSelect(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // Fit the view once the nodes have their sizes.
  const fitted = useRef(false);
  useLayoutSync(() => {
    if (fitted.current || !nodes.length || !nodes.every((n) => n.measured)) return;
    fitted.current = true;
    fitView(true);
  }, [nodes, fitView]);
  return (
    <div className="wf-canvas h-full min-h-80 w-full" ref={wrapper} onKeyDown={key}>
      {pending && (
        <div className="wf-tapbar absolute inset-x-2.5 top-2.5 z-15 flex items-center justify-between gap-2.5 rounded-md border border-primary bg-background px-3 py-2 text-md-plus shadow-raised" role="status">
          <span>{t(`Ziel für „${graph.nodes.find((n) => n.id === pending.node)?.label || ""}“ (${portLabel(pending.port, t, graph.nodes.find((n) => n.id === pending.node))}) antippen …`, `Tap the target for “${graph.nodes.find((n) => n.id === pending.node)?.label || ""}” (${portLabel(pending.port, t, graph.nodes.find((n) => n.id === pending.node))}) …`)}</span>
          <button type="button" className="button compact" onClick={() => setPending(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
        </div>
      )}
      <ReactFlow<CardNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={(changes) => {
          for (const c of changes) if (c.type === "select") setSelectedEdge((cur) => (c.selected ? c.id : cur === c.id ? null : cur));
        }}
        onNodeClick={(_e, n) => {
          if (!pending) return;
          if (n.id !== pending.node) props.onConnect(pending, n.id);
          setPending(null);
        }}
        onNodeDragStop={(_e, _n, dragged) => editable && props.onMove(dragged.map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) })))}
        onConnect={(c: Connection) => c.source && c.target && props.onConnect({ node: c.source, port: c.sourceHandle || "out" }, c.target)}
        isValidConnection={(c) => {
          const to = graph.nodes.find((n) => n.id === c.target);
          return !!to && !isTrigger(to.type) && c.source !== c.target && c.targetHandle === "in";
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG_TYPE)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          const type = e.dataTransfer.getData(DRAG_TYPE);
          if (!type || !editable) return;
          e.preventDefault();
          const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          props.onAdd(type, { x: Math.round(p.x / 20) * 20, y: Math.round(p.y / 20) * 20 });
        }}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable
        nodesFocusable
        edgesFocusable={editable}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        snapToGrid
        snapGrid={[20, 20]}
        minZoom={0.25}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        ariaLabelConfig={{
          "node.a11yDescription.default": t(
            "Enter öffnet die Einstellungen, Pfeiltasten verschieben, Entf löscht, A fügt dahinter an, C verbindet.",
            "Enter opens the settings, arrow keys move, Delete removes, A appends after it, C connects.",
          ),
          "node.a11yDescription.keyboardDisabled": t("Enter öffnet die Einstellungen.", "Enter opens the settings."),
          "edge.a11yDescription.default": t("Entf löscht die Verbindung.", "Delete removes the connection."),
          "controls.ariaLabel": t("Ansicht", "View"),
          "controls.zoomIn.ariaLabel": t("Vergrößern", "Zoom in"),
          "controls.zoomOut.ariaLabel": t("Verkleinern", "Zoom out"),
          "controls.fitView.ariaLabel": t("Alles zeigen", "Fit view"),
          "controls.interactive.ariaLabel": t("Sperren", "Lock"),
          "minimap.ariaLabel": t("Übersichtskarte", "Mini map"),
          "handle.ariaLabel": t("Anschluss", "Handle"),
          "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }: { direction: string; x: number; y: number }) => t(`Verschoben (${direction}) nach ${x}, ${y}`, `Moved ${direction} to ${x}, ${y}`),
        }}
      >
        <Background gap={20} size={1} />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap pannable zoomable position="bottom-right" nodeStrokeWidth={2} style={{ width: 160, height: 100 }} />
      </ReactFlow>
    </div>
  );
}

export default function WorkflowCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}
