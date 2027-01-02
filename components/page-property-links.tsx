"use client";
// Relations and rollups among a page's properties (#1972), loaded once a
// page or the property dialog has one: the linked records as chips that open
// them as a relation cell does, the picker of databases
// (components/cell-input.tsx) in a dialog, a rollup's result, and what the
// dialog of a definition asks for (which database, which calculation).
import { useContext, useEffect, useState } from "react";
import { PencilSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { CellInput } from "./cell-input";
import { DatabaseLabelsContext, DatabaseOptions, useDatabaseGroups } from "./database-picker";
import { LoadState } from "./load-state";
import { RelatedRecord } from "./related-record";
import { useRelatedRecord } from "./use-related-record";
import { RollupValue } from "./rollup-value";
import { Select } from "./select";
import { Modal, PageIcon, api } from "./ui";
import { linkedTitle } from "@/lib/cell-label";
import { pageLocationHash } from "@/lib/page-location";
import { contextOf, type LinkConfig, type PageMeta, type PagePropertyDef } from "@/lib/page-properties";
import { plainClick } from "@/lib/related-record";
import { aggregateNames, allowedAggregates } from "@/lib/rollups";
import type { AiStatus } from "@/lib/ai/features";
import type { Field, Page, Row, User } from "@/lib/types";

// What the linked record's own dialog needs of the app around the page.
// Without it a chip goes to the record in its database.
export type RecordHost = { userId: string; pages: Page[]; ai?: AiStatus; onChanged: () => Promise<unknown>; onError: (message: string) => void };

type Target = { fields: Field[]; rows: Row[]; related?: Record<string, Row[]>; relatedSchemas?: Record<string, Field[]> };
// The records and properties of a relation's database, as the person reads them.
function useTarget(workspaceId: string, databaseId: string | undefined) {
  const [state, setState] = useState<{ id?: string; target?: Target; error?: unknown }>({}),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!databaseId) return;
    let live = true;
    setState({ id: databaseId });
    api<Target>("/api/command", { action: "property.target", workspaceId, databaseId }).then(
      (target) => live && setState({ id: databaseId, target }),
      (error) => live && setState({ id: databaseId, error }),
    );
    return () => {
      live = false;
    };
  }, [workspaceId, databaseId, attempt]);
  const now = state.id === databaseId ? state : {};
  return { target: now.target, error: now.error, retry: () => setAttempt((n) => n + 1) };
}

const ids = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);

export function LinkedValue({
  def,
  defs,
  value,
  meta,
  members,
  editable,
  workspaceId,
  records,
  onChange,
}: {
  def: PagePropertyDef;
  defs: PagePropertyDef[];
  value: unknown;
  meta: PageMeta;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  workspaceId: string;
  records?: RecordHost;
  onChange: (value: unknown) => Promise<unknown>;
}) {
  const t = useT();
  const [choosing, setChoosing] = useState(false);
  const related = useRelatedRecord();
  if (def.type === "rollup")
    return (
      <span className="page-property-value">
        <RollupValue field={def} value={value} names={{ fields: defs, members: members as User[], related: meta.related ?? {}, schemas: meta.relatedSchemas }} />
      </span>
    );
  const database = def.relationPage ?? "";
  const linked = ids(value);
  return (
    <div className="page-property-links">
      {linked.map((rid) => {
        const record = meta.related?.[database]?.find((r) => r.id === rid);
        return record ? (
          <a
            key={rid}
            className="relation-chip"
            href={pageLocationHash({ pageId: database, rowId: rid })}
            onClick={(e) => {
              if (!records || !plainClick(e)) return;
              e.preventDefault();
              related.open({ pageId: database, rowId: rid }, e.currentTarget);
            }}
          >
            {record.icon && <PageIcon name={record.icon} size={14} className="relation-icon" />}
            {linkedTitle(record, database, { related: meta.related, schemas: meta.relatedSchemas, members }) || t("Ohne Titel", "Untitled")}
          </a>
        ) : (
          <span key={rid} className="relation-chip muted">
            {t("Nicht verfügbar", "Not available")}
          </span>
        );
      })}
      {editable ? (
        <button type="button" className="page-property-link-edit" aria-label={t(`${def.name}: Einträge wählen`, `${def.name}: choose records`)} onClick={() => setChoosing(true)}>
          {linked.length ? <PencilSimple size={14} aria-hidden /> : <span className="muted">{t("Leer", "Empty")}</span>}
        </button>
      ) : (
        !linked.length && <span className="muted">{t("Leer", "Empty")}</span>
      )}
      {choosing && (
        <Modal open title={def.name} onClose={() => setChoosing(false)}>
          <RecordChoice workspaceId={workspaceId} name={def.name} databaseId={database} value={value} members={members} onChange={onChange} />
          <div className="modal-actions">
            <button type="button" className="button primary" onClick={() => setChoosing(false)}>
              {t("Fertig", "Done")}
            </button>
          </div>
        </Modal>
      )}
      {related.target && records && (
        <RelatedRecord
          target={related.target}
          onClose={related.close}
          onOpenInDatabase={related.openInDatabase}
          onChanged={records.onChanged}
          onError={records.onError}
          userId={records.userId}
          members={members as User[]}
          pages={records.pages}
          ai={records.ai}
        />
      )}
    </div>
  );
}

