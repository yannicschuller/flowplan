// A worker thread of modules/platform/worker-pool.ts: runs one job of modules/api/worker-jobs.ts
// at a time and answers with its result (or its error, serialised). It
// reads the database on a read-only connection of its own (workerData
// flowplanDbReader, modules/platform/db-driver/context.ts); its audit entries go back
// with the result, the request thread writes them.
import { parentPort } from "node:worker_threads";
import { workerJobs } from "../worker-jobs";
import { collectingAudits, noteUnknownWrite } from "@/modules/platform/db";
import { withContentLocale } from "@/modules/platform/content-locale";
import { withReadMemo } from "@/modules/platform/read-memo";
import { serializeError, transferables, type JobMessage, type ResultMessage } from "@/modules/platform/worker-pool";
import type { Locale } from "@/modules/i18n/i18n";
// A job may write a record and with it run the inline part of a workflow
// in this thread: loads the node implementations, which register
// themselves with modules/workflows/node-registry.ts (worker threads
// never open the database through the data steps, which load them in
// the serving process).
import "@/modules/workflows/nodes/index";
// A job may make a page (an import) or copy a tree in this thread: the steps
// modules/workspaces reads from features (modules/api/space-content-steps.ts).
import "../space-content-steps";
// The journal steps register from the import-export module (modules/import-export/nodes/journal.ts).
import "@/modules/import-export/nodes/journal";
// The command runner the task actions of the database rules write
// through (modules/workflows/command-runner.ts) when a job's record
// write runs a rule inline in this thread; worker threads never load
// the data steps above, so register it here (../api.ts loading also
// registers it, through worker-jobs).
import { command } from "../api";
import { registerCommandRunner } from "@/modules/workflows/command-runner";

registerCommandRunner(command);
// The hooks of a record's write paths (modules/databases/record-hooks.ts)
// a job's record write calls in this thread; registered by the data steps
// in the serving process, which this thread never loads.
import "../record-hooks-register";
// The hooks the notification channels ask the features through (modules/notifications/notification-hooks.ts).
import "../notification-hooks";

const port = parentPort!;
// A rejection nobody awaits must not end the thread (and every job with it).
process.on("unhandledRejection", (error) => console.error("Worker thread: unhandled rejection", error));

port.on("message", async (message: JobMessage) => {
  let answer: ResultMessage;
  try {
    // The request thread writes between jobs: nothing remembered here
    // from an earlier job counts (modules/platform/read-memo.ts, modules/platform/kept-answers.ts).
    noteUnknownWrite();
    const job = workerJobs[message.name] as (...args: unknown[]) => Promise<unknown>;
    if (!job) throw new Error(`Unknown worker job: ${message.name}`);
    const { value, audits } = await collectingAudits(() => withContentLocale(message.locale as Locale, () => withReadMemo(() => job(...message.args))));
    answer = { id: message.id, value, audits };
  } catch (error) {
    answer = { id: message.id, error: serializeError(error) };
  }
  try {
    port.postMessage(answer, "value" in answer ? transferables(answer.value) : []);
  } catch (error) {
    port.postMessage({ id: message.id, error: serializeError(error) } satisfies ResultMessage);
  }
});
port.postMessage({ ready: true } satisfies ResultMessage);
