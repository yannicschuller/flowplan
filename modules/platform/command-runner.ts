// The command runner that lower modules call back through: the task actions
// of the database rules (modules/workflows/automation-task.ts) and the
// features that write records as the person (databases, tasks, files, study,
// whiteboards, ai: page-to-record, personal-tasks, …) act through command()
// (modules/api/api.ts), but api composes every feature, so none of them may
// import it – that was an upward layer violation and closed the largest
// import cycle. api.ts registers its command here when it loads; the entries
// that load api.ts (every route through it, modules/api/data-steps.ts –
// which instrumentation loads before the automation worker starts – and the
// job worker thread, modules/api/workers/job-worker.ts) find it registered;
// a workflow step reaches it the same way (modules/workflows/nodes/records.ts
// no longer loads api.ts itself).
// Calling it with nothing registered throws, never silently skips a write.
// On globalThis because bundles may hold this module more than once (as in
// modules/workflows/node-registry.ts).
import type { z } from "zod";
import type { Identity } from "@/modules/shared/types";

// `after`: inside the caller's transaction, the command's work for after the
// commit goes to this list; the caller runs it (as in command(), api.ts).
export type CommandRunner<Result = unknown> = (user: Identity, body: z.core.$loose["in"], withinTransaction?: boolean, keyed?: undefined, after?: (() => unknown)[]) => Promise<Result>;

const holder: typeof globalThis & { flowplanCommandRunner?: { runner: CommandRunner } } = globalThis;

export function registerCommandRunner(runner: CommandRunner): void {
  holder.flowplanCommandRunner = { runner };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const COMMAND_RUNNER_NOT_REGISTERED = "COMMAND_RUNNER_NOT_REGISTERED";
export class CommandRunnerNotRegisteredError extends Error {
  readonly code = COMMAND_RUNNER_NOT_REGISTERED;
  constructor() {
    super('Command runner is not registered: import "@/modules/api/api" (or "@/modules/api/data-steps" or "@/modules/api/workers/job-worker") before a database rule runs its task actions or a feature writes a record as the person (modules/platform/command-runner.ts).');
    this.name = "CommandRunnerNotRegisteredError";
  }
}

export function registeredCommandRunner(): CommandRunner {
  const registered = holder.flowplanCommandRunner;
  if (!registered) throw new CommandRunnerNotRegisteredError();
  return registered.runner;
}
