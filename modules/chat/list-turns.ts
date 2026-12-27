export function takeTurns(atOnce: number, longestWait: number) {
  let running = 0;
  const waiting = new Set<() => void>();
  const place = async () => {
    if (running < atOnce) {
      running++;
      return;
    }
    await new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        waiting.delete(go);
        running++;
        resolve();
      };
      const timer = setTimeout(go, longestWait);
      waiting.add(go);
    });
  };
  return async <T>(work: () => Promise<T>): Promise<T> => {
    await place();
    try {
      return await work();
    } finally {
      running--;
      const [next] = waiting;
      if (next && running < atOnce) next();
    }
  };
}
