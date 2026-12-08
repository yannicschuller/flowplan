// The people a document task is given to (#998): the attribute `assignees`
// of a task item (data-assignees in the HTML), shown as avatars next to the
// due date (lib/task-due-plugin.ts) instead of a name in the text. Picking a
// person with "@" in a task line (components/editor.tsx) and giving a task
// to someone from My tasks, quick capture or a workflow (lib/doc-tasks.ts,
// lib/task-append.ts) set it. A mention written in the task's line still
// counts as before (lib/doc-tasks.ts lineOf) – existing tasks keep theirs.
//
// Stored as a short JSON text, like the reactions of a block: a list of
// { id, name } – the name as it was when the person was picked, like a
// mention's label, so Markdown and exports can name them without the
// member list. Client-safe and small (it runs in the editor bundle).
export type TaskAssignee = { id: string; name: string };

export const TASK_ASSIGNEES_MAX = 20;
const NAME_MAX = 200;
const ID = /^[\w-]{1,64}$/;

// Only well-formed values survive: up to 20 people, each once.
export function parseTaskAssignees(raw: unknown): TaskAssignee[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw || raw.length > 20_000) return [];
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: TaskAssignee[] = [];
  for (const entry of value) {
    const id = typeof entry?.id === "string" ? entry.id.toLowerCase() : "";
    if (!ID.test(id) || out.some((p) => p.id === id)) continue;
    const name = typeof entry?.name === "string" ? entry.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
    out.push({ id, name });
    if (out.length >= TASK_ASSIGNEES_MAX) break;
  }
  return out;
}
// The attribute's value for a list (null for nobody).
export function taskAssigneesValue(list: readonly TaskAssignee[] | null | undefined): string | null {
  const clean = parseTaskAssignees(list ? [...list] : []);
  return clean.length ? JSON.stringify(clean) : null;
}
// One more person (at the end; a person already there stays where they are).
export function withTaskAssignee(raw: unknown, person: TaskAssignee): string | null {
  const list = parseTaskAssignees(raw);
  return list.some((p) => p.id === person.id.toLowerCase()) ? taskAssigneesValue(list) : taskAssigneesValue([...list, person]);
}
// Without one person.
export function withoutTaskAssignee(raw: unknown, id: string): string | null {
  return taskAssigneesValue(parseTaskAssignees(raw).filter((p) => p.id !== id.toLowerCase()));
}
// "@Anna @Ben" – how exports name them after a task's text ("" for nobody).
export const taskAssigneesText = (raw: unknown) =>
  parseTaskAssignees(raw)
    .map((p) => `@${p.name || "?"}`)
    .join(" ");
