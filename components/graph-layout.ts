import { layoutGraph, type GraphLine, type Positions } from "@/lib/graph-layout";

// Up to this many dots take a few milliseconds: laid out at once.
const FEW = 100;

// Lays a graph out beside the page (./graph-layout-worker.ts; the browser
// would stand still for up to a second with thousands of dots) and gives its
// positions to `done`. Returns how to call it off. Where the worker does not
// start (offline before it was ever loaded, an old browser), the page does
// it.
export function layOutInWorker(graph: { nodes: readonly { id: string }[]; edges: readonly GraphLine[] }, done: (positions: Positions) => void): () => void {
  let worker: Worker | null = null;
  let live = true;
  const finish = (positions: () => Positions) => {
    if (!live) return;
    live = false;
    worker?.terminate();
    done(positions());
  };
  const here = () => finish(() => layoutGraph(graph.nodes, graph.edges));
  if (graph.nodes.length <= FEW) here();
  else
    try {
      worker = new Worker(new URL("./graph-layout-worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<Positions>) => finish(() => event.data);
      worker.onerror = here;
      worker.postMessage({ nodes: graph.nodes.map(({ id }) => ({ id })), edges: graph.edges.map(({ from, to, kind }) => ({ from, to, kind })) });
    } catch {
      here();
    }
  return () => {
    live = false;
    worker?.terminate();
  };
}
