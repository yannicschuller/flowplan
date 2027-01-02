// Duplicating as a job (lib/background-jobs.ts), for the web app
// (POST /api/command?background=1): a space with a thousand pages takes longer
// than a reverse proxy waits for an answer, and its window shows how far it
// is. A copy that is made within ANSWER_MS is answered like any command, so a
// small one waits for nothing; otherwise the answer is the job's id, and the
// window follows it at GET /api/import/source/job. Without the parameter – the
// API, the MCP server, an older window – the answer is the copy as ever.
import { launchJob } from "./background-jobs";
import type { Identity } from "./types";

const ANSWER_MS = 1000;

// `keep` gets the running work: it goes on after the answer.
export async function launchCopy<T>(user: Pick<Identity, "id">, action: string, work: () => Promise<T>, keep: (running: Promise<void>) => void, wait = ANSWER_MS): Promise<{ job: string } | { result: T }> {
  const ended: { result?: { result: T }; error?: { error: unknown } } = {};
  let running = Promise.resolve();
  const job = await launchJob(
    user,
    "copy",
    action,
    async () => {
      try {
        const result = await work();
        ended.result = { result };
        return result;
      } catch (error) {
        ended.error = { error };
        throw error;
      }
    },
    (task) => void (running = task()),
    { cancellable: true },
  );
  keep(running);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([running, new Promise((done) => (timer = setTimeout(done, wait)))]);
  clearTimeout(timer);
  if (ended.error) throw ended.error.error;
  return ended.result ?? { job };
}
