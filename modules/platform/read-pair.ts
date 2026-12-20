import { poolStats } from "./db-driver/connection";
import { currentTx, readerThread } from "./db-driver/context";

// Reserve headroom for other requests. Several callers can see the same
// idle count before their first asynchronous query reaches pg.connect().
let activePairs = 0;

export async function readPair<A, B>(first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  const pool = poolStats();
  if (!pool || currentTx() || readerThread() || pool.waiting || pool.size - pool.total + pool.idle < 2 || (activePairs + 1) * 2 > pool.size) {
    return [await first(), await second()];
  }

  activePairs++;
  try {
    // Finish both reads within the request scope and retain the original
    // error precedence even if the second query fails first.
    const [a, b] = await Promise.allSettled([Promise.resolve().then(first), Promise.resolve().then(second)]);
    if (a.status === "rejected") throw a.reason;
    if (b.status === "rejected") throw b.reason;
    return [a.value, b.value];
  } finally {
    activePairs--;
  }
}
