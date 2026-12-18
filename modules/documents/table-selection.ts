// "Select all" in a table that shows only part of its view: in pages
// ("Seiten", #1173) or, in a large database (#383), the records loaded
// while scrolling. The header checkbox takes the records the table shows –
// the page, or what has loaded so far – never records out of sight. Once
// all of them are selected and the view has more, the selection bar offers
// the rest ("Alle 501 auswählen", fetched from the server in a large
// database); bulk actions still stop at ROWS_BULK_MAX (#675). A table that
// shows its whole view keeps "select all" as it was.

export type HeaderSelection = {
  /** The header checkbox is ticked: every record shown is selected. */
  checked: boolean;
  /** Some of the records shown are selected, not all. */
  indeterminate: boolean;
  /**
   * The selection bar's offer: "more" while every record shown is selected
   * and the view has more ("Alle N auswählen"), "all" once every record of
   * the view is ("Alle N ausgewählt · Auswahl aufheben"), else null.
   */
  offer: "more" | "all" | null;
};

export function headerSelection(input: {
  /** The ids of the records the table shows (the page, or those loaded). */
  shownIds: readonly string[];
  /** How many records the view has (also beyond the page or window). */
  total: number;
  /** The selected records. */
  selected: { has(id: string): boolean; readonly size: number };
  /** The table shows part of its view (pages, or a window). */
  partial: boolean;
}): HeaderSelection {
  const { shownIds, total, selected, partial } = input;
  const picked = shownIds.reduce((n, id) => n + (selected.has(id) ? 1 : 0), 0);
  const checked = shownIds.length > 0 && picked === shownIds.length;
  const indeterminate = picked > 0 && !checked;
  if (!partial || !checked || total <= shownIds.length) return { checked, indeterminate, offer: null };
  return { checked, indeterminate, offer: selected.size >= total ? "all" : "more" };
}

/**
 * The selection after the header checkbox: ticked, the records shown join
 * it; unticked, they leave it – and with every record of the view selected
 * ("all"), the whole selection goes. A table showing its whole view
 * selects exactly what it shows, or nothing.
 */
export function toggleShown<V>(input: {
  selection: ReadonlyMap<string, V>;
  shown: readonly { id: string; version: V }[];
  checked: boolean;
  partial: boolean;
  offer: HeaderSelection["offer"];
}): Map<string, V> {
  const { selection, shown, checked, partial, offer } = input;
  if (!partial) return checked ? new Map(shown.map((r) => [r.id, r.version])) : new Map();
  if (!checked && offer === "all") return new Map();
  const next = new Map(selection);
  for (const r of shown) {
    if (checked) next.set(r.id, r.version);
    else next.delete(r.id);
  }
  return next;
}
