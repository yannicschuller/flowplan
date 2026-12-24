// What a placeholder may point to (#1614): the outputs of a node as far as
// they are known before a run – the catalogue's (modules/workflows/catalog.ts),
// the names a node's settings declare, and what a run adds to them. The check
// (modules/workflows/graph.ts) warns about the rest: such a placeholder is
// always empty. Where the content comes from outside or from a run (a
// webhook's body, an AI answer without fields, answers of a form, HTTP), every
// key is let through. Client-safe.
import { z } from "zod";
import { nodeSpec, type OutputField } from "./catalog";
import { BUILTIN_ROOTS, isNumber, isText, type Path, type PathKey, type Segment } from "./placeholders";
import type { WorkflowNode } from "./node-schema";

// Known keys and what is below them; null: anything may be there.
type Known = { keys: Map<string, Known | null> };

function knownOf(fields: OutputField[]): Known {
  return { keys: new Map(fields.map((f) => [f.key, below(f)])) };
}
function below(field: OutputField): Known | null {
  // Only pages, records and people have the same keys in every run.
  if ((field.type === "page" || field.type === "record" || field.type === "person") && field.children) return knownOf(field.children);
  return null;
}
const closed = (names: string[]): Known => ({ keys: new Map(names.map((n) => [n, null])) });
const named = z.object({ name: z.string().min(1) });
const names = (value: WorkflowNode["config"][string]) => (Array.isArray(value) ? value : []).flatMap((entry) => named.safeParse(entry).data?.name ?? []);

// What a run adds to the catalogue's outputs.
const EXTRA = new Map([["logic.approval", ["decision", "assumed"]]]);

// The outputs of a node, null when they are not known.
export function knownOutputs(node: Pick<WorkflowNode, "type" | "config" | "onError">): Known | null {
  const spec = nodeSpec(node.type);
  if (!spec) return null;
  const known = knownOf(spec.outputs);
  // "Werte setzen" gives exactly the names it sets.
  if (node.type === "logic.set") for (const name of names(node.config.values)) known.keys.set(name, null);
  const declared = names(node.config.fields);
  if (declared.length && node.type === "ai.extract") known.keys.set("fields", closed(declared));
  if (declared.length && node.type === "ai.prompt") known.keys.set("json", closed(declared));
  for (const key of EXTRA.get(node.type) ?? []) known.keys.set(key, null);
  // The output of a failed step on its error port (modules/workflows/engine.ts).
  if (node.onError?.then === "port") for (const key of ["error", "kind"]) known.keys.set(key, null);
  return known;
}

const BUILTIN = new Map([
  ["$run", closed(["id", "url", "mode"])],
  ["$workflow", closed(["id", "title", "url"])],
  ["$runner", closed(["id", "name", "email"])],
]);

// Whether a path leads to something that is known.
function leads(from: Known | null, keys: PathKey[]): boolean {
  let known = from;
  for (const key of keys) {
    if (!known) return true;
    const next = isText(key) ? known.keys.get(key) : undefined;
    if (next === undefined) return false;
    known = next;
  }
  return true;
}

export const pathText = (p: Path) => p.root + p.keys.map((k) => (isNumber(k) ? `[${k}]` : `.${k}`)).join("");

// Every path a text names, arguments of filters included.
export function placeholderPaths(segments: Segment[]): Path[] {
  const paths: Path[] = [];
  for (const s of segments)
    if (!isText(s)) {
      paths.push(s.path);
      for (const f of s.filters) for (const a of f.args) if (a.kind === "path") paths.push(a.value);
    }
  return paths;
}

// "name": no node and no built-in value of that name; "output": the node (or
// built-in value) never gives this; null: fine, or not known.
export function placeholderProblem(path: Path, nodes: Map<string, WorkflowNode>, triggers: WorkflowNode[]): "name" | "output" | null {
  const node = nodes.get(path.root);
  if (node) return leads(knownOutputs(node), path.keys) ? null : "output";
  if (path.root === "$trigger") return !triggers.length || triggers.some((t) => leads(knownOutputs(t), path.keys)) ? null : "output";
  const builtIn = BUILTIN.get(path.root);
  if (builtIn) return leads(builtIn, path.keys) ? null : "output";
  return Object.hasOwn(BUILTIN_ROOTS, path.root) || path.root.startsWith("n_") ? null : "name";
}
