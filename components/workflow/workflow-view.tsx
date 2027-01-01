"use client";
// A workflow page (docs/specs/workflows.md §10): the head with the state,
// who it runs as and the switch; the tabs Editor and Runs. The editor is
// the live draft (use-draft.ts) on a canvas (canvas.tsx, xyflow) or as a
// list, with the palette, the side panel of the selected node, the check,
// test and dry runs, discarding and activating. Phones (< 768 px) show the
// state with an on/off switch, the flow as a list and the runs – editing
// is for tablets and computers. People who may only read see the active
// version.
import "@/app/workflow.css";
import dynamic from "next/dynamic";
import { loadView } from "../load-view";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  DotsThree,
  DownloadSimple,
  Flask,
  GearSix,
  Graph,
  ListBullets,
  MagicWand,
  Play,
  Pause,
  SidebarSimple,
  Sparkle,
  Storefront,
  Trash,
  TreeStructure,
  Users,
  Warning,
} from "@phosphor-icons/react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useLocale } from "../i18n";
import { focusKeys, tabStop } from "../choice-keys";
import { MenuContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import { PublishDialog, useMarketplace } from "../marketplace";
import { confirmAsk } from "../confirm-dialog";
import { api } from "../ui";
import { StatusBadge } from "../settings-ui";
import { isTrigger, nodeSpec } from "@/lib/workflows/catalog";
import { checkGraph, graphFingerprint, issueMessage, newNodeId, stableJson, workflowGraphSchema, type WorkflowGraph, type WorkflowNode } from "@/lib/workflows/graph";
import { layeredLayout } from "@/lib/whiteboard-autolayout";
import { freeLabel, orderedNodes, typeName, type Issue, type PageRef, type Person, type Workspace, type WorkflowState, useStableT } from "./model";
import { useWorkflowDraft } from "./use-draft";
import { databasesOf, useDatabases } from "./use-databases";
import { Palette } from "./palette";
import { NodePanel } from "./node-panel";
import { ListView } from "./list-view";
import { ActivateDialog, AppendDialog, ConnectDialog, PauseDialog, SettingsDialog, TestDialog } from "./dialogs";
import { ApprovalList, useApprovals } from "./approvals";
import { DiffList, VersionsView } from "./versions";
import { graphDiff } from "./model";
import { initialConfig } from "./config-form";
import { RunList, RunView, stepStatuses, useRun } from "./runs";
import { AiBuilderDialog, StartScreen } from "./start";
import { useAiAvailability } from "../ai-context";
import { localizedMessage } from "@/lib/i18n-errors";
import type { CanvasProps, NodeStatus } from "./canvas";
import { shortcutLetter, singleKeyOff } from "@/lib/keymap";
import { useMedia } from "../use-media";
import { PHONE_MEDIA } from "@/lib/phone-media";

const NO_STATUS = new Map<string, NodeStatus>();
const NOOP = () => {};
const Canvas = dynamic(() => loadView(() => import("./canvas")), { ssr: false, loading: () => <div className="wf-canvas wf-canvas-loading" aria-busy="true" /> });

export type WorkflowViewProps = {
  pageId: string;
  workspaceId?: string;
  workflow: WorkflowState;
  // The page may be edited here (not read mode, not locked).
  editable: boolean;
  pages: PageRef[];
  spaces: { id: string; name: string }[];
  members: Person[];
  me: Person;
  onReload: () => void;
  // `retry`: the message offers to try again (reportError in components/ui.tsx).
  onError: (error: unknown, retry?: () => void) => void;
};

const inField = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]");

// How many nodes and connections differ from the active version, plus one
// for its settings.
function changes(draft: WorkflowGraph, active: WorkflowGraph | null) {
  if (!active) return null;
  const a = new Map(active.nodes.map((n) => [n.id, JSON.stringify({ ...n, position: undefined, note: undefined })]));
  const d = new Map(draft.nodes.map((n) => [n.id, JSON.stringify({ ...n, position: undefined, note: undefined })]));
  let n = stableJson(draft.settings ?? {}) === stableJson(active.settings ?? {}) ? 0 : 1;
  for (const [id, v] of d) if (a.get(id) !== v) n++;
  for (const id of a.keys()) if (!d.has(id)) n++;
  const ae = new Set(active.edges.map((e) => `${e.from.node}:${e.from.port}>${e.to.node}`));
  const de = new Set(draft.edges.map((e) => `${e.from.node}:${e.from.port}>${e.to.node}`));
  for (const e of de) if (!ae.has(e)) n++;
  for (const e of ae) if (!de.has(e)) n++;
  return n;
}
const parsed = (g: WorkflowGraph) => {
  const r = workflowGraphSchema.safeParse(g);
  return r.success ? r.data : g;
};

