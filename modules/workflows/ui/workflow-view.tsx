"use client";
// A workflow page (docs/specs/workflows.md §10): the head with the state,
// who it runs as and the switch; the tabs Editor and Runs. The editor is
// the live draft (use-draft.ts) on a canvas (canvas.tsx, xyflow) or as a
// list, with the palette, the side panel of the selected node, the check,
// test and dry runs, discarding and activating. Phones (< 768 px) show the
// state with an on/off switch, the flow as a list and the runs – editing
// is for tablets and computers. People who may only read see the active
// version.
import "@/modules/workflows/ui/workflow.css";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useCallback, useState, type KeyboardEvent, type ReactNode, useMemo } from "react";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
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
  TreeStructure,
  Users,
  Warning,
} from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import { PublishDialog, useMarketplace } from "@/modules/editor-kit/ui/marketplace";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { isConfigText } from "@/modules/workflows/node-schema";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { isTrigger, nodeSpec } from "@/modules/workflows/catalog";
import { checkGraph, graphFingerprint, issueMessage, newNodeId, workflowGraphSchema, type WorkflowGraph, type WorkflowNode } from "@/modules/workflows/graph";
import { layeredLayout } from "@/modules/whiteboards/whiteboard-autolayout";
import { freeLabel, typeName, type Issue, type PageRef, type Person, type Workspace, type WorkflowState, useStableT, graphDiff } from "./model";
import type { WorkflowErrorHandler } from "./workflow-error-handler";
import { useWorkflowDraft } from "./use-draft";
import { databasesOf, useDatabases } from "./use-databases";
import { Palette } from "./palette";
import { NodePanel } from "./node-panel";
import { ListView } from "./list-view";
import { ActivateDialog, AppendDialog, ConnectDialog, PauseDialog, SettingsDialog, TestDialog } from "./dialogs";
import { ApprovalList, useApprovals } from "./approvals";
import { DiffList, VersionsView } from "./versions";
import { initialConfig } from "./config-form";
import { RunList, RunView, stepStatuses, useRun } from "./runs";
import { AiBuilderDialog, StartScreen } from "./start";
import { useAiAvailability } from "@/modules/ui/ui/ai-context";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import type { CanvasProps, NodeStatus } from "./canvas";
import { shortcutLetter } from "@/modules/ui/keymap";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { cn } from "@/modules/ui/cn";

const NO_STATUS = new Map<string, NodeStatus>();
const NOOP = () => {};

// A tab of the head (Editor, Runs, Approvals, Versions); a waiting approval
// for the reader marks its tab bold with a dot.
const TAB = cn(
  "-mb-px rounded-control border-b-2 border-b-transparent px-3 py-1.75 text-md-plus font-[550] text-secondary-text hover:bg-hover aria-selected:border-b-primary aria-selected:text-foreground",
);
const TAB_ATTENTION = cn(
  "font-demibold after:ms-1.5 after:inline-block after:size-1.75 after:rounded-[50%] after:bg-primary after:align-middle after:content-['']",
);
// The canvas of a graph to look at; in a run and in a version, it fits their layout.
const READONLY = cn(
  "h-[calc(100dvh-15rem)] min-h-95 overflow-hidden rounded-[0.75rem] border border-border [.wf-run-graph_&]:h-[calc(100dvh-18.75rem)] [.wf-version-graph_&]:h-[calc(100dvh-23.75rem)] [.wf-version-graph_&]:min-h-75",
);
const Canvas = dynamic(() => import("./canvas"), { ssr: false, loading: () => <div className="wf-canvas h-full min-h-80 w-full bg-surface" aria-busy="true" /> });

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
  // `retry`: the message offers to try again (reportError in modules/ui/ui/ui.tsx).
  onError: WorkflowErrorHandler;
};

const inField = (el: EventTarget | null) => el instanceof Element && !!el.closest("input, textarea, select, [contenteditable=true], [role=dialog]");

