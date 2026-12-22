// Live meeting notes beside the room (docs/specs/displays.md §9): tasks and
// decisions first, then the agenda with the notes, page by page.
import type { Block, ListItem } from "../../types";
import { flow } from "./blocks";
import { dayMonth, say } from "./clock";
import type { Notes, View } from "./model";
import { live } from "./media";

export const hasNotes = (notes: Notes | null): notes is Notes => !!notes && !!(notes.agenda.length || notes.tasks.length || notes.decisions.length || notes.summary.length);

export function notesView(notes: Notes): View {
  const heading = (text: string): Block => ({ type: "heading", level: 3, spans: [{ text }] });
  const list = (items: ListItem[]): Block => ({ type: "list", ordered: false, items });
  const all: Block[] = [];
  if (notes.tasks.length)
    all.push(
      heading(say("tasks")),
      list(
        notes.tasks.map((task) => {
          const more = [task.person, task.due && dayMonth(task.due)].filter(Boolean).join(" · ");
          return { spans: [{ text: task.text }, ...(more ? [{ text: ` · ${more}`, color: "gray" as const }] : [])], depth: 0, checked: task.done };
        }),
      ),
    );
  if (notes.decisions.length) all.push(heading(say("decisions")), list(notes.decisions.map(({ text }) => ({ spans: [{ text }], depth: 0 }))));
  if (notes.agenda.length) all.push(heading(say("notes")), ...notes.agenda);
  if (notes.summary.length) all.push(heading(say("summary")), ...notes.summary);
  return live(() => flow(all));
}
