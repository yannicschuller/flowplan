// The steps of creating, copying and emptying pages that read features
// above workspaces: what a new notebook or workflow page starts with, the
// copy of a page tree (starter content for new accounts), mapping the tags
// and properties of pages that move to another space, and ending the booking
// pages of a workspace or of a member who leaves it. workspaces
// (./page-create.ts, ./starter-content.ts, ./subspace-empty.ts,
// ./workspace-lifecycle.ts) does not
// import them: modules/api/space-content-steps.ts registers them here when
// it loads, and the data steps and the job worker load that file, so every
// entry point has them before a page is made (docs/architecture/modules.md,
// "Space content steps"). On globalThis because bundles may hold this module
// more than once (as in modules/platform/data-steps-registry.ts).
import type { Identity, Page } from "@/modules/shared/types";
import type { DuplicatePages } from "./duplicate-pages";

export type SpaceContentSteps = {
  // What a new page of this kind gets next to its page row: a notebook its
  // first sheet (modules/notebooks/notebook.ts createNotebook), a workflow
  // its record and empty draft (modules/workflows/workflow-record.ts
  // createWorkflowRecord).
  setUpPage: {
    notebook: (pageId: string) => Promise<void>;
    workflow: (pageId: string, workspaceId: string, userId: string) => Promise<void>;
  };
  // "Seite duplizieren" (modules/documents/page-tree.ts duplicatePages).
  duplicatePages: (user: Identity, tree: Page[], workspaceId: string, spaceId: string, root: Page | undefined, owner: Identity) => ReturnType<DuplicatePages>;
  // Tags and properties of pages that moved into `target`: mapped onto the
  // target's by name, or copied there (modules/documents/meta-scope-server.ts
  // moveForeignMeta, then applyMovePlan with the plan "auto").
  mapForeignMeta: (user: Identity, pageIds: string[], target: { workspaceId: string; spaceId: string }) => Promise<void>;
  // Booking pages (#1655, modules/appointments/lifecycle.ts): the upcoming
  // appointments of a workspace that is deleted, or of a member who leaves
  // it, are cancelled and their visitors told.
  endAppointments: (where: { workspaceId: string; userId?: string }) => Promise<void>;
};

declare global {
  var flowplanSpaceContentSteps: SpaceContentSteps | undefined;
}

export function registerSpaceContentSteps(steps: SpaceContentSteps): void {
  globalThis.flowplanSpaceContentSteps = steps;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const SPACE_CONTENT_STEPS_NOT_REGISTERED = "SPACE_CONTENT_STEPS_NOT_REGISTERED";
export class SpaceContentStepsNotRegisteredError extends Error {
  readonly code = SPACE_CONTENT_STEPS_NOT_REGISTERED;
  constructor() {
    super('Space content steps are not registered: import "@/modules/api/space-content-steps" before a notebook or workflow page is made, a page tree is copied, a sub-space is emptied, a workspace is deleted or a member leaves it (the data steps and the job worker load it; modules/workspaces/space-content-registry.ts).');
    this.name = "SpaceContentStepsNotRegisteredError";
  }
}

export function spaceContentSteps(): SpaceContentSteps {
  const steps = globalThis.flowplanSpaceContentSteps;
  if (!steps) throw new SpaceContentStepsNotRegisteredError();
  return steps;
}
