// The most memory a piece of work held alive while it ran: heap and
// buffers grown since the start, measured after a garbage collection – not
// the garbage the collector has yet to take, which swung such figures by
// tens of MB from run to run (busy CI runners collect later).
//
// Collecting at every sample made a test of a second take a minute, so a
// sample collects only when the plain reading lies more than `slack` above
// the highest live figure so far; the result is then at most `slack` below
// the true peak. Work that holds what it reads (a whole ZIP in memory) is
// still seen in full: its reading stays high after the collection.
//
// The timer runs only when the event loop gets a turn; work that never
// yields to it (an in-memory stream read in microtasks) calls sample()
// itself at points of its own.
import { z } from "zod";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

const MB = 1024 * 1024;

// --expose-gc for this process only (no flag on the test command needed).
setFlagsFromString("--expose-gc");
const collect = z.function().parse(runInNewContext("gc"));
// Twice: V8 frees the buffers' memory (arrayBuffers) on a background
// thread after a collection; the second one waits for that to finish, so
// the reading after it no longer holds the garbage of before (up to 30 MB
// of it otherwise, more on a busy machine).
const gc = () => {
  collect();
  collect();
};

export function liveMemory({ every = 5, slack = 8 * MB } = {}) {
  const used = () => {
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  gc();
  const base = used();
  let peak = 0;
  const sample = (force = false) => {
    if (!force && used() - base <= peak + slack) return;
    gc();
    peak = Math.max(peak, used() - base);
  };
  const timer = setInterval(sample, every);
  return {
    // One sample now, between the timer's (same rule).
    sample: () => sample(),
    // Stops sampling; the peak in bytes.
    stop() {
      clearInterval(timer);
      sample(true);
      return peak;
    },
  };
}
