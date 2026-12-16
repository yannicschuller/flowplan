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
import { z } from "zod";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

const MB = 1024 * 1024;

// --expose-gc for this process only (no flag on the test command needed).
setFlagsFromString("--expose-gc");
const gc = z.function().parse(runInNewContext("gc"));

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
    // Stops sampling; the peak in bytes.
    stop() {
      clearInterval(timer);
      sample(true);
      return peak;
    },
  };
}
