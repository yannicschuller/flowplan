// The people a document task is given to (#998): the attribute `assignees`
// of a task item (data-assignees in the HTML), shown as avatars next to the
// due date (modules/editor-kit/task-due-plugin.ts) instead of a name in the text. Picking a
// person with "@" in a task line (modules/screens/ui/editor.tsx) and giving a task
// to someone from My tasks, quick capture or a workflow (modules/tasks/doc-tasks.ts,
// modules/tasks/task-append.ts) set it. A mention written in the task's line still
// counts as before (modules/tasks/doc-tasks.ts lineOf) – existing tasks keep theirs.
//
// Stored as a short JSON text, like the reactions of a block: a list of
// { id, name } – the name as it was when the person was picked, like a
// mention's label, so Markdown and exports can name them without the
// member list. Client-safe and small (it runs in the editor bundle).
import { z } from "zod";

export type TaskAssignee = { id: string; name: string };

export const TASK_ASSIGNEES_MAX = 20;
const NAME_MAX = 200;
const ID = /^[\w-]{1,64}$/;

// Only well-formed values survive: up to 20 people, each once.
const assigneeText = z.string();
const assigneeList = z.transform((raw): unknown[] => {
  if (Array.isArray(raw)) return raw;
  const text = assigneeText.safeParse(raw);
  if (!text.success || !text.data || text.data.length > 20_000) return [];
  try {
    const list: unknown = JSON.parse(text.data);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
});
export function parseTaskAssignees(raw: z.input<typeof assigneeList>): TaskAssignee[] {
  const out: TaskAssignee[] = [];
  for (const entry of assigneeList.parse(raw)) {
    if (!(z.util.isObject(entry) || Array.isArray(entry)) || !("id" in entry)) continue;
    const id = assigneeText.safeParse(entry.id).data?.toLowerCase() ?? "";
    if (!ID.test(id) || out.some((p) => p.id === id)) continue;
    const name = assigneeText.safeParse("name" in entry ? entry.name : undefined).data?.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) ?? "";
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
export function withTaskAssignee(raw: z.input<typeof assigneeList>, person: TaskAssignee): string | null {
  const list = parseTaskAssignees(raw);
  return list.some((p) => p.id === person.id.toLowerCase()) ? taskAssigneesValue(list) : taskAssigneesValue([...list, person]);
}
// Without one person.
export function withoutTaskAssignee(raw: z.input<typeof assigneeList>, id: string): string | null {
  return taskAssigneesValue(parseTaskAssignees(raw).filter((p) => p.id !== id.toLowerCase()));
}
// "@Anna @Ben" – how exports name them after a task's text ("" for nobody).
export const taskAssigneesText = (raw: z.input<typeof assigneeList>) =>
  parseTaskAssignees(raw)
    .map((p) => `@${p.name || "?"}`)
    .join(" ");
