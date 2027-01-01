// Where the dots of the page graph go (components/page-graph.tsx), without
// React: also runs in a Web Worker (components/graph-layout-worker.ts).
export type GraphLine = { from: string; to: string; kind: string };
type Point = { x: number; y: number; vx: number; vy: number };
export type Positions = Map<string, Point>;

// Fewer rounds for large graphs, which take long.
export const layoutSteps = (count: number) => Math.max(60, Math.min(300, Math.round(60_000_000 / (0.26 * count * count + 1))));

// Deterministic start positions (a spiral), then repulsion between all
// pages, springs along edges and a pull to the middle.
export function layoutGraph(nodes: readonly { id: string }[], edges: readonly GraphLine[], steps = layoutSteps(nodes.length)) {
  const pos: Positions = new Map();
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
