// The people of the mention dialog (components/mention-picker.tsx) for a
// search: by name. In a task's line (#997) the person writing comes first –
// a task is most often one's own.
export function mentionPeople<T extends { id: string; name: string }>(members: readonly T[], term: string, selfFirst?: string | null): T[] {
  const wanted = term.trim().toLowerCase();
  const found = members.filter((u) => !wanted || u.name.toLowerCase().includes(wanted));
  return selfFirst ? [...found.filter((u) => u.id === selfFirst), ...found.filter((u) => u.id !== selfFirst)] : found;
}
