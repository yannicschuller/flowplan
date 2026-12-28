// "+10" after the values shown of a property with many (select, people,
// relations, files); the rest is in its title, all of them in the opened
// record. No hooks: rendered anywhere.
export function MoreValues({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <span className="muted" title={names.join(", ")}>
      +{names.length}
    </span>
  );
}

// How many a table row shows: a row stays low unless "Zellen umbrechen" is on.
export const CELL_VALUES = 4;
