// How far an export is: page `done` of `total`, reported by the loop that
// reads the pages (lib/markdown-export.ts, lib/export-content.ts) and shown
// by whoever follows its job (lib/stored-exports.ts). The export runs in a
// worker thread, which writes nothing: it sends its steps to the request
// thread (lib/workers/job-worker.ts), where they reach the job.
import { jobProgress } from "./background-jobs";

type Report = (done: number, total: number) => void;
const thread = globalThis as { flowplanExportSteps?: Report };
export const sendExportSteps = (report: Report) => void (thread.flowplanExportSteps = report);

// The pages are most of the work; packing them or setting the PDF is the rest.
const PAGES = 0.9;
export async function exportStep(done: number, total: number) {
  if (total < 2) return;
  if (thread.flowplanExportSteps) return thread.flowplanExportSteps(done, total);
  await jobProgress((PAGES * done) / total, { phase: "prepare", done, total });
}
