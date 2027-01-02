"use client";
// Properties, record templates and records of the databases a workflow
// names, loaded when the editor opens and when they change (GET
// /api/pages/{id}); the pickers of the side panel and the names of the
// placeholders come from them.
import { useEffect, useMemo, useState } from "react";
import { api } from "../ui";
import { pageTitles, type DatabasePage } from "@/lib/cell-label";
import type { Field } from "@/lib/types";
import type { WorkflowGraph } from "@/lib/workflows/graph";

export type DatabaseInfo = { fields: Field[]; templates: { id: string; name: string }[]; rows: { id: string; cells: Record<string, unknown> }[]; names: ReturnType<typeof pageTitles>; views: { id: string; name: string }[] };
// What was read last shows at once; it is read again whenever an editor
// opens and when the database changes meanwhile (#1827).
const known = new Map<string, DatabaseInfo>();
const reading = new Map<string, Promise<void>>();

type Answer = Pick<DatabasePage, "related" | "relatedSchemas"> & { database?: { fields: Field[]; views?: { id: string; name: string }[] }; rows?: { id: string; cells: Record<string, unknown> }[]; rowTemplates?: { id: string; name: string }[] };
// `again`: also when a read is under way, whose answer may be older than
// the change. Only the newest read counts.
function read(pageId: string, again = false) {
  const running = reading.get(pageId);
  if (running && !again) return running;
  const own: Promise<void> = api<Answer>(`/api/pages/${pageId}?rows=slim`)
    .then((d) => {
      if (reading.get(pageId) !== own) return reading.get(pageId);
      if (!d.database) return void known.delete(pageId);
      // Of a record only its title is kept: the picker names it.
      const title = d.database.fields[0]?.id || "title";
      const rows = (d.rows || []).slice(0, 500).map((r) => ({ id: r.id, cells: { [title]: r.cells[title] } }));
      const linked = d.database.fields[0]?.type === "relation";
      known.set(pageId, {
        fields: d.database.fields,
        templates: (d.rowTemplates || []).map((x) => ({ id: x.id, name: x.name })),
        rows,
        names: pageTitles(pageId, { database: d.database, rows, ...(linked ? { related: d.related, relatedSchemas: d.relatedSchemas } : {}) }),
        views: (d.database.views || []).map((v) => ({ id: v.id, name: v.name })),
      });
    })
    // Without an answer what is known stays.
    .catch(() => undefined)
    .finally(() => {
      if (reading.get(pageId) === own) reading.delete(pageId);
    });
  reading.set(pageId, own);
  return own;
}

export function databasesOf(graph: WorkflowGraph) {
  const ids = new Set<string>();
  for (const n of graph.nodes) if (typeof n.config.database === "string" && n.config.database) ids.add(n.config.database);
  return [...ids].sort();
}

const infoOf = (ids: string[]) => new Map(ids.flatMap((id) => (known.has(id) ? [[id, known.get(id)!] as const] : [])));

export function useDatabases(ids: string[]) {
  const [info, setInfo] = useState<Map<string, DatabaseInfo>>(() => infoOf(ids));
  const key = ids.join(",");
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      if (live) setInfo(infoOf(ids));
    };
    void Promise.all(ids.map((id) => read(id))).then(show);
    // A property added or removed in another tab or by somebody else. No
    // pages named: any may have changed (after a lost connection).
    const changed = (event: Event) => {
      const pages = (event as CustomEvent<string[]>).detail;
      const stale = ids.filter((id) => !pages?.length || pages.includes(id));
      if (!stale.length) return;
      clearTimeout(timer);
      timer = setTimeout(() => void Promise.all(ids.map((id) => read(id, true))).then(show), 500);
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("flowplan:workspace-changed", changed);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const fields = useMemo(() => new Map([...info].map(([id, d]) => [id, d.fields])), [info]);
  return { info, fields };
}
