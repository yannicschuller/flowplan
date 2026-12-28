"use client";
// Properties, record templates and records of the databases a workflow
// names, loaded when the editor opens and when they change (GET
// /api/pages/{id}); the pickers of the side panel and the names of the
// placeholders come from them.
import { useCallback, useMemo, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useWorkspaceChanges } from "@/modules/ui/ui/use-workspace-changes";
import { isConfigText } from "@/modules/workflows/node-schema";
import { api, reportError } from "@/modules/ui/ui/ui";
import type { Field, Row } from "@/modules/shared/types";
import type { WorkflowGraph } from "@/modules/workflows/graph";

export type DatabaseInfo = { fields: Field[]; templates: { id: string; name: string }[]; rows: { id: string; title: string }[]; views: { id: string; name: string }[] };
// What was read last shows at once; it is read again whenever an editor
// opens and when the database changes meanwhile (#1827).
const known = new Map<string, DatabaseInfo>();
const reading = new Map<string, Promise<void>>();

type Answer = { database?: { fields: Field[]; views?: { id: string; name: string }[] }; rows?: Pick<Row, "id" | "cells">[]; rowTemplates?: { id: string; name: string }[] };
// `again`: also when a read is under way, whose answer may be older than
// the change. Only the newest read counts.
function read(pageId: string, again: boolean) {
  const running = reading.get(pageId);
  if (running && !again) return running;
  const own: Promise<void> = api<Answer>(`/api/pages/${pageId}`)
    .then((d) => {
      if (reading.get(pageId) !== own) return reading.get(pageId);
      if (!d.database) {
        known.delete(pageId);
        return;
      }
      const title = d.database.fields[0]?.id || "title";
      known.set(pageId, {
        fields: d.database.fields,
        templates: (d.rowTemplates || []).map((x) => ({ id: x.id, name: x.name })),
        rows: (d.rows || []).slice(0, 500).map((r) => ({ id: r.id, title: String(r.cells[title] ?? "") })),
        views: (d.database.views || []).map((v) => ({ id: v.id, name: v.name })),
      });
    })
    // Without an answer what is known stays.
    .catch(console.error)
    .finally(() => {
      if (reading.get(pageId) === own) reading.delete(pageId);
    });
  reading.set(pageId, own);
  return own;
}

export function databasesOf(graph: WorkflowGraph) {
  const ids = new Set<string>();
  for (const n of graph.nodes) if (isConfigText(n.config.database) && n.config.database) ids.add(n.config.database);
  return [...ids].sort();
}

function infoOf(ids: string[]) {
  const info = new Map<string, DatabaseInfo>();
  for (const id of ids) {
    const d = known.get(id);
    if (d) info.set(id, d);
  }
  return info;
}

export function useDatabases(ids: string[]) {
  const [info, setInfo] = useState(() => infoOf(ids));
  const [requested, setRequested] = useState(ids);
  if (ids.length !== requested.length || ids.some((id, i) => id !== requested[i])) setRequested(ids);
  // A property added or removed in another tab or by somebody else.
  const [changes, setChanges] = useState(0);
  useWorkspaceChanges(() => setChanges((n) => n + 1), requested, requested.length > 0);
  // Requests are shared across editors. Cancel only this consumer's subscription.
  const loadAll = useCallback(async (_signal: AbortSignal, reload: number) => {
    await Promise.all(requested.map((id) => read(id, reload > 0)));
    return infoOf(requested);
  }, [requested]);
  useAbortableTask(loadAll, { reload: changes, onSuccess: setInfo, onError: reportError });
  const fields = useMemo(() => new Map([...info].map(([id, d]) => [id, d.fields])), [info]);
  return { info, fields };
}
