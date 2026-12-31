"use client";
// The workspace as a graph: pages are dots, links between them are lines.
// A small force layout places linked pages close together; drag to pan,
// scroll or pinch to zoom, click a page to open it. By keyboard the graph is
// one Tab stop: arrow keys go from dot to dot, + and - zoom, 0 shows all.
import { counted } from "@/lib/counted";
import { useT } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Graph, MagnifyingGlass, Minus, Plus } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { LoadState } from "./load-state";
import { EmptyState } from "./ui-kit";
import { api } from "./ui";
import { graphRows, MIN_ZOOM, nextDot, zoomGraph } from "@/lib/graph-view";
import { GraphOptions, type ChosenPlaces, type DaysMode, type GraphPlaces, type GraphSettings } from "./graph-options";

// Records carry the database they belong to (pageId); a month of a journal
// the journal it opens (journalId) and how many days it stands for.
type Node = { id: string; title: string; icon: string; kind: string; links: number; pageId?: string; pageTitle?: string; journalId?: string; days?: number };
type Edge = { from: string; to: string; kind: "link" | "relation" | "parent" };
type Answer = {
  nodes: Node[];
  edges: Edge[];
  places: GraphPlaces;
  // Dots left out of a graph too large to draw (lib/page-graph.ts).
  omitted: { linked: number; below: number; alone: number; lines: boolean };
};
type Point = { x: number; y: number; vx: number; vy: number };

// Fewer rounds for large graphs: the browser stands still meanwhile.
export const layoutSteps = (count: number) => Math.max(60, Math.min(300, Math.round(60_000_000 / (0.26 * count * count + 1))));

// The choices kept on this device; a browser without storage keeps none.
const kept = (key: string) => {
  try {
    return localStorage.getItem(`flowplan:graph-${key}`);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(`flowplan:graph-${key}`, value);
  } catch {}
};
// With more dots than this they get smaller, and zoomed out only the best
// connected ones carry their title.
const CROWDED = 300;
const CROWDED_TITLES = 60;
const NOWHERE: ChosenPlaces = { spaces: [], databases: [] };
export function keptPlaces(raw: string | null): ChosenPlaces {
  try {
    const value = JSON.parse(raw || "{}") as Partial<Record<keyof ChosenPlaces, unknown>> | null;
    const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 50) : []);
    return { spaces: ids(value?.spaces), databases: ids(value?.databases) };
  } catch {
    return NOWHERE;
  }
}

// Deterministic start positions (a spiral), then repulsion between all
// pages, springs along edges and a pull to the middle.
export function layoutGraph(nodes: Node[], edges: Edge[], steps = layoutSteps(nodes.length)) {
  const pos = new Map<string, Point>();
  nodes.forEach((node, i) => {
    const angle = i * 2.399963;
    const radius = 30 * Math.sqrt(i + 1);
    pos.set(node.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, vx: 0, vy: 0 });
  });
  const list = nodes.map((n) => pos.get(n.id)!);
  const springs: [Point, Point, number][] = [];
  for (const e of edges) {
    const a = pos.get(e.from),
      b = pos.get(e.to);
    if (a && b) springs.push([a, b, e.kind === "parent" ? 0.5 : 1]);
  }
  const many = list.length > 400;
  const linked = new Set(springs.flatMap(([a, b]) => [a, b]));
  for (let step = 0; step < steps; step++) {
    const cool = 1 - step / steps;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      // Large graphs: only a sample of pairs per step keeps it quick.
      for (let j = i + 1; j < list.length; j += many ? 1 + ((i + step) % 4) : 1) {
        const b = list[j];
        let dx = a.x - b.x,
          dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = 0.1;
          dy = 0.1;
          d2 = 0.02;
        }
        if (d2 > 250_000) continue;
        const force = 900 / d2;
        a.vx += dx * force;
        a.vy += dy * force;
        b.vx -= dx * force;
        b.vy -= dy * force;
      }
    }
    for (const [a, b, strength] of springs) {
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = ((d - 70) / d) * 0.04 * strength;
      a.vx += dx * force;
      a.vy += dy * force;
      b.vx -= dx * force;
      b.vy -= dy * force;
    }
    for (const p of list) {
      // Pages without links gather in a ring around the connected ones.
      const pull = linked.has(p) ? 0.004 : 0.012;
      p.vx -= p.x * pull;
      p.vy -= p.y * pull;
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const limit = 12 * cool + 0.5;
      if (speed > limit) {
        p.vx = (p.vx / speed) * limit;
        p.vy = (p.vy / speed) * limit;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
  }
  return pos;
}

