// The executions of the workflow node types (./nodes/index.ts) read the
// features, so the engine (./engine.ts) and the inline walker
// (./inline.ts) do not import them: that file registers its NODE_IMPLS
// and EXTERNAL_NODES here when it loads, and they take them from here.
// The entries that run workflows load it before a step runs: the queue
// (./queue.ts, the worker entry instrumentation starts), the data steps
// (modules/api/data-steps.ts, which every entry point loads before the
// database is opened – and no step runs before the database is) and the
// job worker thread (modules/api/workers/job-worker.ts): each loads
// ./nodes/index.ts and modules/import-export/nodes/journal.ts. One map and
// one set for every entry. A node type whose file was not loaded has no
// implementation: the engine fails its step with "Knotentyp … ist hier nicht
// verfügbar" (modules/workflows/engine.ts), it never skips the step. On globalThis because bundles may hold this
// module more than once (as in modules/platform/data-steps-registry.ts).
import type { NodeImpl } from "./nodes/types";

const holder: typeof globalThis & { flowplanNodeImpls?: { impls: Record<string, NodeImpl>; external: Set<string> } } = globalThis;

// Registering adds to what is registered: the node types of features above
// workflows (modules/import-export/nodes/journal.ts, the journal steps) register
// their own implementations when their file loads, next to those of
// ./nodes/index.ts, in either order and any number of times.
export function registerNodeImpls(impls: Record<string, NodeImpl>, external: Set<string>): void {
  const registered = (holder.flowplanNodeImpls ??= { impls: {}, external: new Set() });
  Object.assign(registered.impls, impls);
  for (const type of external) registered.external.add(type);
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const NODE_IMPLS_NOT_REGISTERED = "NODE_IMPLS_NOT_REGISTERED";
export class NodeImplsNotRegisteredError extends Error {
  readonly code = NODE_IMPLS_NOT_REGISTERED;
  constructor() {
    super('Workflow node implementations are not registered: import "@/modules/workflows/nodes/index" before a workflow runs (the queue, the data steps and the job worker load it; modules/workflows/node-registry.ts).');
    this.name = "NodeImplsNotRegisteredError";
  }
}

export function registeredNodeImpls(): Record<string, NodeImpl> {
  const registered = holder.flowplanNodeImpls;
  if (!registered) throw new NodeImplsNotRegisteredError();
  return registered.impls;
}

export function registeredExternalNodes(): Set<string> {
  const registered = holder.flowplanNodeImpls;
  if (!registered) throw new NodeImplsNotRegisteredError();
  return registered.external;
}
