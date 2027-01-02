// "Relationen als Diagramm" on whiteboards (#1073, #1075, #1076): from a
// start record, follow chosen relation properties up and down a few
// levels and lay the records out as a graph of live record cards with
// connectors, inside a frame named after the start record. A family tree
// (Parents/Children, Partner), an org chart (Reports to) or a dependency
// tree (Depends on) are all the same thing here.
//
// Client-safe and free of the database: the traversal asks a
// RelationSource for the neighbours of a record (the server's source only
// answers with records the person may read and properties they may see,
// lib/whiteboard-relation-graph-server.ts), the layout is the layered
// layout of lib/whiteboard-autolayout.ts with the traversal's levels as
// fixed layers.
//
// Every followed property has a role: "up" (the records it links to sit a
// level above, e.g. Parents, Reports to), "down" (a level below, e.g.
// Children) or "beside" (the same level, e.g. Partner). Going up follows
// the "up" properties and, backwards, the "down" ones (who lists this
// record as a child is its parent) – so one-way relations work in both
// directions, and a two-way pair (Parents ⇄ Children) gives each link once.
// From the start record the walk goes up and down; what was reached going
// up only goes further up, what was reached going down only further down
// (ancestors and descendants, no cousins). Records beside (partners) are
// shown but not followed further. Each record appears once; a cycle or a
// record reached twice only adds edges.
import { z } from "zod";
import { layeredLayout } from "./whiteboard-autolayout";
import { markerProps } from "./whiteboard-connector-markers";
import type { BoardDraft } from "./whiteboard-import";
import type { WhiteboardItem } from "./whiteboard-model";

export const RELATION_GRAPH_MAX_NODES = 200;
export const RELATION_GRAPH_MAX_DEPTH = 5;
export const relationRoles = ["up", "down", "beside"] as const;
export type RelationRole = (typeof relationRoles)[number];
export const graphLayouts = ["TB", "LR"] as const;
export type GraphLayout = (typeof graphLayouts)[number];

export type RowRef = { pageId: string; rowId: string };
export const refKey = (ref: RowRef) => `${ref.pageId}:${ref.rowId}`;
// A followed property: of database `pageId`, with its role.
export type FollowSpec = { pageId: string; fieldId: string; role: RelationRole };
const specKey = (s: Pick<FollowSpec, "pageId" | "fieldId">) => `${s.pageId}\u0000${s.fieldId}`;
// A relation property the dialog offers (GET …/relation-graph).
export type RelationProperty = {
  pageId: string;
  database: string;
  fieldId: string;
  name: string;
  targetPageId: string;
  // The other side of a two-way relation (#1075), when the person sees it.
  inverse?: { pageId: string; fieldId: string };
};

export type RelationSource = {
  // The records the property `spec` of `ref` links to (ref lies in spec.pageId).
  outgoing(ref: RowRef, spec: FollowSpec): Promise<RowRef[]>;
  // The records of spec.pageId whose property `spec` links to `ref`.
  incoming(ref: RowRef, spec: FollowSpec): Promise<RowRef[]>;
};
export type GraphNode = RowRef & { key: string; layer: number; title?: string };
// from: the record holding the property, to: the record it links to.
export type GraphEdge = { from: string; to: string; pageId: string; fieldId: string; role: RelationRole; name?: string };
export type RelationGraph = { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean };
export type TraverseOptions = {
  up: number;
  down: number;
  limit?: number;
  // Two-way pairs among the properties: either side → the other side.
  inverses?: { a: Pick<FollowSpec, "pageId" | "fieldId">; b: Pick<FollowSpec, "pageId" | "fieldId"> }[];
};

const clampDepth = (n: number) => Math.max(0, Math.min(RELATION_GRAPH_MAX_DEPTH, Math.floor(Number(n) || 0)));
const opposite = (role: RelationRole): RelationRole => (role === "up" ? "down" : role === "down" ? "up" : "beside");

