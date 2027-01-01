// How the outgoing queues (push, e-mail, webhooks, chat apps) are worked
// off in this process. The rows in the database say what is due and are
// claimed one by one, so several processes and a restart never send
// anything twice; here is only when to look, and how many at once.
//
// A call while the queue is being worked off is remembered, not dropped:
// what it announces may have been stored after the queue was last read, and
// would otherwise wait for the next timer round.
import { dutiesStopped } from "./cluster/leader";
import { forEachLimited } from "./each-async";
import { workersPaused } from "./instance-read-only";

// On SQLite every statement settles at once: without this, rounds with
// nothing to send for would run in one chain and never give the loop back.
const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

const holder = globalThis as {
  flowplanQueueRuns?: Map<string, Run>;
  flowplanQueueLanes?: Map<string, Lanes>;
};

/* ---------- Rounds ---------- */

type Run = { current: Promise<void> | null; again: boolean };
// Rounds of one run before the queue starts over in a run of its own:
// whoever waits for the run does not wait for a queue that never empties.
const MAX_ROUNDS = 20;

// Works the queue off in rounds, one run at a time. `round` answers whether
// more was due than it took. The promise is that of the run under way.
export function runQueue(name: string, round: () => Promise<boolean | void>): Promise<void> {
  const runs = (holder.flowplanQueueRuns ??= new Map());
  let run = runs.get(name);
  if (!run) runs.set(name, (run = { current: null, again: false }));
  if (run.current) {
    run.again = true;
    return run.current;
  }
  return (run.current = rounds(name, run, round));
}
async function rounds(name: string, run: Run, round: () => Promise<boolean | void>) {
  try {
    for (let n = 0; n < MAX_ROUNDS; n++) {
      run.again = false;
      if ((await round()) === true) run.again = true;
      if (!run.again || dutiesStopped()) break;
      await yieldLoop();
    }
  } catch (error) {
    console.error(`Queue ${name} failed`, error);
  }
  // From here to the end nothing is awaited: a call either was seen above
  // or starts a new run.
  run.current = null;
  if (run.again && !dutiesStopped()) setTimeout(() => void runQueue(name, round), 0).unref?.();
}

/* ---------- Lanes: one per receiver ---------- */

export type LaneQueue = {
  name: string;
  // Receivers served at the same time.
  atOnce: number;
  // The receivers with something due, longest waiting first.
  due: (now: number) => Promise<string[]>;
  // Sends a share of what is due for one receiver, one after another in
  // order. A receiver that does not answer: how long (ms) to leave it alone.
  send: (receiver: string, now: number) => Promise<number | void>;
};
type Lanes = {
  active: number;
  again: boolean;
  // Being served now; served since everybody waiting last had a turn; left
  // alone until.
  busy: Set<string>;
  served: Set<string>;
  held: Map<string, number>;
};

// Looks at the queue now. Each receiver has a lane of its own while it is
// served, so one that is slow or does not answer holds up its own messages
// only, never those of others, and keeps their order.
export function wakeLanes(queue: LaneQueue) {
  const all = (holder.flowplanQueueLanes ??= new Map());
  let lanes = all.get(queue.name);
  if (!lanes) all.set(queue.name, (lanes = { active: 0, again: false, busy: new Set(), served: new Set(), held: new Map() }));
  if (lanes.active >= queue.atOnce) lanes.again = true;
  else {
    lanes.active++;
    void lane(queue, lanes);
  }
}
async function lane(queue: LaneQueue, lanes: Lanes) {
  try {
    for (;;) {
      lanes.again = false;
      if (dutiesStopped() || (await workersPaused())) break;
      const now = Date.now();
      const waiting = (await queue.due(now)).filter((r) => !lanes.busy.has(r) && !((lanes.held.get(r) ?? 0) > now));
      if (!waiting.length) {
        if (lanes.again) continue;
        break;
      }
      // In turn, so that a long backlog of one does not keep its lane.
      if (waiting.every((r) => lanes.served.has(r))) lanes.served.clear();
      const next = waiting.find((r) => !lanes.served.has(r))!;
      lanes.served.add(next);
      lanes.busy.add(next);
      // Others wait too: another lane, up to the limit.
      if (waiting.length > 1 && lanes.active < queue.atOnce) wakeLanes(queue);
      try {
        const pause = await queue.send(next, now);
        if (pause) {
          lanes.held.set(next, Date.now() + pause);
          setTimeout(() => {
            lanes.held.delete(next);
            wakeLanes(queue);
          }, pause).unref?.();
        }
      } finally {
        lanes.busy.delete(next);
      }
      await yieldLoop();
    }
  } catch (error) {
    console.error(`Queue ${queue.name} failed`, error);
  }
  lanes.active--;
}
// Everything due at `now` once, for tests with a clock of their own.
export async function sendDue(queue: LaneQueue, now: number) {
  await forEachLimited(await queue.due(now), queue.atOnce, (receiver) => queue.send(receiver, now));
}
