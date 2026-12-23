// Protocol "flowplan-plugin/2" (#1318): the messages between a Flowlet's
// sandboxed frame and the page around it (modules/flowlets/ui/flowlet-block.ts,
// the SDK in modules/flowlets/flowlet-sdk.ts). Block extensions on another address keep
// "flowplan-plugin/1" (modules/shared/plugin-protocol.ts). Client-safe.
import { z } from "zod";
import { MAX_BLOCK_TEXT, NONCE_PATTERN, byteLength, MAX_BLOCK_DATA } from "@/modules/shared/plugin-protocol";
import { FLOWLET_PROTOCOL, recordQuerySchema, recordValuesSchema } from "@/modules/shared/flowlet-manifest";

const envelope = { protocol: z.literal(FLOWLET_PROTOCOL), nonce: z.string().regex(NONCE_PATTERN) };
const request = { ...envelope, id: z.string().min(1).max(64) };
const source = z.string().regex(/^[a-zA-Z][\w-]{0,39}$/);
// One step of a state patch: set or remove the value at a path (object
// keys or array indexes), or merge an object into it.
export const patchOp = z.object({
  op: z.enum(["set", "delete", "merge"]),
  path: z.array(z.union([z.string().max(100), z.number().int().min(0).max(100_000)])).max(10),
  value: z.unknown().optional(),
});
export type PatchOp = z.infer<typeof patchOp>;
export const flowletMessageSchema = z.discriminatedUnion("type", [
  z.object({ ...envelope, type: z.literal("ready") }).strict(),
  z.object({ ...envelope, type: z.literal("resize"), height: z.number().finite() }).strict(),
  z.object({ ...request, type: z.literal("state.get") }).strict(),
  z.object({ ...request, type: z.literal("state.set"), data: z.unknown(), text: z.string().max(MAX_BLOCK_TEXT * 2).optional() }).strict(),
  z.object({ ...request, type: z.literal("state.patch"), ops: z.array(patchOp).min(1).max(50), text: z.string().max(MAX_BLOCK_TEXT * 2).optional() }).strict(),
  z.object({ ...request, type: z.literal("context.get") }).strict(),
  z.object({ ...request, type: z.literal("records.query"), source, query: recordQuerySchema.default({}) }).strict(),
  z.object({ ...request, type: z.literal("records.subscribe"), source, query: recordQuerySchema.default({}) }).strict(),
  z.object({ ...request, type: z.literal("records.unsubscribe"), subscription: z.string().max(64) }).strict(),
  z.object({ ...request, type: z.literal("records.update"), source, recordId: z.uuid(), values: recordValuesSchema }).strict(),
  z.object({ ...request, type: z.literal("records.create"), source, values: recordValuesSchema }).strict(),
  // An event of the manifest, for workflows (modules/flowlets/flowlet-actions.ts).
  z.object({ ...request, type: z.literal("event.emit"), event: source, values: recordValuesSchema.default({}) }).strict(),
  z.object({ ...request, type: z.literal("page.open"), pageId: z.uuid().optional(), source: source.optional(), recordId: z.uuid().optional() }).strict(),
  z.object({ ...request, type: z.literal("url.open"), url: z.string().max(2000) }).strict(),
  // To the others who have the same block open (grant "live"); they get
  // "live.message" { from: { id }, data }.
  z.object({ ...request, type: z.literal("live.send"), data: z.unknown() }).strict(),
  z.object({ ...request, type: z.literal("toast"), text: z.string().min(1).max(200), tone: z.enum(["info", "error"]).default("info") }).strict(),
  // The answer to the host's "snapshot.request": the still picture
  // (modules/document-model/flowlet-snapshot.ts checks the tree), null for none.
  z.object({ ...request, type: z.literal("snapshot.set"), snapshot: z.unknown() }).strict(),
]);
export type FlowletMessage = z.infer<typeof flowletMessageSchema>;
export function parseFlowletMessage(raw: Parameters<typeof flowletMessageSchema.safeParse>[0], nonce: string): FlowletMessage | null {
  const parsed = flowletMessageSchema.safeParse(raw);
  if (!parsed.success || parsed.data.nonce !== nonce) return null;
  return parsed.data;
}

