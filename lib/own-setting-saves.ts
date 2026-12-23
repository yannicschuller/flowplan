// Own settings kept in the account that show at once and are saved after
// (the folds below pages, the features and tools a person hides, …). While
// such a save is on its way its store ignores what a bootstrap says. A
// bootstrap asked for before the save and answered after it still carries
// the old choice: whoever loads one asks again when a save ended meanwhile.
let ended = 0;
export function ownSettingSaved() {
  ended++;
}
// `load`'s answer, from after the last save that ended. Someone who saves
// again and again gets the third answer; the live signal brings the rest.
export async function afterOwnSaves<T>(load: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const before = ended;
    const answer = await load();
    if (before === ended || attempt === 3) return answer;
  }
}