export async function traverseRelations(source: RelationSource, start: RowRef, follow: FollowSpec[], options: TraverseOptions): Promise<RelationGraph> {
  const up = clampDepth(options.up),
    down = clampDepth(options.down);
  const limit = Math.max(1, Math.min(RELATION_GRAPH_MAX_NODES, Math.floor(options.limit ?? RELATION_GRAPH_MAX_NODES)));
  // One spec per property (the first role given wins).
  const seenSpecs = new Set<string>();
  const specs = follow.filter((s) => !seenSpecs.has(specKey(s)) && (seenSpecs.add(specKey(s)), true));
  const nodes = new Map<string, GraphNode>();
  let truncated = false;
  const startKey = refKey(start);
  nodes.set(startKey, { ...start, key: startKey, layer: 0 });
  type Step = { ref: RowRef; layer: number; mode: "start" | RelationRole };
  const queue: Step[] = [{ ref: start, layer: 0, mode: "start" }];
  for (let i = 0; i < queue.length; i++) {
    const { ref, layer, mode } = queue[i];
    if (mode === "beside") continue;
    const ways: RelationRole[] = mode === "start" ? ["up", "down", "beside"] : [mode, "beside"];
    for (const way of ways) {
      const next = way === "up" ? layer - 1 : way === "down" ? layer + 1 : layer;
      if (next < -up || next > down) continue;
      for (const spec of specs) {
        const found: RowRef[] = [];
        if (spec.role === way && spec.pageId === ref.pageId) found.push(...(await source.outgoing(ref, spec)));
        if (opposite(spec.role) === way) found.push(...(await source.incoming(ref, spec)));
        for (const target of found) {
          const key = refKey(target);
          if (nodes.has(key)) continue;
          if (nodes.size >= limit) {
            truncated = true;
            continue;
          }
          nodes.set(key, { pageId: target.pageId, rowId: target.rowId, key, layer: next });
          queue.push({ ref: target, layer: next, mode: way });
        }
      }
    }
  }
  // Every link between the records shown – also the ones not walked
  // (between two partners, across a cycle) – once per pair of a two-way
  // relation: the side followed first names it.
  const order = new Map(specs.map((s, i) => [specKey(s), i]));
  const partner = new Map<string, string>();
  for (const { a, b } of options.inverses || []) {
    partner.set(specKey(a), specKey(b));
    partner.set(specKey(b), specKey(a));
  }
  const edges: GraphEdge[] = [];
  const linked = new Set<string>();
  for (const node of nodes.values())
    for (const spec of specs) {
      if (spec.pageId !== node.pageId) continue;
      const own = specKey(spec),
        other = partner.get(own);
      const twin = other !== undefined && order.has(other) && order.get(other)! < order.get(own)! ? specs[order.get(other)!] : null;
      for (const target of await source.outgoing(node, spec)) {
        const to = refKey(target);
        if (!nodes.has(to) || to === node.key) continue;
        // A link through the later side of a pair is the earlier side's link the other way.
        const edge: GraphEdge = twin
          ? { from: to, to: node.key, pageId: twin.pageId, fieldId: twin.fieldId, role: twin.role }
          : { from: node.key, to, pageId: spec.pageId, fieldId: spec.fieldId, role: spec.role };
        const id = `${specKey(edge)}\u0001${edge.from}\u0001${edge.to}`;
        if (linked.has(id)) continue;
        linked.add(id);
        edges.push(edge);
      }
    }
  return { nodes: [...nodes.values()], edges, truncated };
}

// A guess for the role of a property by its name (the dialog's default).
export function guessRole(name: string): RelationRole {
  const n = name.toLocaleLowerCase();
  if (/partner|ehe|spouse|married|verheirat|husband|wife|geschwister|sibling|freund|friend|kolleg|colleague|peer/.test(n)) return "beside";
  if (/eltern|elternteil|parent|mutter|vater|mother|father|vorgesetzt|manager|chef|boss|reports|berichtet|übergeordnet|parent|oberbegriff|depends|abhängig|hängt ab|blocked by|blockiert durch|vorfahr|ancestor/.test(n)) return "up";
  return "down";
}

