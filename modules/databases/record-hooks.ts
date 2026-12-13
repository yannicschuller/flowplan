// What a record's write paths hand to the features above databases: the
// workflows and rules that react to a record being created or changed, the
// tasks inside a restored record, and what documents do with the pages and
// tags around a record (its sub-pages, tags kept when it becomes a page, the
// tags and properties of pages that move with their database).
// databases sits below these features, so it does not import them: the
// api module registers them here when `modules/api/data-steps.ts` loads,
// which every entry point does before the database is opened (docs/architecture/modules.md,
// "Data steps"). The wrappers below are what the database code calls, with
// the signatures of the functions they stand for. A record write before the
// registration fails with `RecordHooksNotRegisteredError`; it never skips the
// hook. On globalThis because bundles may hold this module more than once.
import type { ForeignMeta, MetaPlan } from "@/modules/document-model/meta-scope";
import type { PortableMeta } from "@/modules/document-model/page-properties";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

type Cells = Row["cells"];
type MoveTarget = { workspaceId: string; spaceId: string };
export type RecordHooks = {
  // modules/workflows/automations.ts
  rowChanged: (user: Identity | null | "system", page: Page, rowId: string, before: Cells, after: Cells, fields?: Field[]) => Promise<void>;
  rowCreated: (user: Identity | null, page: Page, rowId: string, viaForm?: boolean) => Promise<void>;
  // modules/tasks/doc-tasks.ts
  reindexRowTasks: (user: Identity, page: Page, rowIds: Iterable<string>) => Promise<void>;
  // modules/documents/page-trash-tree.ts
  trashPageTree: (user: Identity, pageId: string, deletedAt?: string) => Promise<string[]>;
  // modules/documents/meta-scope-server.ts
  moveForeignMeta: (pageIds: string[], target: MoveTarget) => Promise<ForeignMeta[]>;
  applyMovePlan: (user: Identity, pageIds: string[], items: ForeignMeta[], plan: MetaPlan | undefined, target: MoveTarget) => Promise<void>;
  // modules/documents/page-properties-server.ts
  applyPortableMeta: (
    user: Identity | null,
    page: Pick<Page, "id" | "workspace_id" | "space_id">,
    meta: PortableMeta | undefined,
    options?: { createDefinitions?: boolean; createTags?: boolean; createProperties?: Set<string>; definitionsScope?: "space" | "marked" },
  ) => Promise<void>;
};

const holder: typeof globalThis & { flowplanRecordHooks?: RecordHooks } = globalThis;

export function registerRecordHooks(hooks: RecordHooks): void {
  holder.flowplanRecordHooks = hooks;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const RECORD_HOOKS_NOT_REGISTERED = "RECORD_HOOKS_NOT_REGISTERED";
export class RecordHooksNotRegisteredError extends Error {
  readonly code = RECORD_HOOKS_NOT_REGISTERED;
  constructor(hook: string) {
    super(`The record hook "${hook}" is not registered: import "@/modules/api/data-steps" before the database is opened (it registers the hooks; modules/databases/record-hooks.ts).`);
    this.name = "RecordHooksNotRegisteredError";
  }
}

function hook<K extends keyof RecordHooks>(name: K): RecordHooks[K] {
  const hooks = holder.flowplanRecordHooks;
  if (!hooks) throw new RecordHooksNotRegisteredError(name);
  return hooks[name];
}

export const rowChanged: RecordHooks["rowChanged"] = (...args) => hook("rowChanged")(...args);
export const rowCreated: RecordHooks["rowCreated"] = (...args) => hook("rowCreated")(...args);
export const reindexRowTasks: RecordHooks["reindexRowTasks"] = (...args) => hook("reindexRowTasks")(...args);
export const trashPageTree: RecordHooks["trashPageTree"] = (...args) => hook("trashPageTree")(...args);
export const moveForeignMeta: RecordHooks["moveForeignMeta"] = (...args) => hook("moveForeignMeta")(...args);
export const applyMovePlan: RecordHooks["applyMovePlan"] = (...args) => hook("applyMovePlan")(...args);
export const applyPortableMeta: RecordHooks["applyPortableMeta"] = (...args) => hook("applyPortableMeta")(...args);