// The picker of a relation's records; also in the "New page" dialog for a
// template's value (`draft`: nothing is saved yet).
export function RecordChoice({
  workspaceId,
  name,
  databaseId,
  value,
  members,
  onChange,
  draft,
}: {
  workspaceId: string;
  name: string;
  databaseId: string;
  value: unknown;
  // For the names of records titled by a person.
  members: Pick<User, "id" | "name">[];
  onChange: (value: unknown) => unknown;
  draft?: boolean;
}) {
  const { target, error, retry } = useTarget(workspaceId, databaseId);
  const t = useT();
  if (!target)
    return (
      <LoadState error={error ?? null} onRetry={retry}>
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      </LoadState>
    );
  return (
    <CellInput
      field={{ id: databaseId, name, type: "relation", relationPage: databaseId }}
      value={ids(value)}
      members={members as User[]}
      related={{ ...target.related, [databaseId]: target.rows }}
      schemas={{ ...target.relatedSchemas, [databaseId]: target.fields }}
      commit={draft ? "change" : undefined}
      onChange={async (next) => onChange(ids(next).length ? next : null)}
    />
  );
}

// The part of the property dialog for a relation (its database) and a
// rollup (relation, property, calculation), with the words of a database's
// property menu.
export function LinkSettings({
  type,
  config,
  onConfig,
  workspaceId,
  defs,
  spaceId,
}: {
  type: "relation" | "rollup";
  config: LinkConfig;
  onConfig: (config: LinkConfig) => void;
  workspaceId: string;
  // The definitions a rollup's relation may come from: those of its scope.
  defs: PagePropertyDef[];
  spaceId: string | null;
}) {
  const t = useT();
  const { pages } = useContext(DatabaseLabelsContext);
  const groups = useDatabaseGroups(pages.filter((p) => p.kind === "database"));
  const relations = contextOf(defs, spaceId).filter((d) => d.type === "relation");
  const relation = type === "rollup" ? relations.find((d) => d.id === config.relationField) : undefined;
  const { target, error } = useTarget(workspaceId, relation?.relationPage);
  if (type === "relation")
    return (
      <>
        <label>
          <span>{t("Verknüpfte Datenbank", "Linked database")}</span>
          <Select aria-label={t("Verknüpfte Datenbank", "Linked database")} required value={config.relationPage ?? ""} onChange={(e) => onConfig({ ...config, relationPage: e.target.value })}>
            <option value="">{t("Auswählen …", "Select …")}</option>
            <DatabaseOptions groups={groups} selected={config.relationPage} />
          </Select>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={!!config.showWithSubPages} disabled={!config.relationPage} onChange={(e) => onConfig({ ...config, showWithSubPages: e.target.checked })} />
          <span>
            {t("Bei den Unterseiten zeigen", "Show with the sub-pages")}
            <small className="muted">{t("Die verknüpften Einträge stehen dann auch unter den Unterseiten der Seite.", "The linked records are then also listed below the page's sub-pages.")}</small>
          </span>
        </label>
      </>
    );
  if (!relations.length)
    return (
      <p className="muted" role="note">
        {t("Ein Rollup rechnet über eine Relation. Erstelle zuerst eine Eigenschaft vom Typ Relation.", "A rollup calculates over a relation. Add a property of the type Relation first.")}
      </p>
    );
  const fields = target?.fields ?? [];
  const property = fields.find((f) => f.id === config.rollupField);
  return (
    <>
      <label>
        <span>{t("Relation", "Relation")}</span>
        <Select aria-label={t("Rollup-Relation", "Rollup relation")} required value={config.relationField ?? ""} onChange={(e) => onConfig({ relationField: e.target.value, aggregate: "count" })}>
          <option value="">{t("Auswählen …", "Select …")}</option>
          {relations.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </label>
      <label>
        <span>{t("Eigenschaft", "Property")}</span>
        <Select
          aria-label={t("Rollup-Eigenschaft", "Rollup property")}
          value={config.rollupField ?? ""}
          disabled={!relation}
          onChange={(e) => onConfig({ relationField: config.relationField, ...(e.target.value ? { rollupField: e.target.value } : {}), aggregate: "count" })}
        >
          <option value="">{t("Nur verknüpfte Einträge zählen", "Only count linked records")}</option>
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        {!!error && <small>{t("Die verknüpfte Datenbank ist nicht zugänglich.", "The linked database is not accessible.")}</small>}
      </label>
      <label>
        <span>{t("Berechnung", "Calculation")}</span>
        <Select aria-label={t("Rollup-Berechnung", "Rollup calculation")} value={config.aggregate ?? "count"} disabled={!relation} onChange={(e) => onConfig({ ...config, aggregate: e.target.value as LinkConfig["aggregate"] })}>
          {allowedAggregates(property).map((a) => (
            <option key={a} value={a}>
              {t(aggregateNames[a])}
            </option>
          ))}
        </Select>
      </label>
    </>
  );
}
