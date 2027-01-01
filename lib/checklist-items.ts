// The items of a "Checkliste" property (components/checklist-input.tsx); the
// server takes the same sizes (lib/database-operations.ts).
export type ChecklistItem = { text: string; done: boolean };
export const CHECKLIST_ITEMS_MAX = 100;
export const CHECKLIST_TEXT_MAX = 500;

export const checklistItems = (value: unknown): ChecklistItem[] => (Array.isArray(value) ? (value as ChecklistItem[]) : []);

export const withItemAdded = (items: ChecklistItem[], text: string): ChecklistItem[] => (text.trim() ? [...items, { text: text.trim(), done: false }] : items);

export const withItemRemoved = (items: ChecklistItem[], index: number): ChecklistItem[] => items.filter((_, i) => i !== index);

// An item emptied is one removed; the same list when nothing changed.
export function withItemRenamed(items: ChecklistItem[], index: number, text: string): ChecklistItem[] {
  const next = text.trim();
  if (!items[index] || next === items[index].text) return items;
  return next ? items.map((item, i) => (i === index ? { ...item, text: next } : item)) : withItemRemoved(items, index);
}
