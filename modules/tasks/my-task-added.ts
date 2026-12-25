// The task just written with "Aufgabe hinzufügen" in the list that loaded
// after it (modules/tasks/ui/my-tasks.tsx): the server says the page, not the
// task's place in it. It is the one whose text the page did not have as
// often before – the last of them, as new tasks go to the end.
type Listed = { pageId: string; rowId: string | null; index: number; text: string };

const place = (task: Listed) => `${task.pageId}\n${task.rowId ?? ""}\n${task.text}`;

export function countTasks(tasks: readonly Listed[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const task of tasks) out.set(place(task), (out.get(place(task)) ?? 0) + 1);
  return out;
}

export function addedTask<T extends Listed>(before: ReadonlyMap<string, number>, now: readonly T[], pageId: string): T | null {
  const counts = countTasks(now);
  let found: T | null = null;
  for (const task of now) {
    if (task.pageId !== pageId || (counts.get(place(task)) ?? 0) <= (before.get(place(task)) ?? 0)) continue;
    if (!found || task.index > found.index) found = task;
  }
  return found;
}
