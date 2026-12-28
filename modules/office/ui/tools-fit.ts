// Which groups of a toolbar have room; the others go to its "More" menu.

export type Ranked = { id: string; rank: number };
/** The rank of a group that is always in the "More" menu. */
export const IN_MORE = Infinity;

/**
 * The ids of the groups to show in `room` pixels. The highest ranks leave
 * first, rank 0 never does; `more` is what the button of the "More" menu
 * takes once one of them is in it.
 */
export function groupsThatFit(groups: Ranked[], width: (id: string) => number, room: number, more: number): Set<string> {
  const shown = new Set(groups.filter((group) => group.rank !== IN_MORE).map((group) => group.id));
  let used = groups.reduce((sum, group) => sum + (shown.has(group.id) ? width(group.id) : 0), 0);
  // Of two with one rank the one further back leaves first.
  const leaving = groups
    .map((group, at) => ({ ...group, at }))
    .filter((group) => shown.has(group.id) && group.rank > 0)
    .sort((a, b) => b.rank - a.rank || b.at - a.at);
  for (const group of leaving) {
    if (used + (shown.size < groups.length ? more : 0) <= room) break;
    shown.delete(group.id);
    used -= width(group.id);
  }
  return shown;
}
