// What a widget of the start page was told to show (calendars, decks), chosen
// one by one up to a limit. Something that is no longer offered – deleted, or
// only out of reach for a moment: locked, no rights right now – takes no place
// (#2081). It stays saved, so it is back when its page is, until a new choice
// needs its room in the saved list; then the oldest goes first.
export function addChoice<T>(saved: readonly T[], added: T, offered: (item: T) => boolean, max: number): T[] {
  const all = [...saved, added];
  let over = all.length - max;
  return all.filter((item) => item === added || offered(item) || over-- <= 0);
}
