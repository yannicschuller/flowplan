// A worker thread of lib/worker-pool.ts: runs one job of lib/worker-jobs.ts
// at a time and answers with its result (or its error, serialised). It
// reads the database on a read-only connection of its own (workerData
// flowplanDbReader, lib/db-driver/context.ts); its audit entries and the
// databases whose record previews it made go back with the result, the
// request thread writes them.
import "./job-worker-globals";
import { parentPort } from "node:worker_threads";
import { workerJobs } from "../worker-jobs";
import { collectingAudits, noteUnknownWrite } from "../db";
import { withContentLocale } from "../content-locale";
import { ensureCatalog } from "../i18n-catalogs-server";
import { withReadMemo } from "../read-memo";
import { takeUnkeptPreviews } from "../record-previews";
import { sendExportSteps } from "../export-steps";
import { serializeError, transferables, type JobMessage, type ResultMessage } from "../worker-pool";
import type { Locale } from "../i18n";

const port = parentPort!;
// A rejection nobody awaits must not end the thread (and every job with it).
process.on("unhandledRejection", (error) => console.error("Worker thread: unhandled rejection", error));

// The job this thread is at: an export sends how far it is.
let current = 0;
sendExportSteps((done, total) => port.postMessage({ id: current, step: [done, total] } satisfies ResultMessage));

port.on("message", async (message: JobMessage) => {
  let answer: ResultMessage;
  current = message.id;
  try {
    // The request thread writes between jobs: nothing remembered here
    // from an earlier job counts (lib/read-memo.ts, lib/kept-answers.ts).
    noteUnknownWrite();
    const job = workerJobs[message.name] as (...args: unknown[]) => Promise<unknown>;
    if (!job) throw new Error(`Unknown worker job: ${message.name}`);
    // This thread has catalogues of its own: loaded before the first text.
    await ensureCatalog(message.locale);
    const { value, audits } = await collectingAudits(() => withContentLocale(message.locale as Locale, () => withReadMemo(() => job(...message.args))));
    answer = { id: message.id, value, audits, unkept: takeUnkeptPreviews() };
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
