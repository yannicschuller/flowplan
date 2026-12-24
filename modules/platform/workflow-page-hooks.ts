// What the documents and folders modules ask of the workflows when a page
// changes: the "page created" trigger fires for the folders of an uploaded tree
// (`pageCreatedEvent`) and the "tag added" one (`pageTaggedEvent`), a trashed
// workflow page is paused (`pauseWorkflow`), a duplicated workflow page copies
// its draft (`copyWorkflow`). `workflows` sits above both, so they may not
// import it; each declaration is registered here by the workflows file that
// owns it when that file loads (modules/workflows/hooks.ts, run-control.ts,
// store.ts), and the wrappers below call what is registered.
// Calling one with nothing registered throws, never silently skips the event,
// the pause or the copy. On globalThis because bundles may hold this module
// more than once (as in modules/platform/command-runner.ts).
export type WorkflowPageHooks = {
  pageCreatedEvent: (pageId: string, actorId: string | null | undefined) => Promise<void>;
  pageTaggedEvent: (pageId: string, actorId: string | null | undefined, tags: { id: string; name: string }[]) => Promise<void>;
  pauseWorkflow: (pageId: string, options: { status: "paused" | "auto_paused"; reason: string; by: string | null; cancelRuns?: boolean }) => Promise<boolean>;
  copyWorkflow: (source: string, target: string, workspaceId: string, userId: string) => Promise<void>;
};

const OWNERS = {
  pageCreatedEvent: "@/modules/workflows/hooks",
  pageTaggedEvent: "@/modules/workflows/hooks",
  pauseWorkflow: "@/modules/workflows/run-control",
  copyWorkflow: "@/modules/workflows/store",
} satisfies { [K in keyof WorkflowPageHooks]: string };

const holder: typeof globalThis & { flowplanWorkflowPageHooks?: Partial<WorkflowPageHooks> } = globalThis;

export function registerWorkflowPageHook<K extends keyof WorkflowPageHooks>(name: K, hook: WorkflowPageHooks[K]): void {
  (holder.flowplanWorkflowPageHooks ??= {})[name] = hook;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const WORKFLOW_PAGE_HOOK_NOT_REGISTERED = "WORKFLOW_PAGE_HOOK_NOT_REGISTERED";
export class WorkflowPageHookNotRegisteredError extends Error {
  readonly code = WORKFLOW_PAGE_HOOK_NOT_REGISTERED;
  constructor(name: keyof WorkflowPageHooks) {
    super(`The workflow page hook "${name}" is not registered: import "${OWNERS[name]}" before a page change needs it (modules/platform/workflow-page-hooks.ts).`);
    this.name = "WorkflowPageHookNotRegisteredError";
  }
}

function registered<K extends keyof WorkflowPageHooks>(name: K): WorkflowPageHooks[K] {
  const hook = holder.flowplanWorkflowPageHooks?.[name];
  if (!hook) throw new WorkflowPageHookNotRegisteredError(name);
  return hook;
}

export const pageCreatedEvent: WorkflowPageHooks["pageCreatedEvent"] = async (...args) => await registered("pageCreatedEvent")(...args);
export const pageTaggedEvent: WorkflowPageHooks["pageTaggedEvent"] = async (...args) => await registered("pageTaggedEvent")(...args);
export const pauseWorkflow: WorkflowPageHooks["pauseWorkflow"] = async (...args) => await registered("pauseWorkflow")(...args);
export const copyWorkflow: WorkflowPageHooks["copyWorkflow"] = async (...args) => await registered("copyWorkflow")(...args);
