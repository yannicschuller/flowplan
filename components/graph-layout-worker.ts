// Lays the page graph out in a Web Worker, so that the page stays responsive
// (./graph-layout.ts).
import { layoutGraph, type GraphLine } from "@/lib/graph-layout";

const scope = self as unknown as { onmessage: ((event: MessageEvent<{ nodes: { id: string }[]; edges: GraphLine[] }>) => void) | null; postMessage: (message: unknown) => void };
scope.onmessage = ({ data }) => scope.postMessage(layoutGraph(data.nodes, data.edges));
