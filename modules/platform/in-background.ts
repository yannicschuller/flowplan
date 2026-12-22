// A refresh no answer waits for (the push relay's check, the daily question
// to GitHub): the next answer shows what it found, and a failure is not an
// error of the request that started it.
export function inBackground<T>(refresh: Promise<T>) {
  Promise.allSettled([refresh]).catch(console.error);
}
