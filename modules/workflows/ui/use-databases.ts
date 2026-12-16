"use client";
// Properties, record templates and records of the databases a workflow
// names, loaded once per database while the editor is open (GET
// /api/pages/{id}); the pickers of the side panel and the names of the
// placeholders come from them.
import { useCallback, useMemo, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { isConfigText } from "@/modules/workflows/node-schema";
import { api, reportError } from "@/modules/ui/ui/ui";
import type { Field, Row } from "@/modules/shared/types";
import type { WorkflowGraph } from "@/modules/workflows/graph";

export type DatabaseInfo = { fields: Field[]; templates: { id: string; name: string }[]; rows: { id: string; title: string }[]; views: { id: string; name: string }[] };
const cache = new Map<string, Promise<DatabaseInfo | null>>();

function load(pageId: string) {
  let p = cache.get(pageId);
  if (!p) {
    p = api<{ database?: { fields: Field[]; views?: { id: string; name: string }[] }; rows?: Pick<Row, "id" | "cells">[]; rowTemplates?: { id: string; name: string }[] }>(`/api/pages/${pageId}`)
      .then((d) => {
        if (!d.database) return null;
        const title = d.database.fields[0]?.id || "title";
        return {
          fields: d.database.fields,
          templates: (d.rowTemplates || []).map((x) => ({ id: x.id, name: x.name })),
          rows: (d.rows || []).slice(0, 500).map((r) => ({ id: r.id, title: String(r.cells[title] ?? "") })),
          views: (d.database.views || []).map((v) => ({ id: v.id, name: v.name })),
        };
      })
      .catch(() => {
        cache.delete(pageId);
        return null;
      });
    cache.set(pageId, p);
  }
  return p;
}

export function databasesOf(graph: WorkflowGraph) {
  const ids = new Set<string>();
  for (const n of graph.nodes) if (isConfigText(n.config.database) && n.config.database) ids.add(n.config.database);
  return [...ids].sort();
}

export function useDatabases(ids: string[]) {
  const [info, setInfo] = useState<Map<string, DatabaseInfo>>(new Map());
  const [requested, setRequested] = useState(ids);
  if (ids.length !== requested.length || ids.some((id, i) => id !== requested[i])) setRequested(ids);
  // Requests are shared across editors. Cancel only this consumer's subscription.
  const loadAll = useCallback(() => Promise.all(requested.map(async (id) => [id, await load(id)] as const)), [requested]);
  useAbortableTask(loadAll, {
    onSuccess: (pairs) => {
      setInfo((before) => {
        const next = new Map(before);
        for (const [id, d] of pairs) if (d) next.set(id, d);
        return next;
      });
    },
    onError: reportError,
  });
  const fields = useMemo(() => new Map([...info].map(([id, d]) => [id, d.fields])), [info]);
  return { info, fields };
}