export function PageGraph({
  workspaceId,
  currentId,
  onOpen,
  onError,
}: {
  workspaceId: string;
  currentId?: string | null;
  onOpen: (id: string, rowId?: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [graph, setGraph] = useState<Answer | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [settings, setSettings] = useState<GraphSettings>(() => {
    const days = kept("days");
    return {
      parents: false,
      orphans: true,
      days: days === "hide" || days === "show" ? days : "month",
      // Off at first: with it every linked record of every database is a dot.
      relations: kept("relations") === "1",
      linked: kept("linked") === "1",
    };
  });
  const { parents, orphans, days, relations, linked } = settings;
  const change = (patch: Partial<GraphSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    if (patch.days) keep("days", patch.days);
    if (patch.relations !== undefined) keep("relations", patch.relations ? "1" : "0");
    if (patch.linked !== undefined) keep("linked", patch.linked ? "1" : "0");
  };
  // The chosen places, kept per workspace.
  const [chosen, setChosen] = useState(() => keptPlaces(kept(`places:${workspaceId}`)));
  const choose = (next: ChosenPlaces) => {
    setChosen(next);
    keep(`places:${workspaceId}`, JSON.stringify(next));
  };
  const spaceIds = chosen.spaces.join(","),
    databaseIds = chosen.databases.join(",");
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  // Fingers on the graph, and what two of them started from.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; middle: { x: number; y: number }; view: typeof view } | null>(null);
  // The dot Tab leads to: the one last focused.
  const [stop, setStop] = useState<string | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    let live = true;
    setFailed(null);
    const filtered = spaceIds || databaseIds;
    const query = new URLSearchParams({
      workspace: workspaceId,
      days,
      ...(spaceIds ? { spaces: spaceIds } : {}),
      ...(databaseIds ? { databases: databaseIds } : {}),
      ...(linked && filtered ? { linked: "1" } : {}),
      ...(relations ? { relations: "1" } : {}),
    });
    api<Answer>(`/api/graph?${query}`)
      .then((next) => {
        if (!live) return;
        loaded.current = true;
        setGraph(next);
        // Kept places that are all gone (deleted, no longer readable): everything.
        const offered = new Set([...next.places.spaces, ...next.places.databases].map((p) => p.id));
        if (filtered && ![...spaceIds.split(","), ...databaseIds.split(",")].some((id) => offered.has(id))) setChosen(NOWHERE);
      })
      .catch((e) => {
        if (!live) return;
        // Another view did not come: the graph shown stays.
        if (loaded.current) onError((e as Error).message);
        else setFailed(e);
      });
    return () => {
      live = false;
    };
  }, [workspaceId, onError, days, spaceIds, databaseIds, linked, relations, attempt]);
  const edges = useMemo(
    () => (graph?.edges || []).filter((e) => parents || e.kind !== "parent"),
    [graph, parents],
  );
  const nodes = useMemo(() => {
    if (!graph) return [];
    const connected = new Set(edges.flatMap((e) => [e.from, e.to]));
    return graph.nodes.filter((n) => orphans || connected.has(n.id) || n.id === currentId);
  }, [graph, edges, orphans, currentId]);
  const positions = useMemo(() => layoutGraph(nodes, edges), [nodes, edges]);
  // Fit the graph into view once it is laid out.
  const fit = useCallback(() => {
    if (!svg.current || !nodes.length) return;
    const xs = [...positions.values()].map((p) => p.x);
    const ys = [...positions.values()].map((p) => p.y);
    const width = svg.current.clientWidth || 800;
    const height = svg.current.clientHeight || 600;
    const spanX = Math.max(100, Math.max(...xs) - Math.min(...xs) + 120);
    const spanY = Math.max(100, Math.max(...ys) - Math.min(...ys) + 80);
    const k = Math.min(2, Math.max(MIN_ZOOM, Math.min(width / spanX, height / spanY)));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    setView({ x: width / 2 - cx * k, y: height / 2 - cy * k, k });
  }, [positions, nodes.length]);
  useEffect(fit, [fit]);
  const neighbours = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of edges) {
      (map.get(e.from) || map.set(e.from, new Set()).get(e.from)!).add(e.to);
      (map.get(e.to) || map.set(e.to, new Set()).get(e.to)!).add(e.from);
    }
    return map;
  }, [edges]);
  const needle = filter.trim().toLocaleLowerCase("de");
  const focus = hover || currentId || null;
  const near = focus ? neighbours.get(focus) : undefined;
  // Dots and labels keep their size on screen when zoomed out.
  const screen = 1 / Math.min(1, view.k);
  const openPage = useRef(onOpen);
  useEffect(() => {
    openPage.current = onOpen;
  }, [onOpen]);
  const dayCount = nodes.reduce((sum, n) => sum + (n.kind === "journal-month" ? n.days || 0 : 0), 0);
  const recordCount = nodes.filter((n) => n.kind === "record").length;
  const pageCount = nodes.filter((n) => n.kind !== "journal-month").length - recordCount;
  const relationCount = edges.filter((e) => e.kind === "relation").length;
  const missing = graph ? graph.omitted.linked + (parents || orphans ? graph.omitted.below : 0) + (orphans ? graph.omitted.alone : 0) : 0;
  // Wheel zooms the graph and must not scroll the page as well (#761): React's
  // onWheel is passive, so a native listener that may preventDefault.
  const shown = nodes.length > 0;
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      setView((v) => zoomGraph(v, factor, at));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [shown]);
  // Drawn again only when something in them changes, not while panning.
  const labelled = view.k > 0.9;
  const lines = useMemo(
    () =>
      edges.map((edge) => {
        const a = positions.get(edge.from);
        const b = positions.get(edge.to);
        if (!a || !b) return null;
        const active = focus && (edge.from === focus || edge.to === focus);
        const key = `${edge.from}-${edge.to}-${edge.kind}`,
          className = `graph-edge ${edge.kind}${active ? " active" : ""}${focus && !active ? " dim" : ""}`;
        // A relation bends: a link between the same two stays visible next to it.
        if (edge.kind === "relation")
          return <path key={key} className={className} d={`M${a.x} ${a.y}Q${(a.x + b.x) / 2 + (b.y - a.y) * 0.15} ${(a.y + b.y) / 2 - (b.x - a.x) * 0.15} ${b.x} ${b.y}`} />;
        return <line key={key} className={className} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
      }),
    [edges, positions, focus],
  );
  const titled = useMemo(
    () => (nodes.length > CROWDED ? new Set([...nodes].sort((a, b) => b.links - a.links).slice(0, CROWDED_TITLES).map((n) => n.id)) : null),
    [nodes],
  );
  const rows = useMemo(() => graphRows(positions), [positions]);
  const tabStop = stop && positions.has(stop) ? stop : currentId && positions.has(currentId) ? currentId : rows[0]?.[0];
  // A focused dot outside the visible part comes into its middle.
  const reveal = (id: string) => {
    const p = positions.get(id),
      el = svg.current;
    if (!p || !el) return;
    const { clientWidth: w, clientHeight: h } = el,
      edge = 24;
    setView((v) => {
      const x = v.x + p.x * v.k,
        y = v.y + p.y * v.k;
      return x >= edge && y >= edge && x <= w - edge && y <= h - edge ? v : { ...v, x: w / 2 - p.x * v.k, y: h / 2 - p.y * v.k };
    });
  };
  const revealDot = useRef(reveal);
  useEffect(() => {
    revealDot.current = reveal;
  });
  function onKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
    const id = (e.target as Element).closest("[data-node]")?.getAttribute("data-node");
    if (!id || e.ctrlKey || e.metaKey || e.altKey) return;
    const p = positions.get(id);
    if (e.key === "0") fit();
    // Around the focused dot, so it stays where it is.
    else if (p && ["+", "=", "-"].includes(e.key)) setView((v) => zoomGraph(v, e.key === "-" ? 1 / 1.2 : 1.2, { x: v.x + p.x * v.k, y: v.y + p.y * v.k }));
    else {
      const next = nextDot(e.key, id, rows, positions);
      if (!next) return;
      svg.current?.querySelector<SVGGElement>(`[data-node="${CSS.escape(next)}"]`)?.focus({ preventScroll: true });
    }
    e.preventDefault();
  }
  const dots = useMemo(() => {
    const size = screen * Math.min(1, Math.sqrt(CROWDED / nodes.length));
    const radius = (n: Node) => (5 + Math.min(12, Math.sqrt(n.links) * 2.4)) * size;
    const open = (node: Node) =>
      node.journalId ? openPage.current(node.journalId) : node.pageId ? openPage.current(node.pageId, node.id) : openPage.current(node.id);
    return nodes.map((node) => {
      const p = positions.get(node.id)!;
      const match = needle && node.title.toLocaleLowerCase("de").includes(needle);
      const dim = (focus && node.id !== focus && !near?.has(node.id)) || (needle && !match);
      const showLabel = (titled ? titled.has(node.id) : node.links > 0) || node.id === focus || near?.has(node.id) || match || labelled;
      return (
        <g
          key={node.id}
          data-node={node.id}
          className={`graph-node kind-${node.kind}${node.id === currentId ? " current" : ""}${dim ? " dim" : ""}${match ? " match" : ""}`}
          transform={`translate(${p.x} ${p.y})`}
          role="link"
          tabIndex={node.id === tabStop ? 0 : -1}
          aria-label={
            node.pageTitle
              ? `${node.title} · ${node.pageTitle}`
              : node.kind === "journal-month"
                ? node.days === 1 ? t(`${node.title} · 1 Journaltag`, `${node.title} · 1 journal day`) : t(`${node.title} · ${node.days} Journaltage`, `${node.title} · ${node.days} journal days`)
                : node.title
          }
          onPointerEnter={() => setHover(node.id)}
          onPointerLeave={() => setHover(null)}
          onFocus={(e) => {
            setHover(node.id);
            setStop(node.id);
            // Not under a press: the dot would move away from its click.
            if (e.currentTarget.matches(":focus-visible")) revealDot.current(node.id);
          }}
          onBlur={() => setHover(null)}
          onClick={() => open(node)}
          onKeyDown={(e) => e.key === "Enter" && open(node)}
        >
          <circle r={radius(node)} />
          {showLabel && (
            <text y={radius(node) + 12 * screen} textAnchor="middle" style={{ fontSize: 11 * screen }}>
              {node.title.length > 32 ? `${node.title.slice(0, 30)}…` : node.title}
            </text>
          )}
        </g>
      );
    });
  }, [nodes, positions, focus, near, needle, currentId, screen, labelled, titled, tabStop, t]);
  // The buttons zoom around the middle.
  const zoom = (factor: number) => {
    const { clientWidth: w, clientHeight: h } = svg.current!;
    setView((v) => zoomGraph(v, factor, { x: w / 2, y: h / 2 }));
  };
  const local = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const startDrag = (at: { x: number; y: number }) => {
    drag.current = { ...at, vx: view.x, vy: view.y };
  };
  const lift = (e: React.PointerEvent<SVGSVGElement>) => {
    fingers.current.delete(e.pointerId);
    drag.current = null;
    if (!pinch.current || fingers.current.size > 1) return;
    pinch.current = null;
    // The finger that stays goes on moving the graph from where it is.
    const [rest] = fingers.current.values();
    if (rest) startDrag(rest);
  };
  return (
    <div className="utility-content page-graph">
      <div className="utility-title">
        <Graph size={30} />
        <h1>{t("Graph", "Graph")}</h1>
        <p>{t("Wie deine Seiten und Datensätze miteinander verlinkt sind. Größere Punkte haben mehr Verbindungen.", "How your pages and records link to each other. Bigger dots have more connections.")}</p>
      </div>
      <div className="graph-toolbar">
        <label className="graph-search">
          <MagnifyingGlass size={15} />
          <input
            aria-label={t("Seiten im Graph hervorheben", "Highlight pages in the graph")}
            placeholder={t("Hervorheben …", "Highlight …")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <GraphOptions places={graph?.places ?? null} chosen={chosen} onChoose={choose} settings={settings} onChange={change} />
        <span className="graph-count">
          {counted(t, "pages", pageCount)} ·{" "}
          {recordCount > 0 && <>{counted(t, "records", recordCount)} ·{" "}</>}
          {dayCount > 0 && <>{counted(t, "journalDays", dayCount)} ·{" "}</>}
          {counted(t, "links", edges.filter((e) => e.kind === "link").length)}
          {relationCount > 0 && <> · {counted(t, "relations", relationCount)}</>}
        </span>
      </div>
      {/* Only with more than one kind of line. */}
      {relationCount > 0 && (
        <ul className="graph-legend" aria-label={t("Linien im Graph", "Lines in the graph")}>
          <LegendLine kind="link" label={t("Link", "Link")} />
          <LegendLine kind="relation" label={t("Relation", "Relation")} />
          {parents && <LegendLine kind="parent" label={t("Unterseite", "Sub-page")} />}
        </ul>
      )}
      {missing > 0 && (
        <p className="graph-limit" role="status">
          {t(
            `Der Graph zeigt ${number(nodes.length)} von ${number(nodes.length + missing)} Punkten, ausgehend von denen mit den meisten Verbindungen. Unter „Zeigen“ kannst du ihn eingrenzen.`,
            `The graph shows ${number(nodes.length)} of ${number(nodes.length + missing)} dots, starting from those with the most connections. Narrow it down under "Show".`,
          )}
        </p>
      )}
      {graph?.omitted.lines && (
        <p className="graph-limit" role="status">
          {t("Es sind zu viele Linien, um alle zu zeichnen. Einige fehlen.", "There are too many lines to draw them all. Some are missing.")}
        </p>
      )}
      {!graph ? (
        <LoadState error={failed} onRetry={() => setAttempt((n) => n + 1)}>
          <p className="muted">{t("Graph wird berechnet …", "Computing graph …")}</p>
        </LoadState>
      ) : !nodes.length ? (
        <EmptyState
          size="sm"
          title={t("Nichts zu zeigen", "Nothing to show")}
          text={t("Wähl unter „Zeigen“ andere Bereiche oder Datenbanken, oder blende Seiten ohne Verbindung ein.", 'Choose other spaces or databases under "Show", or show pages without connections.')}
        />
      ) : (
        <div className="graph-frame">
          <svg
            ref={svg}
            className={`graph-canvas${titled ? " crowded" : ""}`}
            // A group, not an image: its pages are links.
            role="group"
            aria-label={nodes.length === 1 ? t("Graph mit 1 Seite", "Graph with 1 page") : t(`Graph mit ${nodes.length} Seiten`, `Graph with ${nodes.length} pages`)}
            onKeyDown={onKeyDown}
            onPointerDown={(e) => {
              if (e.pointerType === "touch") {
                // The first finger: none is left over from before.
                if (e.isPrimary) {
                  fingers.current.clear();
                  pinch.current = null;
                }
                fingers.current.set(e.pointerId, local(e));
                if (fingers.current.size === 2) {
                  drag.current = null;
                  pinch.current = { ...span([...fingers.current.values()]), view };
                  for (const id of fingers.current.keys()) e.currentTarget.setPointerCapture(id);
                  return;
                }
                if (pinch.current) return;
              }
              if ((e.target as Element).closest("[data-node]")) return;
              startDrag(local(e));
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const at = local(e);
              if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, at);
              const p = pinch.current;
              if (p) {
                const now = span([...fingers.current.values()]);
                setView(zoomGraph(p.view, now.distance / p.distance, p.middle, now.middle));
                return;
              }
              const d = drag.current;
              if (d) setView((v) => ({ ...v, x: d.vx + at.x - d.x, y: d.vy + at.y - d.y }));
            }}
            onPointerUp={lift}
            // The system took the finger (a back swipe, a call): no drag goes on.
            onPointerCancel={lift}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {lines}
              {dots}
            </g>
          </svg>
          <div className="graph-zoom" role="group" aria-label={t("Zoom", "Zoom")}>
            <button type="button" className="icon-button" aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out")} onClick={() => zoom(1 / 1.2)}>
              <Minus size={16} />
            </button>
            <button type="button" className="icon-button" aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in")} onClick={() => zoom(1.2)}>
              <Plus size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// How far two fingers are apart, and the point between them.
const span = ([a, b]: { x: number; y: number }[]) => ({
  distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
});
const number = (n: number) => n.toLocaleString(LOCALE_TAG);
function LegendLine({ kind, label }: { kind: Edge["kind"]; label: string }) {
  return (
    <li>
      <svg width="34" height="8" aria-hidden>
        <line className={`graph-edge ${kind}`} x1="1" y1="4" x2="33" y2="4" />
      </svg>
      {label}
    </li>
  );
}