export type FlowletFrame = {
  readOnly: boolean;
  // Approved grants of the active version.
  grants: readonly string[];
  // Data sources bound in this block.
  bound: readonly string[];
};
// Whether a request may run in this frame; the reason otherwise. The
// server checks records and context again (modules/flowlets/flowlets.ts).
export function flowletPermissionError(message: FlowletMessage, frame: FlowletFrame): string | null {
  const needs = (grant: string) => (frame.grants.includes(grant) ? null : `permission:${grant}`);
  switch (message.type) {
    case "state.set":
    case "state.patch":
      return frame.readOnly ? "read-only" : null;
    case "records.query":
      return needs("records.read") ?? (frame.bound.includes(message.source) ? null : "not-bound");
    case "records.subscribe":
      return needs("records.read") ?? needs("records.subscribe") ?? (frame.bound.includes(message.source) ? null : "not-bound");
    case "records.update":
      return (frame.readOnly ? "read-only" : null) ?? needs("records.update") ?? (frame.bound.includes(message.source) ? null : "not-bound");
    case "records.create":
      return (frame.readOnly ? "read-only" : null) ?? needs("records.create") ?? (frame.bound.includes(message.source) ? null : "not-bound");
    case "live.send":
      return needs("live");
    case "snapshot.set":
      return (frame.readOnly ? "read-only" : null) ?? needs("snapshot");
    case "event.emit":
      return (frame.readOnly ? "read-only" : null) ?? needs("workflow.trigger");
    case "page.open":
      return message.pageId || (message.source && message.recordId && frame.bound.includes(message.source)) ? null : "not-bound";
    default:
      return null;
  }
}

// A patch applied to the stored state (a copy); null when a path does not
// fit (a key on a list, an index past its end) or the result is too large.
const stateSchema = z.json();
type State = z.infer<typeof stateSchema>;
type StateObject = { [key: string]: State };
type Container = StateObject | State[];
const indexSchema = z.number().int().nonnegative();
const objectState = (value: State): value is StateObject => value instanceof Object && !Array.isArray(value);
const container = (value: State): value is Container => Array.isArray(value) || objectState(value);

function patchKey(parent: Container, key: string | number) {
  if (Array.isArray(parent)) {
    const index = indexSchema.safeParse(key);
    return index.success && index.data <= parent.length ? index.data : null;
  }
  if (key === "__proto__" || key === "constructor" || key === "prototype") return null;
  return z.string().safeParse(key).data ?? null;
}

export function applyStatePatch(state: Parameters<typeof stateSchema.parse>[0], ops: readonly PatchOp[]): State {
  try {
    let root = stateSchema.parse(state ?? null);
    for (const { op, path, value } of ops) {
      const incoming = op === "delete" ? null : stateSchema.parse(value ?? null);
      if (!path.length) {
        if (op !== "merge") root = incoming;
        else if (objectState(root) && objectState(incoming)) root = { ...root, ...incoming };
        else return null;
        continue;
      }
      if (!container(root)) root = indexSchema.safeParse(path[0]).success ? [] : {};
      let parent: Container = root;
      for (const part of path.slice(0, -1)) {
        const key = patchKey(parent, part);
        if (key === null) return null;
        const current: State = Object.hasOwn(parent, key) ? (Array.isArray(parent) ? parent[Number(key)] : parent[key]) : null;
        const next: Container = container(current) ? current : {};
        if (Array.isArray(parent)) parent[Number(key)] = next;
        else parent[key] = next;
        parent = next;
      }
      const key = patchKey(parent, path[path.length - 1]);
      if (key === null) return null;
      if (op === "delete") {
        if (Array.isArray(parent)) parent.splice(Number(key), 1);
        else delete parent[key];
      } else {
        let next = incoming;
        if (op === "merge") {
          if (!objectState(incoming)) return null;
          const current: State = Object.hasOwn(parent, key) ? (Array.isArray(parent) ? parent[Number(key)] : parent[key]) : null;
          if (objectState(current)) next = { ...current, ...incoming };
        }
        if (Array.isArray(parent)) parent[Number(key)] = next;
        else parent[key] = next;
      }
    }
    return byteLength(JSON.stringify(root)) <= MAX_BLOCK_DATA ? root : null;
  } catch {
    return null;
  }
}

// Addresses openUrl may open: http(s) only, never script or data URLs.
export function openableUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