export default function WorkflowView(props: WorkflowViewProps) {
  const t = useStableT();
  const locale = useLocale();
  const { workflow: state, pageId } = props;
  const phone = useMedia(PHONE_MEDIA);
  const [tab, setTab] = useState<"editor" | "runs" | "approvals" | "versions">("editor");
  const [runId, setRunId] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [pausing, setPausing] = useState(false);
  const { approvals, reload: reloadApprovals } = useApprovals(pageId, props.onError);
  const waitingForMe = (approvals || []).filter((a) => a.canDecide).length;
  // Opened from an approval request: the approvals first.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || approvals === null) return;
    opened.current = true;
    if (waitingForMe) setTab("approvals");
  }, [approvals, waitingForMe]);
  const [busy, setBusy] = useState(false);
  // The editor reports its live graph and how to save at once.
  const live = useRef<{ graph: WorkflowGraph; flush: () => Promise<void>; select: (id: string) => void } | null>(null);
  const manage = state.canEdit;
  const canEditDraft = manage && props.editable && !!state.draft && !phone;
  const onError = props.onError;
  // The shell sends new arrays on every render: kept while their content is the same.
  const wsKey = JSON.stringify([props.pages, props.spaces, props.members]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ws = useMemo(() => ({ workspaceId: props.workspaceId, pages: props.pages, spaces: props.spaces, members: props.members }), [wsKey, props.workspaceId]);
  const shownGraph = state.draft?.graph || state.active?.graph || null;
  const status =
    state.status === "active"
      ? { tone: "ok" as const, text: t("Aktiv", "Active") }
      : state.status === "paused"
        ? { tone: "warn" as const, text: t("Pausiert", "Paused") }
        : state.status === "auto_paused"
          ? { tone: "error" as const, text: t("Automatisch pausiert", "Paused automatically") }
          : { tone: "off" as const, text: t("Entwurf", "Draft") };
  const openRun = (id: string) => {
    setRunId(id);
    setTab("runs");
  };
  const renderGraph = (graph: WorkflowGraph, statuses: Map<string, NodeStatus>, selected: string | null, onSelect?: (id: string | null) => void) => (
    <ReadOnlyGraph graph={graph} ws={ws} statuses={statuses} selected={selected} onSelect={onSelect} list={phone} />
  );
  const tabs: { id: typeof tab; label: string }[] = [
    { id: "editor", label: canEditDraft ? t("Editor", "Editor") : t("Ablauf", "Flow") },
    { id: "runs", label: t("Läufe", "Runs") },
    ...(approvals?.length ? [{ id: "approvals" as const, label: waitingForMe ? t(`Freigaben ${waitingForMe}`, `Approvals ${waitingForMe}`) : t("Freigaben", "Approvals") }] : []),
    ...(!phone ? [{ id: "versions" as const, label: t("Versionen", "Versions") }] : []),
  ];
  return (
    <div className={`workflow-page${phone ? " phone" : ""}`}>
      <header className="wf-head">
        <div className="wf-state">
          <StatusBadge tone={status.tone}>{status.text}</StatusBadge>
          {(state.status === "auto_paused" || state.status === "paused") && state.pauseReason && <span className="muted">{localizedMessage(state.pauseReason, locale)}</span>}
          {state.runner && state.status !== "draft" && <span className="muted">{t(`läuft als ${state.runner.name}`, `runs as ${state.runner.name}`)}</span>}
          {state.active && <span className="muted">{t(`Version ${state.active.number}`, `Version ${state.active.number}`)}</span>}
        </div>
        {/* Export, publish and the on/off switch: one group at the right end. */}
        <div className="wf-head-actions">
          {(manage || state.active) && (
            <button
              type="button"
              className="icon-button wf-export"
              aria-label={t("Als JSON exportieren", "Export as JSON")}
              title={t("Als JSON exportieren", "Export as JSON")}
              onClick={() => void downloadExport(pageId, onError)}
            >
              <DownloadSimple />
            </button>
          )}
          {manage && props.workspaceId && <WorkflowPublish pageId={pageId} workspaceId={props.workspaceId} />}
          {manage && (
            <div className="wf-switch">
              {phone ? (
                <label className="wf-onoff">
                  <span>{t("Aktiv", "Active")}</span>
                  <button
                    type="button"
                    role="switch"
                    className="switch"
                    aria-checked={state.status === "active"}
                    aria-label={t("Workflow aktiv", "Workflow active")}
                    disabled={busy || (!state.draft && state.status !== "active")}
                    onClick={() => (state.status === "active" ? setPausing(true) : setActivating(true))}
                  >
                    <span aria-hidden />
                  </button>
                </label>
              ) : state.status === "active" ? (
                <button type="button" className="button compact" disabled={busy} onClick={() => setPausing(true)}>
                  <Pause /> {t("Pausieren", "Pause")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      </header>
      {manage && state.status === "active" && state.active?.needsUntrustedSetting && (
        <p className="wf-untrusted-note" role="note">
          <Warning aria-hidden />
          <span>
            {t(
              "Die aktive Version lässt eine KI-Ausgabe oder Daten von außen bestimmen, wen der Workflow benachrichtigt oder was er ändert. Sie läuft weiter wie bisher. Zum nächsten Aktivieren lege Empfänger und Ziele fest – oder erlaube es in den Einstellungen des Workflows.",
              "The active version lets an AI output or data from outside decide whom the workflow notifies or what it changes. It keeps running as before. To activate again, set the recipients and targets yourself – or allow it in the workflow’s settings.",
            )}
          </span>
        </p>
      )}
      {/* A tab loads the canvas or its list: the arrow keys only move, Enter opens. */}
      <div className="wf-tabs" role="tablist" aria-label={t("Ansicht", "View")} onKeyDown={focusKeys}>
        {tabs.map((x, i) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            id={`wf-tab-${x.id}-${pageId}`}
            aria-selected={tab === x.id}
            tabIndex={tabStop(i, tabs.findIndex((y) => y.id === tab))}
            aria-controls={`wf-panel-${pageId}`}
            className={x.id === "approvals" && waitingForMe ? "wf-tab-attention" : undefined}
            onClick={() => {
              setTab(x.id);
              if (x.id === "runs") setRunId(null);
            }}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div className="wf-tab-panel" role="tabpanel" id={`wf-panel-${pageId}`} aria-labelledby={`wf-tab-${tab}-${pageId}`}>
        {tab === "approvals" ? (
          <ApprovalList approvals={approvals || []} onDecided={() => void reloadApprovals()} onOpenRun={openRun} onError={onError} />
        ) : tab === "versions" ? (
          <VersionsView
            pageId={pageId}
            current={shownGraph}
            activeId={state.active?.id || null}
            canRestore={manage && props.editable && !!state.draft}
            onRestored={props.onReload}
            onError={onError}
            renderGraph={(graph) => renderGraph(graph, NO_STATUS, null)}
          />
        ) : tab === "runs" ? (
          runId ? (
            <RunView runId={runId} canEdit={manage} onBack={() => setRunId(null)} onError={onError} renderGraph={renderGraph} onApprovals={() => setTab("approvals")} />
          ) : (
            <RunList pageId={pageId} graph={shownGraph} onOpen={setRunId} />
          )
        ) : canEditDraft ? (
          <Editor {...props} ws={ws} live={live} onActivate={() => setActivating(true)} onOpenRun={openRun} />
        ) : (
          <>
            {phone && manage && <p className="wf-note muted">{t("Bearbeiten auf Tablet oder Computer.", "Edit on a tablet or computer.")}</p>}
            {!manage && state.status === "draft" && <p className="muted">{t("Dieser Workflow wurde noch nicht aktiviert.", "This workflow has not been activated yet.")}</p>}
            {(manage ? shownGraph : state.active?.graph) && (
              <ReadOnlyGraph graph={(manage ? shownGraph : state.active?.graph)!} ws={ws} statuses={NO_STATUS} selected={null} list={phone} />
            )}
          </>
        )}
      </div>
      <PauseDialog
        open={pausing}
        pageId={pageId}
        onClose={() => setPausing(false)}
        onDone={() => {
          setPausing(false);
          props.onReload();
        }}
        onError={onError}
      />
      {manage && state.draft && (
        <ActivateDialog
          open={activating}
          pageId={pageId}
          graph={live.current?.graph || state.draft.graph}
          ws={{ ...ws, fields: new Map() }}
          me={props.me}
          runner={state.runner}
          flush={live.current?.flush || (async () => {})}
          onClose={() => setActivating(false)}
          onDone={() => {
            setActivating(false);
            props.onReload();
          }}
          // No editor to open the node in: its name, no link.
          onPick={canEditDraft ? (id) => live.current?.select(id) : undefined}
          onError={onError}
        />
      )}
    </div>
  );
}

// A graph to look at: the canvas (computers, tablets) or the list (phones).
function ReadOnlyGraph({ graph, ws, statuses, selected, onSelect, list }: { graph: WorkflowGraph; ws: Omit<Workspace, "fields">; statuses: Map<string, NodeStatus>; selected: string | null; onSelect?: (id: string | null) => void; list: boolean }) {
  const { fields } = useDatabases(databasesOf(graph));
  const full = useMemo(() => ({ ...ws, fields }), [ws, fields]);
  const noop = NOOP;
  if (list) return <ListView graph={graph} ws={full} issues={[]} statuses={statuses} selected={selected} editable={false} onSelect={onSelect} />;
  const canvas: CanvasProps = {
    graph,
    ws: full,
    issues: [],
    editable: false,
    selected,
    statuses,
    onSelect,
    onMove: noop,
    onConnect: noop,
    onDeleteNode: noop,
    onDeleteEdge: noop,
    onAdd: noop,
    onAppend: noop,
    onInsert: noop,
    onConnectDialog: noop,
    onDuplicate: noop,
    onList: noop,
  };
  return (
    <div className="wf-readonly">
      <Canvas {...canvas} />
    </div>
  );
}

type EditorProps = WorkflowViewProps & {
  ws: Omit<Workspace, "fields">;
  live: React.MutableRefObject<{ graph: WorkflowGraph; flush: () => Promise<void>; select: (id: string) => void } | null>;
  onActivate: () => void;
  onOpenRun: (id: string) => void;
};

function Editor(props: EditorProps) {
  const t = useStableT();
  const locale = useLocale();
  const { workflow: state, pageId, onError } = props;
  const draftState = state.draft!;
  const showError = useCallback((m: string) => onError(new Error(m)), [onError]);
  const draft = useWorkflowDraft({ pageId, state: draftState.state, generation: draftState.generation, editable: props.editable, onReload: props.onReload, onError: showError });
  const { graph, change } = draft;
  const { info: databases, fields } = useDatabases(databasesOf(graph));
  const ws: Workspace = useMemo(() => ({ ...props.ws, fields }), [props.ws, fields]);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"canvas" | "list">("canvas");
  const [palette, setPalette] = useState(true);
  const [append, setAppend] = useState<{ after: string | null; edge?: string } | null>(null);
  const [connect, setConnect] = useState<string | null>(null);
  const [testing, setTesting] = useState<"test" | "dry" | null>(null);
  const [testRunId, setTestRunId] = useState<string | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  // Drafting with AI only where it is usable – never with the AI switched off (#1374).
  const aiDraft = useAiAvailability("workflows", null) !== "hidden";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const testRun = useRun(testRunId, onError);
  const narrow = useMedia("(max-width: 1100px)");
  useEffect(() => setPalette(!narrow), [narrow]);
  props.live.current = { graph, flush: draft.flush, select: (id) => setSelected(id) };
  // From a node into its settings and back (the panel stands after the whole canvas).
  const workspace = useRef<HTMLDivElement>(null);
  const toPanel = () => requestAnimationFrame(() => workspace.current?.querySelector<HTMLElement>(".wf-panel h2")?.focus());
  const toNode = (id: string) => workspace.current?.querySelector<HTMLElement>(`:is(.react-flow__node[data-id="${CSS.escape(id)}"], [data-node="${CSS.escape(id)}"])`)?.focus({ preventScroll: true });

  // The check: the structure at once, the references from the server.
  const local = useMemo(() => checkGraph(parsed(graph) as WorkflowGraph).map((i) => ({ ...i, message: issueMessage(i, locale) })), [graph, locale]);
  const [server, setServer] = useState<Issue[]>(draftState.issues);
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        setServer((await api<{ issues: Issue[] }>("/api/command", { action: "workflow.validate", pageId, graph })).issues);
      } catch {
        setServer([]);
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [graph, pageId]);
  const issues = useMemo(() => {
    const seen = new Set(local.map((i) => `${i.code}:${i.nodeId || ""}:${i.edgeId || ""}`));
    return [...local, ...server.filter((i) => !seen.has(`${i.code}:${i.nodeId || ""}:${i.edgeId || ""}`) && (!i.nodeId || graph.nodes.some((n) => n.id === i.nodeId)))];
  }, [local, server, graph]);
  const errors = issues.filter((i) => i.level === "error").length,
    warnings = issues.length - errors;

  const statuses = useMemo(() => (testRun ? stepStatuses(testRun.timeline, locale) : NO_STATUS), [testRun, locale]);
  const values = useMemo(() => new Map((testRun?.timeline || []).map((s) => [s.nodeId, s.output])), [testRun]);
  const selectedNode = graph.nodes.find((n) => n.id === selected) || null;
  const step = selectedNode && testRun ? [...testRun.timeline].reverse().find((s) => s.nodeId === selectedNode.id) || null : null;
  const changed = useMemo(() => {
    if (!state.active) return null;
    return graphFingerprint(parsed(graph)) === graphFingerprint(parsed(state.active.graph)) ? 0 : changes(graph, state.active.graph);
  }, [graph, state.active]);
  // The draft's changes since the active version, marked on the canvas.
  const diff = useMemo(() => (showChanges && state.active ? graphDiff(parsed(state.active.graph), parsed(graph)) : null), [showChanges, state.active, graph]);
  const marks = useMemo(() => {
    const m = new Map<string, "added" | "changed">();
    for (const n of diff?.added || []) m.set(n.id, "added");
    for (const c of diff?.changed || []) m.set(c.node.id, "changed");
    return m;
  }, [diff]);
  const triggerDb = graph.nodes.find((n) => isTrigger(n.type) && typeof n.config.database === "string")?.config.database as string | undefined;

  /* ---------- Edits ---------- */
  const edgeId = () => `e_${Math.random().toString(36).slice(2, 12)}`;
  const addNode = (type: string, at?: { x: number; y: number }, after?: { node: string; port: string } | null, insert?: string) => {
    const id = newNodeId();
    change((g) => {
      const prev = after ? g.nodes.find((n) => n.id === after.node) : null;
      const lowest = g.nodes.reduce((m, n) => Math.max(m, n.position.y), -140);
      const position = at || (prev ? { x: prev.position.x + 280, y: prev.position.y } : { x: 0, y: lowest + 140 });
      const node: WorkflowNode = { id, type, typeVersion: 1, label: freeLabel(g, typeName(type, t)), note: "", position, disabled: false, config: initialConfig(type, { database: triggerDb }) };
      let edges = g.edges;
      const old = insert ? g.edges.find((e) => e.id === insert) : null;
      if (old) {
        node.position = { x: Math.round(((g.nodes.find((n) => n.id === old.from.node)?.position.x ?? 0) + (g.nodes.find((n) => n.id === old.to.node)?.position.x ?? 0)) / 2), y: (g.nodes.find((n) => n.id === old.to.node)?.position.y ?? 0) + 120 };
        edges = [...g.edges.filter((e) => e.id !== old.id), { id: edgeId(), from: old.from, to: { node: id, port: "in" } }];
        if (!isTrigger(type) && nodeSpec(type)?.ports({}).includes("out")) edges.push({ id: edgeId(), from: { node: id, port: "out" }, to: old.to });
      } else if (prev && !isTrigger(type)) edges = [...g.edges, { id: edgeId(), from: { node: prev.id, port: after!.port }, to: { node: id, port: "in" } }];
      return { ...g, nodes: [...g.nodes, node], edges };
    });
    setSelected(id);
  };
  const appendAfter = (afterId: string | null) => {
    const node = graph.nodes.find((n) => n.id === afterId);
    const port = node ? nodeSpec(node.type)?.ports(node.config)[0] : undefined;
    return node && port ? { node: node.id, port } : null;
  };
  // What had the focus goes with a deleted node or connection and with the
  // closed panel: a node gets it, else the area around them.
  const main = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ node?: string } | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    const id = refocus.current.node && CSS.escape(refocus.current.node);
    refocus.current = null;
    ((id && main.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"], [data-node="${id}"]`)) || main.current)?.focus();
  });
  const deleteNode = (id: string) => {
    const order = orderedNodes(graph);
    const at = order.findIndex((n) => n.id === id);
    refocus.current = { node: (order[at - 1] || order[at + 1])?.id };
    // Its own undo step, also right after typing.
    draft.stopCapturing();
    change((g) => ({ ...g, nodes: g.nodes.filter((n) => n.id !== id), edges: g.edges.filter((e) => e.from.node !== id && e.to.node !== id) }));
    if (selected === id) setSelected(null);
  };
  const connectNodes = (from: { node: string; port: string }, to: string) =>
    change((g) => {
      const target = g.nodes.find((n) => n.id === to);
      if (!target || isTrigger(target.type) || from.node === to || g.edges.some((e) => e.from.node === from.node && e.from.port === from.port && e.to.node === to)) return g;
      return { ...g, edges: [...g.edges, { id: edgeId(), from, to: { node: to, port: "in" } }] };
    });
  const duplicate = (id: string) => {
    const copy = newNodeId();
    change((g) => {
      const n = g.nodes.find((x) => x.id === id);
      if (!n) return g;
      return { ...g, nodes: [...g.nodes, { ...structuredClone(n), id: copy, label: freeLabel(g, n.label), position: { x: n.position.x + 40, y: n.position.y + 100 } }] };
    });
    setSelected(copy);
  };
  const tidy = () =>
    change((g) => {
      const layout = layeredLayout(
        g.nodes.map((n) => ({ id: n.id, w: 240, h: 100 })),
        g.edges.map((e) => ({ from: e.from.node, to: e.to.node })),
        { direction: "LR", rankGap: 80, nodeGap: 40 },
      );
      return { ...g, nodes: g.nodes.map((n) => ({ ...n, position: layout.get(n.id) ? { x: Math.round(layout.get(n.id)!.x / 20) * 20, y: Math.round(layout.get(n.id)!.y / 20) * 20 } : n.position })) };
    });
  const discard = async () => {
    if (!state.active) return;
    if (!(await confirmAsk(t("Zurück zur aktiven Version? Der jetzige Entwurf bleibt in den Versionen.", "Back to the active version? The current draft stays in the versions."), t("Verwerfen", "Discard"), { dismiss: t("Weiter bearbeiten", "Continue editing") }))) return;
    try {
      await draft.flush();
      await api("/api/command", { action: "workflow.restore", pageId, versionId: state.active.id });
    } catch (e) {
      onError(e);
    }
  };

  const key = (e: KeyboardEvent) => {
    if (inField(e.target) || e.altKey || singleKeyOff(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = shortcutLetter(e);
    // Undo and redo from anywhere in the editor, the list and the panel too.
    if (mod && k === "z" && !e.shiftKey) draft.undo();
    else if (mod && (k === "y" || k === "z")) draft.redo();
    else if (!mod && k === "l") setView((v) => (v === "canvas" ? "list" : "canvas"));
    else return;
    e.preventDefault();
  };
  const canvasProps: CanvasProps = {
    graph,
    ws,
    marks,
    issues,
    editable: props.editable,
    selected,
    statuses,
    onSelect: setSelected,
    onOpen: toPanel,
    onMove: (moves) => change((g) => ({ ...g, nodes: g.nodes.map((n) => { const m = moves.find((x) => x.id === n.id); return m ? { ...n, position: { x: m.x, y: m.y } } : n; }) })),
    onConnect: connectNodes,
    onDeleteNode: deleteNode,
    onDeleteEdge: (id) => {
      refocus.current = { node: graph.edges.find((e) => e.id === id)?.from.node };
      change((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== id) }));
    },
    onAdd: (type, at) => addNode(type, at),
    onAppend: (id) => setAppend({ after: id }),
    onInsert: (edge) => setAppend({ after: null, edge }),
    onConnectDialog: setConnect,
    onDuplicate: duplicate,
    onList: () => setView("list"),
  };
  const saveText =
    draft.save === "saved" ? t("Gespeichert", "Saved") : draft.save === "failed" ? t("Speichern fehlgeschlagen", "Saving failed") : draft.save === "offline" ? t("Offline", "Offline") : t("Speichern …", "Saving …");
  return (
    <div className="wf-editor" onKeyDown={key}>
      <div className="wf-draftbar">
        <div className="wf-draft-state">
          {changed ? (
            <button type="button" className="text-button wf-changes-toggle" aria-pressed={showChanges} onClick={() => setShowChanges(!showChanges)}>
              {changed === 1
                ? t(`Entwurf · 1 Änderung seit Version ${state.active!.number}`, `Draft · 1 change since version ${state.active!.number}`)
                : t(`Entwurf · ${changed} Änderungen seit Version ${state.active!.number}`, `Draft · ${changed} changes since version ${state.active!.number}`)}
            </button>
          ) : (
            <span>{changed === null ? t("Entwurf · noch nie aktiviert", "Draft · never activated") : t(`Entwurf = Version ${state.active!.number}`, `Draft = version ${state.active!.number}`)}</span>
          )}
          <span className="muted" role="status">
            {saveText}
          </span>
          {draft.presence.length > 0 && (
            <span className="wf-presence">
              <Users aria-hidden /> {t(`${draft.presence.map((p) => p.name).join(", ")} bearbeitet mit`, `${draft.presence.map((p) => p.name).join(", ")} editing too`)}
            </span>
          )}
          <span className={`wf-check-state${errors ? " is-error" : warnings ? " is-warning" : ""}`}>
            {errors ? (errors === 1 ? t("1 Fehler", "1 error") : t(`${errors} Fehler`, `${errors} errors`)) : warnings ? (warnings === 1 ? t("1 Warnung", "1 warning") : t(`${warnings} Warnungen`, `${warnings} warnings`)) : t("Keine Probleme", "No problems")}
          </span>
        </div>
        <div className="wf-actions">
          <button type="button" className="icon-button" aria-label={t("Rückgängig", "Undo")} title={t("Rückgängig", "Undo")} disabled={!draft.canUndo} onClick={draft.undo}>
            <ArrowCounterClockwise />
          </button>
          <button type="button" className="icon-button" aria-label={t("Wiederholen", "Redo")} title={t("Wiederholen", "Redo")} disabled={!draft.canRedo} onClick={draft.redo}>
            <ArrowClockwise />
          </button>
          <button type="button" className={`button compact${view === "list" ? " chosen" : ""}`} onClick={() => setView(view === "canvas" ? "list" : "canvas")}>
            {view === "canvas" ? <ListBullets /> : <Graph />} {view === "canvas" ? t("Liste", "List") : t("Fläche", "Canvas")}
          </button>
          {props.editable && aiDraft && (
            <button type="button" className="button compact" onClick={() => setAiOpen(true)}>
              <Sparkle /> {t("Mit KI", "With AI")}
            </button>
          )}
          <button type="button" className="button compact" onClick={() => setTesting("dry")}>
            <Flask /> {t("Probelauf", "Dry run")}
          </button>
          <button type="button" className="button compact" onClick={() => setTesting("test")}>
            <Play /> {t("Testlauf", "Test run")}
          </button>
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button type="button" className="icon-button" aria-label={t("Mehr", "More")} title={t("Mehr", "More")}>
                <DotsThree size={20} />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent className="dropdown" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                {view === "canvas" && (
                  <Dropdown.Item className="dropdown-item" onSelect={tidy} disabled={graph.nodes.length < 2}>
                    <TreeStructure /> {t("Aufräumen", "Tidy up")}
                  </Dropdown.Item>
                )}
                <Dropdown.Item className="dropdown-item" onSelect={() => setSettingsOpen(true)}>
                  <GearSix /> {t("Einstellungen des Workflows", "Workflow settings")}
                </Dropdown.Item>
                {state.active && changed !== 0 && (
                  <>
                    <Dropdown.Separator className="dropdown-separator" />
                    <Dropdown.Item className="dropdown-item danger" onSelect={() => void discard()}>
                      <Trash /> {t("Verwerfen", "Discard")}
                    </Dropdown.Item>
                  </>
                )}
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
          {(state.status !== "active" || changed !== 0) && (
            <button type="button" className="button compact primary" onClick={props.onActivate}>
              <MagicWand /> {state.status === "active" ? t("Änderungen aktivieren", "Activate changes") : t("Aktivieren", "Activate")}
            </button>
          )}
        </div>
      </div>
      {diff && (
        <div className="wf-changesbar">
          <DiffList diff={diff} t={t} />
          <button type="button" className="text-button" onClick={() => setShowChanges(false)}>
            {t("Ausblenden", "Hide")}
          </button>
        </div>
      )}
      {testRun && (
        <div className={`wf-testbar status-${testRun.status}`} role="status">
          <span>
            {testRun.mode === "dry" ? t("Probelauf", "Dry run") : t("Testlauf", "Test run")}: {statusWord(testRun.status, t)}
            {testRun.error ? ` – ${localizedMessage(testRun.error, locale)}` : ""}
          </span>
          <button type="button" className="text-button" onClick={() => props.onOpenRun(testRun.id)}>
            {t("Lauf ansehen", "View the run")}
          </button>
          <button type="button" className="text-button" onClick={() => setTestRunId(null)}>
            {t("Ausblenden", "Hide")}
          </button>
        </div>
      )}
      <div ref={workspace} className={`wf-workspace${palette ? " with-palette" : ""}${selectedNode ? " with-panel" : ""}`}>
        {props.editable && (
          <div className={`wf-side${palette ? " open" : ""}`}>
            <button type="button" className="icon-button wf-palette-toggle" aria-expanded={palette} aria-label={palette ? t("Knotenliste ausblenden", "Hide the node list") : t("Knotenliste zeigen", "Show the node list")} onClick={() => setPalette(!palette)}>
              <SidebarSimple />
            </button>
            {palette && <Palette onPick={(type) => addNode(type, undefined, appendAfter(selected))} compact={narrow} />}
          </div>
        )}
        <div className="wf-main" ref={main} tabIndex={-1}>
          {view === "canvas" ? (
            <Canvas {...canvasProps} />
          ) : (
            <ListView
              graph={graph}
              ws={ws}
              issues={issues}
              statuses={statuses}
              selected={selected}
              editable={props.editable}
              onSelect={setSelected}
              onDelete={deleteNode}
              onAppend={(id) => setAppend({ after: id })}
              onConnect={setConnect}
            />
          )}
          {!graph.nodes.length &&
            (props.editable ? (
              <StartScreen pageId={pageId} ws={ws} timeZone={graph.settings?.timeZone || "UTC"} onBlank={() => setAppend({ after: null })} onApply={(g) => change(() => g)} onAi={aiDraft ? () => setAiOpen(true) : undefined} onError={onError} />
            ) : (
              <div className="wf-empty-canvas">
                <p>{t("Noch keine Knoten.", "No nodes yet.")}</p>
              </div>
            ))}
        </div>
        {selectedNode && (
          <NodePanel
            pageId={pageId}
            graph={graph}
            node={selectedNode}
            ws={ws}
            databases={databases}
            issues={issues}
            step={step}
            values={values}
            editable={props.editable}
            onChange={(node) => change((g) => ({ ...g, nodes: g.nodes.map((n) => (n.id === node.id ? node : n)) }))}
            onConnect={() => setConnect(selectedNode.id)}
            onDelete={() => deleteNode(selectedNode.id)}
            onBack={() => toNode(selectedNode.id)}
            onClose={() => {
              refocus.current = { node: selectedNode.id };
              setSelected(null);
            }}
          />
        )}
      </div>
      <AppendDialog
        open={!!append}
        title={append?.edge ? t("Knoten dazwischen einfügen", "Insert a node in between") : append?.after ? t("Knoten anfügen", "Append a node") : t("Knoten hinzufügen", "Add a node")}
        triggers={!append?.after && !append?.edge}
        onClose={() => setAppend(null)}
        onPick={(type) => {
          const a = append;
          setAppend(null);
          addNode(type, undefined, a?.after ? appendAfter(a.after) : null, a?.edge);
        }}
      />
      <AiBuilderDialog
        open={aiOpen}
        pageId={pageId}
        replaces={graph.nodes.length > 0}
        onClose={() => setAiOpen(false)}
        onApply={(g) => {
          change(() => g);
          setAiOpen(false);
        }}
        onError={onError}
      />
      <SettingsDialog open={settingsOpen} graph={graph} editable={props.editable} onChange={change} onClose={() => setSettingsOpen(false)} />
      <ConnectDialog graph={graph} nodeId={connect} onClose={() => setConnect(null)} onConnect={(port, to) => connectNodes({ node: connect!, port }, to)} onRemove={(id) => change((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== id) }))} />
      <TestDialog
        open={!!testing}
        mode={testing || "dry"}
        pageId={pageId}
        graph={graph}
        ws={ws}
        databases={databases}
        flush={draft.flush}
        onClose={() => setTesting(null)}
        onStarted={(id) => {
          setTesting(null);
          setTestRunId(id);
        }}
        onError={onError}
      />
    </div>
  );
}

function statusWord(s: string, t: (de: string, en: string) => string) {
  if (s === "succeeded") return t("erfolgreich", "succeeded");
  if (s === "failed") return t("fehlgeschlagen", "failed");
  if (s === "cancelled") return t("abgebrochen", "cancelled");
  return t("läuft …", "running …");
}

// "Im Marketplace veröffentlichen …" (components/marketplace.tsx): only for
// those who manage the workflow, when the marketplace is on.
function WorkflowPublish({ pageId, workspaceId }: { pageId: string; workspaceId: string }) {
  const t = useStableT();
  const config = useMarketplace();
  const [open, setOpen] = useState(false);
  if (!config) return null;
  return (
    <>
      <button
        type="button"
        className="icon-button wf-export"
        aria-label={t("Im Marketplace veröffentlichen …", "Publish to the marketplace …")}
        title={t("Im Marketplace veröffentlichen …", "Publish to the marketplace …")}
        onClick={() => setOpen(true)}
      >
        <Storefront />
      </button>
      {open && <PublishDialog config={config} source={{ kind: "workflow", workspaceId, id: pageId }} onClose={() => setOpen(false)} />}
    </>
  );
}

// The workflow as a JSON file (GET /api/workflows/{id}/export): never secrets.
async function downloadExport(pageId: string, onError: (e: unknown) => void) {
  try {
    const file = await api<{ title?: string }>(`/api/workflows/${pageId}/export`);
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(file.title || "workflow").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)}.flowplan-workflow.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    onError(e);
  }
}