// ---- what a frame remembers, so "Aktualisieren" can run it again ----

export const relationGraphSpecSchema = z
  .object({
    pageId: z.string().uuid(),
    rowId: z.string().min(1).max(100),
    follow: z
      .array(z.object({ pageId: z.string().uuid(), fieldId: z.string().min(1).max(500), role: z.enum(relationRoles) }))
      .min(1)
      .max(20),
    up: z.number().int().min(0).max(RELATION_GRAPH_MAX_DEPTH),
    down: z.number().int().min(0).max(RELATION_GRAPH_MAX_DEPTH),
    layout: z.enum(graphLayouts),
    labels: z.boolean(),
  })
  .strip();
export type RelationGraphSpec = z.infer<typeof relationGraphSpecSchema>;
// The spec stored on a frame, checked (any client can write it); null when
// it is missing or cannot be read.
export function frameGraphSpec(item: Pick<WhiteboardItem, "type"> & { relationGraph?: unknown } | null | undefined): RelationGraphSpec | null {
  if (!item || item.type !== "frame") return null;
  const parsed = relationGraphSpecSchema.safeParse(item.relationGraph);
  return parsed.success ? parsed.data : null;
}
// The title of a frame whose graph was changed: the start record's. Without
// one for all readers of the board, another start record does not keep the
// name of the one before (undefined: the title stays).
export const changedFrameTitle = (before: RowRef, now: RowRef, title: string, untitled: string) =>
  title || (refKey(before) === refKey(now) ? undefined : untitled);
// The query of GET /api/whiteboards/{id}/relation-graph for a spec.
export function graphQuery(spec: Pick<RelationGraphSpec, "pageId" | "rowId"> & Partial<Pick<RelationGraphSpec, "follow" | "up" | "down">>) {
  const q = new URLSearchParams({ page: spec.pageId, row: spec.rowId });
  if (spec.follow?.length) {
    q.set("follow", JSON.stringify(spec.follow));
    q.set("up", String(spec.up ?? 0));
    q.set("down", String(spec.down ?? 0));
  }
  return q.toString();
}

// ---- layout and the elements on the board ----

export const GRAPH_CARD = { w: 260, h: 110 };
export const GRAPH_FRAME_PADDING = 40;
const RECORD_FILL = "#e0782c";
// Connector colours by followed property (in the order chosen).
const EDGE_COLORS = ["#1f2937", "#1971c2", "#c2255c", "#2f9e44", "#7048e8", "#f08c00", "#868e96", "#e03131"];

// Positions (top left, from 0/0) of the records: a level per layer, top
// to bottom or left to right; records beside each other (partners) stay
// next to each other. No two cards overlap.
export function layoutRelationGraph(graph: Pick<RelationGraph, "nodes" | "edges">, layout: GraphLayout, size = GRAPH_CARD) {
  // Partners: one group per level and connected set of "beside" links.
  const layerOf = new Map(graph.nodes.map((n) => [n.key, n.layer]));
  const root = new Map(graph.nodes.map((n) => [n.key, n.key]));
  const find = (k: string): string => {
    let r = k;
    while (root.get(r) !== r) r = root.get(r)!;
    root.set(k, r);
    return r;
  };
  for (const e of graph.edges)
    if (layerOf.has(e.from) && layerOf.has(e.to) && layerOf.get(e.from) === layerOf.get(e.to)) root.set(find(e.from), find(e.to));
  const sizes = new Map<string, number>();
  for (const n of graph.nodes) sizes.set(find(n.key), (sizes.get(find(n.key)) || 0) + 1);
  const positions = layeredLayout(
    graph.nodes.map((n) => ({ id: n.key, w: size.w, h: size.h, layer: n.layer, ...(sizes.get(find(n.key))! > 1 ? { group: find(n.key) } : {}) })),
    graph.edges.map((e) => ({ from: e.from, to: e.to })),
    { direction: layout, rankGap: layout === "TB" ? 90 : 120, nodeGap: 40 },
  );
  return positions;
}