// How many nodes and connections differ from the active version.
function changes(draft: WorkflowGraph, active: WorkflowGraph | null) {
  if (!active) return null;
  const a = new Map(active.nodes.map((n) => [n.id, JSON.stringify({ ...n, position: undefined, note: undefined })]));
  const d = new Map(draft.nodes.map((n) => [n.id, JSON.stringify({ ...n, position: undefined, note: undefined })]));
  let n = 0;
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
  const { pageId, workspaceId, me, workflow } = props;
  const generation = workflow.draft?.generation;
  const currentRef = useLiveRef(props);
  const canSave = () => {
    const next = currentRef.current;
    if (!next) return true;
    if (next.me.id !== me.id || next.workspaceId !== workspaceId) return false;
    return next.pageId !== pageId || (next.editable && next.workflow.canEdit && next.workflow.draft?.generation === generation);
  };
  return <WorkflowPage key={JSON.stringify([workspaceId, me.id, pageId, generation])} {...props} canSave={canSave} />;
}

function WorkflowPage(props: WorkflowViewProps & { canSave: () => boolean }) {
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
  const [opened, setOpened] = useState(false);
  if (!opened && approvals !== null) {
    setOpened(true);
    if (waitingForMe) setTab("approvals");
  }
  const manage = state.canEdit;
  const canEditDraft = manage && props.editable && !!state.draft && !phone;
  const onError = props.onError;
  // The shell sends new arrays on every render: kept while their content is the same.
  const wsKey = JSON.stringify([props.workspaceId, props.pages, props.spaces, props.members]);
  const [kept, setKept] = useState(() => ({ key: wsKey, ws: { workspaceId: props.workspaceId, pages: props.pages, spaces: props.spaces, members: props.members } }));
  let ws = kept.ws;
  if (kept.key !== wsKey) {
    ws = { workspaceId: props.workspaceId, pages: props.pages, spaces: props.spaces, members: props.members };
    setKept({ key: wsKey, ws });
  }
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
  const renderGraph = (graph: WorkflowGraph, statuses: Map<string, NodeStatus>, selected: string | null, onSelect: (id: string | null) => void) => (
    <ReadOnlyGraph graph={graph} ws={ws} statuses={statuses} selected={selected} onSelect={onSelect} list={phone} />
  );
  const renderActivation = (graph: WorkflowGraph, flush: () => Promise<void>, onPick: (id: string) => void) => (
    <ActivateDialog
      open={activating}
      pageId={pageId}
      graph={graph}
      ws={{ ...ws, fields: new Map() }}
      me={props.me}
      runner={state.runner}
      flush={flush}
      onClose={() => setActivating(false)}
      onDone={() => {
        setActivating(false);
        props.onReload();
      }}
      onPick={onPick}
      onError={onError}
    />
  );
  const tabs: { id: typeof tab; label: string }[] = [
    { id: "editor", label: canEditDraft ? t("Editor", "Editor") : t("Ablauf", "Flow") },
    { id: "runs", label: t("Läufe", "Runs") },
    ...(approvals?.length ? [{ id: "approvals" as const, label: waitingForMe ? t(`Freigaben ${waitingForMe}`, `Approvals ${waitingForMe}`) : t("Freigaben", "Approvals") }] : []),
    ...(!phone ? [{ id: "versions" as const, label: t("Versionen", "Versions") }] : []),
  ];
  return (
    <div className={cn("workflow-page wf-tints flex flex-col gap-2.5", phone && "phone")}>
      <header className="wf-head flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-md">
          <StatusBadge tone={status.tone}>{status.text}</StatusBadge>
          {(state.status === "auto_paused" || state.status === "paused") && state.pauseReason && <span className="muted">{localizedMessage(state.pauseReason, locale)}</span>}
          {state.runner && state.status !== "draft" && <span className="muted">{t(`läuft als ${state.runner.name}`, `runs as ${state.runner.name}`)}</span>}
          {state.active && <span className="muted">{t(`Version ${state.active.number}`, `Version ${state.active.number}`)}</span>}
        </div>
        {/* Export, publish and the on/off switch: one group at the right end. */}
        <div className="no-select ml-auto flex items-center gap-1.5">
          {(manage || state.active) && (
            <button
              type="button"
              className="icon-button"
              aria-label={t("Als JSON exportieren", "Export as JSON")}
              title={t("Als JSON exportieren", "Export as JSON")}
              onClick={() => downloadExport(pageId, onError)}
            >
              <DownloadSimple />
            </button>
          )}
          {manage && props.workspaceId && <WorkflowPublish pageId={pageId} workspaceId={props.workspaceId} />}
          {manage && (
            <div className="empty:hidden">
              {phone ? (
                <label className="inline-flex flex-row items-center gap-2 text-md">
                  <span>{t("Aktiv", "Active")}</span>
                  <button
                    type="button"
                    role="switch"
                    className="switch"
                    aria-checked={state.status === "active"}
                    aria-label={t("Workflow aktiv", "Workflow active")}
                    disabled={!state.draft && state.status !== "active"}
                    onClick={() => (state.status === "active" ? setPausing(true) : setActivating(true))}
                  >
                    <span aria-hidden />
                  </button>
                </label>
              ) : state.status === "active" ? (
                <button type="button" className="button compact" onClick={() => setPausing(true)}>
                  <Pause /> {t("Pausieren", "Pause")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      </header>
      {manage && state.status === "active" && state.active?.needsUntrustedSetting && (
        <p className="mx-0 mt-2 mb-0 flex items-start gap-2 rounded-[0.5rem] bg-wf-warn-bg px-2.5 py-2 text-md text-foreground" role="note">
          <Warning aria-hidden className="mt-0.5 flex-none text-wf-warn" />
          <span>
            {t(
              "Die aktive Version lässt eine KI-Ausgabe oder Daten von außen bestimmen, wen der Workflow benachrichtigt oder was er ändert. Sie läuft weiter wie bisher. Zum nächsten Aktivieren lege Empfänger und Ziele fest – oder erlaube es in den Einstellungen des Workflows.",
              "The active version lets an AI output or data from outside decide whom the workflow notifies or what it changes. It keeps running as before. To activate again, set the recipients and targets yourself – or allow it in the workflow’s settings.",
            )}
          </span>
        </p>
      )}
      <div className="no-select flex gap-0.5 border-b border-b-border" role="tablist" aria-label={t("Ansicht", "View")}>
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            id={`wf-tab-${x.id}-${pageId}`}
            aria-selected={tab === x.id}
            aria-controls={`wf-panel-${pageId}`}
            className={cn(TAB, x.id === "approvals" && waitingForMe && TAB_ATTENTION)}
            onClick={() => {
              setTab(x.id);
              if (x.id === "runs") setRunId(null);
            }}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`wf-panel-${pageId}`} aria-labelledby={`wf-tab-${tab}-${pageId}`}>
        {tab === "approvals" ? (
          <ApprovalList approvals={approvals || []} onDecided={reloadApprovals} onOpenRun={openRun} onError={onError} />
        ) : tab === "versions" ? (
          <VersionsView
            pageId={pageId}
            current={shownGraph}
            activeId={state.active?.id || null}
            canRestore={manage && props.editable && !!state.draft}
            onRestored={props.onReload}
            onError={onError}
            renderGraph={(graph) => renderGraph(graph, NO_STATUS, null, NOOP)}
          />
        ) : tab === "runs" ? (
          runId ? (
            <RunView runId={runId} canEdit={manage} onBack={() => setRunId(null)} onError={onError} renderGraph={renderGraph} onApprovals={() => setTab("approvals")} />
          ) : (
            <RunList pageId={pageId} graph={shownGraph} onOpen={setRunId} onError={onError} />
          )
        ) : canEditDraft ? (
          <Editor {...props} ws={ws} renderActivation={renderActivation} onActivate={() => setActivating(true)} onOpenRun={openRun} />
        ) : (
          <>
            {phone && manage && <p className="muted mx-0 mt-1 mb-0">{t("Bearbeiten auf Tablet oder Computer.", "Edit on a tablet or computer.")}</p>}
            {!manage && state.status === "draft" && <p className="muted">{t("Dieser Workflow wurde noch nicht aktiviert.", "This workflow has not been activated yet.")}</p>}
            {(manage ? shownGraph : state.active?.graph) && (
              <ReadOnlyGraph graph={(manage ? shownGraph : state.active?.graph)!} ws={ws} statuses={NO_STATUS} selected={null} onSelect={NOOP} list={phone} />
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
      {phone && manage && state.draft && renderActivation(state.draft.graph, async () => {}, NOOP)}
    </div>
  );
}

// A graph to look at: the canvas (computers, tablets) or the list (phones).
function ReadOnlyGraph({ graph, ws, statuses, selected, onSelect, list }: { graph: WorkflowGraph; ws: Omit<Workspace, "fields">; statuses: Map<string, NodeStatus>; selected: string | null; onSelect: (id: string | null) => void; list: boolean }) {
  const { fields } = useDatabases(databasesOf(graph));
  const full = { ...ws, fields };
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
    onUndo: noop,
    onRedo: noop,
    onList: noop,
  };
  return (
    <div className={READONLY}>
      <Canvas {...canvas} />
    </div>
  );
}

type EditorProps = WorkflowViewProps & {
  ws: Omit<Workspace, "fields">;
  canSave: () => boolean;
  renderActivation: (graph: WorkflowGraph, flush: () => Promise<void>, onPick: (id: string) => void) => ReactNode;
  onActivate: () => void;
  onOpenRun: (id: string) => void;
};

function Editor(props: EditorProps) {
  const t = useStableT();
  const locale = useLocale();
  const { workflow: state, pageId, onError } = props;
  const draftState = state.draft!;
  const showError = (m: string) => onError(new Error(m));
  const draft = useWorkflowDraft({ pageId, state: draftState.state, generation: draftState.generation, editable: props.editable, canSave: props.canSave, onReload: props.onReload, onError: showError });
  const { graph, change } = draft;
  const { info: databases, fields } = useDatabases(databasesOf(graph));
  const ws: Workspace = { ...props.ws, fields };
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"canvas" | "list">("canvas");
  const narrow = useMedia("(max-width: 1100px)");
  const [lastNarrow, setLastNarrow] = useState(narrow);
  const [palette, setPalette] = useState(!narrow);
  if (lastNarrow !== narrow) {
    setLastNarrow(narrow);
    setPalette(!narrow);
  }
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
  // The check: the structure at once, the references from the server.
  const local = checkGraph(parsed(graph)).map((i) => ({ ...i, message: issueMessage(i, locale) }));
  const [server, setServer] = useState<Issue[]>(draftState.issues);
  const validate = useCallback(async (signal: AbortSignal) => {
    const result = await api<{ issues: Issue[] }>("/api/command", { action: "workflow.validate", pageId, graph }, {}, signal);
    return result.issues;
  }, [graph, pageId]);
  useAbortableTask(validate, { delay: 1200, onSuccess: setServer, onError: () => setServer([]) });
  const issues = useMemo(() => {
    const seen = new Set(local.map((i) => `${i.code}:${i.nodeId || ""}:${i.edgeId || ""}`));
    return [...local, ...server.filter((i) => !seen.has(`${i.code}:${i.nodeId || ""}:${i.edgeId || ""}`) && (!i.nodeId || graph.nodes.some((n) => n.id === i.nodeId)))];
  }, [local, server, graph]);
  const errors = issues.filter((i) => i.level === "error").length,
    warnings = issues.length - errors;

  const statuses = testRun ? stepStatuses(testRun.timeline, locale) : NO_STATUS;
  const values = new Map((testRun?.timeline || []).map((s) => [s.nodeId, s.output]));
  const selectedNode = graph.nodes.find((n) => n.id === selected) || null;
  const step = selectedNode && testRun ? [...testRun.timeline].reverse().find((s) => s.nodeId === selectedNode.id) || null : null;
  const changed = (() => {
    if (!state.active) return null;
    return graphFingerprint(parsed(graph)) === graphFingerprint(parsed(state.active.graph)) ? 0 : changes(graph, state.active.graph);
  })();
  // The draft's changes since the active version, marked on the canvas.
  const diff = useMemo(() => showChanges && state.active ? graphDiff(parsed(state.active.graph), parsed(graph)) : null, [showChanges, state.active, graph]);
  const marks = (() => {
    const m = new Map<string, "added" | "changed">();
    for (const n of diff?.added || []) m.set(n.id, "added");
    for (const c of diff?.changed || []) m.set(c.node.id, "changed");
    return m;
  })();
  const triggerDb = graph.nodes.filter((n) => isTrigger(n.type)).map((n) => n.config.database).find(isConfigText);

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
  const deleteNode = (id: string) => {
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
    try {
      await draft.flush();
      await api("/api/command", { action: "workflow.restore", pageId, versionId: state.active.id });
    } catch (e) {
      onError(e);
    }
  };

  const key = (e: KeyboardEvent) => {
    if (inField(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (shortcutLetter(e) === "l") {
      setView((v) => (v === "canvas" ? "list" : "canvas"));
      e.preventDefault();
    }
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
    onMove: (moves) => change((g) => ({ ...g, nodes: g.nodes.map((n) => { const m = moves.find((x) => x.id === n.id); return m ? { ...n, position: { x: m.x, y: m.y } } : n; }) })),
    onConnect: connectNodes,
    onDeleteNode: deleteNode,
    onDeleteEdge: (id) => change((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== id) })),
    onAdd: (type, at) => addNode(type, at),
    onAppend: (id) => setAppend({ after: id }),
    onInsert: (edge) => setAppend({ after: null, edge }),
    onConnectDialog: setConnect,
    onDuplicate: duplicate,
    onUndo: draft.undo,
    onRedo: draft.redo,
    onList: () => setView("list"),
  };
  const saveText =
    draft.save === "saved" ? t("Gespeichert", "Saved") : draft.save === "failed" ? t("Speichern fehlgeschlagen", "Saving failed") : draft.save === "offline" ? t("Offline", "Offline") : t("Speichern …", "Saving …");
  return (
    <div onKeyDown={key}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-2">
        <div className="wf-draft-state flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-md">
          {changed ? (
            <button type="button" className="text-button aria-pressed:font-demibold" aria-pressed={showChanges} onClick={() => setShowChanges(!showChanges)}>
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
            <span className="inline-flex items-center gap-1.25 text-secondary-text">
              <Users aria-hidden /> {t(`${draft.presence.map((p) => p.name).join(", ")} bearbeitet mit`, `${draft.presence.map((p) => p.name).join(", ")} editing too`)}
            </span>
          )}
          <span className={cn("wf-check-state font-[550]", errors ? "selectable text-wf-fail" : warnings ? "text-wf-warn" : "text-wf-ok")}>
            {errors ? (errors === 1 ? t("1 Fehler", "1 error") : t(`${errors} Fehler`, `${errors} errors`)) : warnings ? (warnings === 1 ? t("1 Warnung", "1 warning") : t(`${warnings} Warnungen`, `${warnings} warnings`)) : t("Keine Probleme", "No problems")}
          </span>
        </div>
        <div className="no-select flex flex-wrap items-center gap-1.5">
          <button type="button" className="icon-button" aria-label={t("Rückgängig", "Undo")} title={t("Rückgängig", "Undo")} disabled={!draft.canUndo} onClick={draft.undo}>
            <ArrowCounterClockwise />
          </button>
          <button type="button" className="icon-button" aria-label={t("Wiederholen", "Redo")} title={t("Wiederholen", "Redo")} disabled={!draft.canRedo} onClick={draft.redo}>
            <ArrowClockwise />
          </button>
          <button type="button" className="button compact aria-pressed:[background:var(--blue-light)] aria-pressed:border-primary aria-pressed:text-accent-strong" aria-pressed={view === "list"} onClick={() => setView(view === "canvas" ? "list" : "canvas")}>
            {view === "canvas" ? <ListBullets /> : <Graph />} {view === "canvas" ? t("Liste", "List") : t("Fläche", "Canvas")}
          </button>
          {view === "canvas" && (
            <button type="button" className="button compact" onClick={tidy} disabled={graph.nodes.length < 2}>
              <TreeStructure /> {t("Aufräumen", "Tidy up")}
            </button>
          )}
          {props.editable && aiDraft && (
            <button type="button" className="button compact" onClick={() => setAiOpen(true)}>
              <Sparkle /> {t("Mit KI", "With AI")}
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t("Einstellungen des Workflows", "Workflow settings")}
            title={t("Einstellungen des Workflows", "Workflow settings")}
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen(true)}
          >
            <GearSix />
          </button>
          <button type="button" className="button compact" onClick={() => setTesting("dry")}>
            <Flask /> {t("Probelauf", "Dry run")}
          </button>
          <button type="button" className="button compact" onClick={() => setTesting("test")}>
            <Play /> {t("Testlauf", "Test run")}
          </button>
          {state.active && changed !== 0 && (
            <button type="button" className="button compact" onClick={discard}>
              {t("Verwerfen", "Discard")}
            </button>
          )}
          {(state.status !== "active" || changed !== 0) && (
            <button type="button" className="button compact primary" onClick={props.onActivate}>
              <MagicWand /> {state.status === "active" ? t("Änderungen aktivieren", "Activate changes") : t("Aktivieren", "Activate")}
            </button>
          )}
        </div>
      </div>
      {diff && (
        <div className="wf-changesbar flex max-h-45 items-start justify-between gap-2.5 overflow-y-auto border-b border-b-border bg-surface px-3.5 py-2">
          <DiffList diff={diff} t={t} />
          <button type="button" className="text-button" onClick={() => setShowChanges(false)}>
            {t("Ausblenden", "Hide")}
          </button>
        </div>
      )}
      {testRun && (
        <div className={cn("wf-testbar flex items-center gap-3 rounded-[0.5rem] border border-border bg-surface px-3 py-1.75 text-md", testRun.status === "succeeded" && "border-wf-ok", testRun.status === "failed" && "border-wf-fail")} role="status">
          <span className="min-w-0 flex-1 wrap-anywhere">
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
      <div className={cn("relative display-grid h-[max(30rem,calc(100dvh-25rem))] grid-cols-[auto_minmax(0,1fr)] overflow-hidden rounded-[0.75rem] border border-border bg-background", selectedNode && "grid-cols-[auto_minmax(0,1fr)_minmax(18.75rem,22.5rem)] wf-tablet:grid-cols-[auto_minmax(0,1fr)]")}>
        {props.editable && (
          <div className={cn("wf-side relative flex min-h-0 flex-col border-e border-e-border bg-surface", palette && "w-58 wf-tablet:w-50")}>
            <button type="button" className="icon-button m-1.5 self-end" aria-expanded={palette} aria-label={palette ? t("Knotenliste ausblenden", "Hide the node list") : t("Knotenliste zeigen", "Show the node list")} onClick={() => setPalette(!palette)}>
              <SidebarSimple />
            </button>
            {palette && <Palette onPick={(type) => addNode(type, undefined, appendAfter(selected))} compact={narrow} />}
          </div>
        )}
        <div className="relative min-h-0 min-w-0 overflow-auto">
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
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center *:pointer-events-auto">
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
            onDelete={() => deleteNode(selectedNode.id)}
            onClose={() => setSelected(null)}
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
      {props.renderActivation(graph, draft.flush, setSelected)}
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

// "Im Marketplace veröffentlichen …" (modules/editor-kit/ui/marketplace.tsx): only for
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
        className="icon-button"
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
async function downloadExport(pageId: string, onError: WorkflowErrorHandler) {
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
