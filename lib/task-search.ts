// Searching "Meine Aufgaben" (#865, components/my-tasks.tsx): the search
// field above the list and the board, and the open tasks like the one being
// typed into "Aufgabe hinzufügen …". Case and accents do not count
// ("uber" finds "Über", "cafe" finds "Café").
import { fold } from "./aliases";

// The words of a search: folded, without the shorthand of a new task
// (@person, #tag, !priority) and words of one letter.
export function searchWords(text: string): string[] {
  return fold(text)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !/^[@#!]/.test(w));
}

// Whether a task matches the search field: every word of the search is in
// its title or in the name of its page or database (`texts`). An empty
// search matches everything.
export function matchesSearch(search: string, texts: (string | null | undefined)[]): boolean {
  const words = fold(search).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = fold(texts.filter(Boolean).join(" "));
  return words.every((w) => haystack.includes(w));
}

// The open tasks like the one being typed (at most `limit`, from 2
// letters): those with every word of it in their title – with three words
// or more one may be missing (the new one often adds a date or a detail).
// The best matches first, otherwise in the order given (by due date).
export function similarTasks<T>(draft: string, items: T[], title: (item: T) => string, limit = 5): T[] {
  if (fold(draft).trim().length < 2) return [];
  const words = searchWords(draft);
  if (!words.length) return [];
  const need = words.length >= 3 ? words.length - 1 : words.length;
  return items
    .map((item, index) => {
      const text = fold(title(item));
      return { item, index, hits: words.filter((w) => text.includes(w)).length };
    })
    .filter((m) => m.hits >= need)
    .sort((a, b) => b.hits - a.hits || a.index - b.index)
    .slice(0, limit)
    .map((m) => m.item);
}