// A connector between two cards: from the upper record to the lower one,
// the arrow at the lower one; partners dashed without arrows.
function connectorDraft(id: string, edge: GraphEdge, a: { id: string; x: number; y: number; w: number; h: number }, b: { id: string; x: number; y: number; w: number; h: number }, color: string, label: string): BoardDraft {
  const [from, to] = edge.role === "up" ? [b, a] : [a, b];
  return {
    id,
    type: "connector",
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    from: { id: from.id, x: from.x + from.w / 2, y: from.y + from.h / 2 },
    to: { id: to.id, x: to.x + to.w / 2, y: to.y + to.h / 2 },
    stroke: color,
    strokeWidth: 2,
    route: edge.role === "beside" ? "straight" : "elbow",
    ...(edge.role === "beside" ? { dashed: true, ...markerProps("end", "none") } : markerProps("end", "arrow")),
    ...(label ? { text: label } : {}),
  };
}
const edgeColor = (spec: RelationGraphSpec, edge: GraphEdge) => {
  const i = spec.follow.findIndex((f) => f.pageId === edge.pageId && f.fieldId === edge.fieldId);
  return EDGE_COLORS[Math.max(0, i) % EDGE_COLORS.length];
};

// The elements of a new graph: a frame named after the start record (it
// remembers the spec), a card per record, a connector per link.
export function relationGraphDrafts(graph: RelationGraph, spec: RelationGraphSpec, title: string): BoardDraft[] {
  const positions = layoutRelationGraph(graph, spec.layout);
  const pad = GRAPH_FRAME_PADDING;
  const cards = graph.nodes.map((n, i) => {
    const p = positions.get(n.key) || { x: 0, y: 0 };
    return { id: `n${i}`, key: n.key, type: "card" as const, pageId: n.pageId, rowId: n.rowId, x: p.x + pad, y: p.y + pad, w: GRAPH_CARD.w, h: GRAPH_CARD.h, fill: RECORD_FILL };
  });
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const w = Math.max(...cards.map((c) => c.x + c.w)) + pad,
    h = Math.max(...cards.map((c) => c.y + c.h)) + pad;
  const frame: BoardDraft = { id: "frame", type: "frame", x: 0, y: 0, w, h, text: title, fill: "#f8f9fa", relationGraph: spec };
  const connectors = graph.edges.flatMap((e, i) => {
    const a = byKey.get(e.from),
      b = byKey.get(e.to);
    return a && b ? [connectorDraft(`e${i}`, e, a, b, edgeColor(spec, e), spec.labels ? e.name || "" : "")] : [];
  });
  return [frame, ...cards.map(({ key: _key, ...card }) => card), ...connectors];
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

export type RefreshPlan = {
  // New cards and connectors (local ids "n…"/"e…"; connector ends may name
  // existing cards by their board ids).
  add: BoardDraft[];
  // Cards moved (only with `arrange`) and the frame's new box.
  move: { id: string; x: number; y: number }[];
  frame: Box;
  added: number;
};
// Running a graph again on its frame. The cards in the frame stay where
// they are (unless `arrange`: then every card of the graph takes its place
// in a new layout from the frame's top left corner); records new to the
// graph are placed where the layout puts them relative to the cards already
// there, moved aside when that place is taken; missing links are added.
// Nothing is removed: what is no longer related keeps its card.
export function refreshRelationGraph(
  frame: Pick<WhiteboardItem, "id" | "x" | "y" | "w" | "h">,
  members: WhiteboardItem[],
  graph: RelationGraph,
  spec: RelationGraphSpec,
  arrange = false,
): RefreshPlan {
  const pad = GRAPH_FRAME_PADDING;
  const positions = layoutRelationGraph(graph, spec.layout);
  const cards = new Map<string, WhiteboardItem>();
  for (const m of members) if (m.type === "card" && m.pageId && m.rowId && !cards.has(refKey({ pageId: m.pageId, rowId: m.rowId }))) cards.set(refKey({ pageId: m.pageId, rowId: m.rowId }), m);
  // Where layout point 0/0 lies on the board.
  let ox = frame.x + pad,
    oy = frame.y + pad;
  if (!arrange) {
    const anchor = [refKey(spec), ...graph.nodes.map((n) => n.key)].find((k) => cards.has(k) && positions.has(k));
    if (anchor) {
      ox = cards.get(anchor)!.x - positions.get(anchor)!.x;
      oy = cards.get(anchor)!.y - positions.get(anchor)!.y;
    }
  }
  const move: RefreshPlan["move"] = [];
  const add: BoardDraft[] = [];
  const boxes: (Box & { id: string })[] = [];
  const idOf = new Map<string, string>();
  for (const [key, card] of cards) {
    idOf.set(key, card.id);
    const p = positions.get(key);
    if (arrange && p) {
      move.push({ id: card.id, x: ox + p.x, y: oy + p.y });
      boxes.push({ id: card.id, x: ox + p.x, y: oy + p.y, w: card.w, h: card.h });
    } else boxes.push({ id: card.id, x: card.x, y: card.y, w: card.w, h: card.h });
  }
  const vertical = spec.layout === "TB";
  let n = 0;
  for (const node of graph.nodes) {
    if (cards.has(node.key)) continue;
    const p = positions.get(node.key) || { x: 0, y: 0 };
    const box = { x: ox + p.x, y: oy + p.y, w: GRAPH_CARD.w, h: GRAPH_CARD.h };
    // Taken: further along the level until free.
    for (let tries = 0; tries < 500 && boxes.some((b) => overlaps(b, box, 20)); tries++) {
      if (vertical) box.x += GRAPH_CARD.w + 40;
      else box.y += GRAPH_CARD.h + 40;
    }
    const id = `n${n++}`;
    idOf.set(node.key, id);
    boxes.push({ id, ...box });
    add.push({ id, type: "card", pageId: node.pageId, rowId: node.rowId, ...box, fill: RECORD_FILL });
  }
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  // Links already drawn between two cards of the graph (either way).
  const drawn = new Set<string>();
  for (const m of members)
    if (m.type === "connector" && m.from?.id && m.to?.id) {
      drawn.add(`${m.from.id}\u0000${m.to.id}`);
      drawn.add(`${m.to.id}\u0000${m.from.id}`);
    }
  let e = 0;
  for (const edge of graph.edges) {
    const a = idOf.get(edge.from),
      b = idOf.get(edge.to);
    if (!a || !b || drawn.has(`${a}\u0000${b}`)) continue;
    drawn.add(`${a}\u0000${b}`);
    drawn.add(`${b}\u0000${a}`);
    add.push(connectorDraft(`e${e++}`, edge, boxById.get(a)!, boxById.get(b)!, edgeColor(spec, edge), spec.labels ? edge.name || "" : ""));
  }
  // The frame grows around everything (it never shrinks).
  const all = boxes.length ? boxes : [{ x: frame.x + pad, y: frame.y + pad, w: 0, h: 0 }];
  const left = Math.min(frame.x, ...all.map((b) => b.x - pad)),
    top = Math.min(frame.y, ...all.map((b) => b.y - pad)),
    right = Math.max(frame.x + frame.w, ...all.map((b) => b.x + b.w + pad)),
    bottom = Math.max(frame.y + frame.h, ...all.map((b) => b.y + b.h + pad));
  return { add, move, frame: { x: left, y: top, w: right - left, h: bottom - top }, added: n };
}
