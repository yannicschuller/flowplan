// Moving through the page browser's tree grid with the keyboard (the WAI-ARIA
// treegrid pattern, rows focused): which row a key leads to. `rows` are
// the focusable rows top to bottom; expanding and collapsing stay with the row.
export type BrowseRowState = { level: number; expanded?: boolean };

// The index of the row to focus, or null to stay.
export function browseKeyTarget(rows: readonly BrowseRowState[], index: number, key: string): number | null {
  const row = rows[index];
  if (!row) return null;
  switch (key) {
    case "ArrowDown":
      return index + 1 < rows.length ? index + 1 : null;
    case "ArrowUp":
      return index > 0 ? index - 1 : null;
    case "Home":
      return rows.length ? 0 : null;
    case "End":
      return rows.length ? rows.length - 1 : null;
    case "ArrowRight":
      // An open row: to its first child.
      return row.expanded && rows[index + 1] && rows[index + 1].level > row.level ? index + 1 : null;
    case "ArrowLeft": {
      // A closed row or a leaf: to its parent.
      if (row.expanded) return null;
      for (let i = index - 1; i >= 0; i--) if (rows[i].level < row.level) return i;
      return null;
    }
    default:
      return null;
  }
}
