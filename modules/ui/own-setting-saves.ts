// Own settings kept in the account that show at once and are saved after
// (the folds below pages, the features and tools a person hides, …). While
// such a save is on its way its store ignores what a bootstrap says. A
// bootstrap asked for before the save and answered after it still carries
// the old choice: whoever loads one asks again when a save ended meanwhile.
let ended = 0;
export function ownSettingSaved() {
  ended++;
}
// The same for saves without such a store (the start page's notes): the
// answer also waits for those still on their way.
const running = new Set<Promise<unknown>>();
export async function ownSettingSave<T>(save: Promise<T>): Promise<T> {
  running.add(save);
  try {
    return await save;
  } finally {
    running.delete(save);
    ended++;
  }
}
// A save that hangs does not hold up the refresh for longer than this.
const WAIT_MS = 5000;
async function savesDone() {
  if (!running.size) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...running]), new Promise((done) => (timer = setTimeout(done, WAIT_MS)))]);
  clearTimeout(timer);
}
// `load`'s answer, from after the last save that ended. Someone who saves
// again and again gets the third answer; the live signal brings the rest.
export async function afterOwnSaves<T>(load: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const before = ended;
    const answer = await load();
    await savesDone();
    if (before === ended || attempt === 3) return answer;
  }
}
