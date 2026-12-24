// A job in steps that Retry goes on with: a step that is done is not made
// again. Moving a file copies it, trashes the original and may delete it for
// good; the server answers 404 to trashing it twice.
export function resumable<Args extends unknown[]>(steps: readonly ((...args: Args) => Promise<void>)[]) {
  let done = 0;
  return async (...args: Args) => {
    for (const step of steps.slice(done)) {
      await step(...args);
      done += 1;
    }
  };
}
