import { useSyncExternalStore } from "react";
import { foldedGroupsOf, withGroupFolded, type FoldableGroup } from "@/modules/shared/my-tasks-folded";
import { optimistic } from "./optimistic";

// The folded due groups of My tasks (#961, modules/shared/my-tasks-folded.ts) in the
// browser: set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) and by
// folding a group. A fold shows at once; the server keeps it (command
// `tasks.folded`) and a refusal puts the groups back as they were.
const listeners = new Set<() => void>();
const NONE: readonly FoldableGroup[] = [];
let current: readonly FoldableGroup[] = NONE;
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function foldedGroups(): readonly FoldableGroup[] {
  return current;
}
export function setFoldedGroupsLocal(value: Parameters<typeof foldedGroupsOf>[0]) {
  const next = foldedGroupsOf(value);
  if (same(next, current)) return;
  current = next.length ? next : NONE;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useFoldedGroups(): readonly FoldableGroup[] {
  return useSyncExternalStore(subscribe, foldedGroups, () => NONE);
}

// Folds or unfolds one group: at once here, then on the server. `send`
// posts the command (modules/ui/ui/ui.tsx api in the app); `onError` gets the
// server's message after the rollback.
export async function foldGroup<Result>(
  name: FoldableGroup,
  folded: boolean,
  send: (body: { action: "tasks.folded"; folded: FoldableGroup[] }) => Promise<Result>,
  onError?: (cause: unknown) => void,
) {
  const before = current;
  const next = withGroupFolded(before, name, folded);
  return optimistic({
    key: "my-tasks-folded",
    apply: () => setFoldedGroupsLocal(next),
    commit: () => send({ action: "tasks.folded", folded: next }),
    // Only this group goes back – a group folded meanwhile stays as it is.
    rollback: () => setFoldedGroupsLocal(withGroupFolded(current, name, before.includes(name))),
    onError,
  });
}
