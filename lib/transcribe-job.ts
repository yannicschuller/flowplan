// Voice notes turned into text after their request has answered: waiting for
// the service and its work take up to two hours, and a reverse proxy, a phone
// gone to sleep or a lost connection ended the request long before – the
// words were thrown away, the minutes counted. The page asks for the words
// until they are there (GET /api/transcribe/job, lib/transcribe-client.ts);
// they are kept for an hour. Only the web app asks for it: whoever calls the
// API without `job` gets the words as the answer, as before.
import { HttpError } from "./auth";
import { jobOutcome, jobStopPoint, launchJob, openJobs } from "./background-jobs";
import { TRANSCRIBE_BUSY, type Transcript } from "./transcribe";
import type { Identity } from "./types";

// Each holds its recording in memory until the service takes it.
const MAX_OPEN = 5;
const ASK_EVERY = 1500;

// `gone`: the request that asked. One that ended before it heard the job's id
// will never ask for the words.
export async function launchTranscription(user: Identity, work: (signal: AbortSignal) => Promise<Transcript>, schedule: (task: () => Promise<void>) => void, gone?: AbortSignal) {
  if ((await openJobs(user, "transcription")) >= MAX_OPEN) throw new HttpError(503, TRANSCRIBE_BUSY);
  return await launchJob(
    user,
    "transcription",
    "",
    async () => {
      const stop = new AbortController();
      if (gone?.aborted) stop.abort();
      // Cancelled in the page: the place in the queue and the service are free again.
      const asking = setInterval(() => void jobStopPoint().catch((reason) => stop.abort(reason)), ASK_EVERY);
      try {
        return await work(stop.signal);
      } finally {
        clearInterval(asking);
      }
    },
    schedule,
    { cancellable: true },
  );
}

// What the page gets when it asks: still at work, the words, or the error
// the request would have answered.
export async function transcriptionOutcome(user: Identity, jobId: string) {
  const outcome = await jobOutcome(user, jobId);
  if (!outcome) throw new HttpError(410, "Die Umwandlung in Text wurde unterbrochen, zum Beispiel durch einen Neustart des Servers.");
  return outcome;
}
