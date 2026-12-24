"use client";
// The filter of a relation's picker while it is open (#1694): its conditions
// – at first those of the property's settings (#1709), changes are kept
// nowhere – and the records that match them, asked of the server
// (modules/databases/relation-matching.ts), since the browser only has the linked records'
// titles.
import { useCallback, useState, type ComponentType, type RefObject } from "react";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { waitForInput } from "@/modules/ui/ui/query-boundary";
import { EMPTY_PERSONAL, readyPersonal } from "@/modules/database-model/personal-filters";
import type { MatchingAnswer } from "@/modules/database-model/relation-matching-schema";
import type { Field, FilterGroup, User } from "@/modules/shared/types";

// What a picker filters by: the linked database, its properties (those the
// person sees, modules/database-model/relation-matching-schema.ts relationFilterFields()) and
// the bar with the controls (modules/databases/ui/relation-filter-bar.tsx) – handed in
// by the database view, so forms, which have no filter, do not load it.
// `initial`: the conditions it opens with (modules/database-model/relation-default-filter.ts).
export type RelationFilterSource = { pageId: string; fields: Field[]; Bar: ComponentType<RelationFilterBarProps>; initial?: FilterGroup };
export type RelationFilterBarProps = {
  // The relation's name, for the controls' names.
  name: string;
  source: Pick<RelationFilterSource, "pageId" | "fields">;
  group: FilterGroup;
  onChange: (group: FilterGroup) => void;
  members: Pick<User, "id" | "name">[];
  error?: string;
  onRetry?: () => void;
  // The picker's search: takes the focus when a condition is done.
  search?: RefObject<HTMLInputElement | null>;
};

const PAUSE = 250;
type Result = { within: ReadonlySet<string> | null; error: string };
const NONE: Result = { within: null, error: "" };

// `records`: how many the linked database has – one more or less asks again.
export function useRelationFilter(source: RelationFilterSource | undefined, records: number) {
  // Null until the person changes something.
  const [changed, setGroup] = useState<FilterGroup | null>(null);
  const group = changed ?? source?.initial ?? EMPTY_PERSONAL;
  const [result, setResult] = useState(NONE);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Whether the server has answered (or refused) once.
  const [answered, setAnswered] = useState(false);
  // Conditions still being filled in do not limit the list yet.
  const ready = readyPersonal(group);
  const key = ready.rules.length ? JSON.stringify(ready) : "";
  const pageId = source?.pageId;
  const untouched = changed === null;
  // Only shortens the pause: nobody is typing yet when the picker opens with
  // conditions.
  const pause = useLiveRef(untouched ? 0 : PAUSE);
  const match = useCallback(
    async (signal: AbortSignal) => {
      if (!key || !pageId) return null;
      await waitForInput(signal, pause.current ?? PAUSE);
      const { ids } = await api<MatchingAnswer>(`/api/pages/${pageId}/matching`, { filter: JSON.parse(key) }, {}, signal);
      return new Set(ids);
    },
    [key, pageId, pause],
  );
  const answer = (next: Result) => {
    setResult(next);
    setAnswered(true);
    setLoading(false);
  };
  useAbortableTask(match, {
    reload: attempt,
    revision: String(records),
    // The last answer stays until the new one is there.
    onStart: () => {
      const asks = !!key && !!pageId;
      if (!asks) setResult(NONE);
      setLoading(asks);
    },
    onSuccess: (within) => {
      if (within) answer({ within, error: "" });
    },
    onError: (error) => answer({ within: null, error: error.message }),
  });
  // The picker opened with conditions whose records are not known yet: the
  // list waits instead of showing every record for a moment.
  const opening = untouched && !!key && !!pageId && !answered;
  // Without conditions at once, not only after the effect.
  return { group, setGroup, opening, loading: opening || (!!key && loading), ...(key ? result : NONE), retry: () => setAttempt((n) => n + 1) };
}
