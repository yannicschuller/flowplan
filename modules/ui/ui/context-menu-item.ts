import type { ReactNode } from "react";

// `checked`: one of a choice (a colour), as a radio item. `hint`: a quieter
// text at the right (where a postpone option moves a task, #1031).
// `submenu`: a list that opens to the right on pointing at the item, a click
// or the right arrow key (`run` does nothing then).
// `checkbox`: `checked` switches something on or off (a menuitemcheckbox);
// `keepOpen`: choosing it leaves the menu open (several boxes in a row).
// `shortcut`: the keys that do the same elsewhere, shown at the right like a
// hint but kept out of the item's name (`keys`: aria-keyshortcuts).
export type ContextMenuItem =
  | { icon: ReactNode; label: string; run: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; checkbox?: boolean; keepOpen?: boolean; hint?: string; shortcut?: { label: string; keys: string }; submenu?: ContextMenuItem[] }
  | "separator";
