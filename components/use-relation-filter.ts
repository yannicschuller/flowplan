"use client";
// The filter of a relation's picker while it is open (#1694): its conditions
// – kept nowhere else – and the records that match them, asked of the server
// (lib/relation-matching.ts), since the browser only has the linked records'
// titles.
import { useEffect, useState, type ComponentType, type RefObject } from "react";
import { api } from "./ui";
import { EMPTY_PERSONAL, readyPersonal } from "@/lib/personal-filters";
import type { MatchingAnswer } from "@/lib/relation-matching-schema";
import type { Field, FilterGroup, User } from "@/lib/types";

// What a picker filters by: the linked database, its properties (those the
// person sees, lib/relation-matching-schema.ts relationFilterFields()) and
// the bar with the controls (components/relation-filter-bar.tsx) – handed in
// by the database view, so forms, which have no filter, do not load it.
export type RelationFilterSource = { pageId: string; fields: Field[]; Bar: ComponentType<RelationFilterBarProps> };
export type RelationFilterBarProps = {
  // The relation's name, for the controls' names.
  name: string;
  source: RelationFilterSource;
  group: FilterGroup;
  onChange: (group: FilterGroup) => void;
  members: Pick<User, "id" | "name">[];
  error: string;
  onRetry: () => void;
  // The picker's search: takes the focus when a condition is done.
  search: RefObject<HTMLInputElement | null>;
};

const PAUSE = 250;
type Result = { within: ReadonlySet<string> | null; error: string };
const NONE: Result = { within: null, error: "" };

// `records`: how many the linked database has – one more or less asks again.
export function useRelationFilter(source: RelationFilterSource | undefined, records: number) {
  const [group, setGroup] = useState<FilterGroup>(EMPTY_PERSONAL);
  const [result, setResult] = useState(NONE);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Conditions still being filled in do not limit the list yet.
  const ready = readyPersonal(group);
  const key = ready.rules.length ? JSON.stringify(ready) : "";
  const pageId = source?.pageId;
  useEffect(() => {
    if (!key || !pageId) {
      setResult(NONE);
      setLoading(false);
      return;
    }
    // The last answer stays until the new one is there.
    const request = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      let next: Result;
      try {
        const { ids } = await api<MatchingAnswer>(`/api/pages/${pageId}/matching`, { filter: JSON.parse(key) }, {}, request.signal);
        next = { within: new Set(ids), error: "" };
      } catch (e) {
        next = { within: null, error: (e as Error).message };
      }
      if (request.signal.aborted) return;
      setResult(next);
      setLoading(false);
    }, PAUSE);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [key, pageId, records, attempt]);
  // Without conditions at once, not only after the effect.
  return { group, setGroup, loading: !!key && loading, ...(key ? result : NONE), retry: () => setAttempt((n) => n + 1) };
}
