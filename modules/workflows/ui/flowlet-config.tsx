"use client";
// The settings of the workflow nodes about Flowlets (#1318): "Flowlet
// action" (the Flowlet, its action, the database and the properties it
// writes, the record to change, the inputs with placeholders) and "Flowlet
// event" (the Flowlet, its event, where). What they offer comes from the
// active versions' manifests (GET /api/workflows/{id}/resources).
import { useCallback, useId } from "react";
import { z } from "zod";
import { Warning } from "@phosphor-icons/react";
import { Select } from "@/modules/ui/ui/select";
import { COMPATIBLE_FIELDS } from "@/modules/shared/flowlet-manifest";
import type { FlowletPowers } from "@/modules/flowlets/flowlet-actions";
import { DatabaseSelect, FieldSelect, Labeled, ScopeEditor, useResources, type FormContext } from "./config-form";
import { TemplateInput } from "./template-input";
import { useStableT } from "./model";
import { cn } from "@/modules/ui/cn";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { WorkflowNode } from "@/modules/workflows/graph";
import { GROUP, WARNING_BOX } from "./styles";

type NodeConfig = WorkflowNode["config"];
type Props = { ctx: FormContext; onChange: (config: NodeConfig) => void };
const EVENT_TYPES = new Map(Object.entries({ number: "number", checkbox: "boolean", date: "date", multiSelect: "list", person: "list" }));
const entriesOf = (value: NodeConfig[string]) => (z.util.isObject(value) ? value : {});

export function FlowletConfig({ ctx, onChange }: Props) {
  const t = useStableT();
  const id = useId();
  const { res } = useResources(ctx.pageId);
  const trigger = ctx.node.type === "trigger.flowlet.event";
  const c = ctx.node.config;
  const flowlets = (res?.flowlets || []).filter((f) => (trigger ? f.events : f.actions).length);
  const flowlet = flowlets.find((f) => f.id === c.flowlet);
  const chosen = String(c.flowlet || "");
  return (
    <div className="flex flex-col gap-3">
      <Labeled id={`${id}-flowlet`} label="Flowlet *">
        <Select id={`${id}-flowlet`} value={chosen} disabled={ctx.disabled} onChange={(e) => onChange(trigger ? { ...c, flowlet: e.target.value, event: "", fields: [] } : { ...c, flowlet: e.target.value, action: "", properties: {}, inputs: {} })}>
          <option value="">{t("Flowlet wählen …", "Choose a Flowlet …")}</option>
          {res && chosen && !flowlet && <option value={chosen}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
          {flowlets.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </Select>
        {res && !flowlets.length && (
          <small className="muted">
            {trigger
              ? t("Kein Flowlet dieses Arbeitsbereichs meldet Ereignisse.", "No Flowlet of this workspace reports events.")
              : t("Kein Flowlet dieses Arbeitsbereichs bringt Aktionen mit.", "No Flowlet of this workspace brings actions along.")}
          </small>
        )}
      </Labeled>
      {flowlet && !flowlet.approved && (
        <p className={cn(WARNING_BOX, "flex items-start gap-1.75 text-sm-plus")}>
          <Warning aria-hidden /> {t("Die Berechtigungen dieses Flowlets sind noch nicht freigegeben. Füge es in eine Seite ein und wähle dort „Erlauben“.", "This Flowlet’s permissions are not approved yet. Insert it into a page and choose “Allow” there.")}
        </p>
      )}
      {trigger ? <EventSettings flowlet={flowlet} ctx={ctx} onChange={onChange} /> : <ActionSettings flowlet={flowlet} ctx={ctx} onChange={onChange} />}
    </div>
  );
}

function EventSettings({ flowlet, ctx, onChange }: Props & { flowlet?: FlowletPowers }) {
  const t = useStableT();
  const id = useId();
  const c = ctx.node.config;
  const event = flowlet?.events.find((e) => e.key === c.event);
  return (
    <>
      <Labeled id={id} label={t("Ereignis *", "Event *")}>
        <Select
          id={id}
          value={String(c.event || "")}
          disabled={ctx.disabled || !flowlet}
          onChange={(e) => {
            const next = flowlet?.events.find((x) => x.key === e.target.value);
            // The event's values, for the placeholder picker.
            onChange({ ...c, event: e.target.value, fields: Object.entries(next?.values || {}).map(([name, v]) => ({ name, label: v.name, type: EVENT_TYPES.get(v.type) ?? "text" })) });
          }}
        >
          <option value="">{t("Ereignis wählen …", "Choose an event …")}</option>
          {!!c.event && !event && <option value={String(c.event)}>{String(c.event)}</option>}
          {flowlet?.events.map((e) => <option key={e.key} value={e.key}>{e.name}</option>)}
        </Select>
        {event?.description && <small className="muted">{event.description}</small>}
      </Labeled>
      <ScopeEditor value={c.scope} ws={ctx.ws} disabled={ctx.disabled} onChange={(scope) => onChange({ ...c, scope })} t={t} />
    </>
  );
}

function ActionSettings({ flowlet, ctx, onChange }: Props & { flowlet?: FlowletPowers }) {
  const t = useStableT();
  const id = useId();
  const c = ctx.node.config;
  const action = flowlet?.actions.find((a) => a.key === c.action);
  const database = String(c.database || "");
  const fields = ctx.databases.get(database)?.fields;
  const mapping = entriesOf(c.properties);
  const inputs = entriesOf(c.inputs);
  const fitting = (key: string) => (fields || []).filter((f) => action && COMPATIBLE_FIELDS[action.properties[key].type].includes(f.type));
  // A fresh choice: properties of the same name are suggested, once the
  // database's properties are there (as in the block's data sources).
  const loaded = !!fields;
  const choice = loaded && action && database ? `${action.key} ${database}` : "";
  // Only when the choice changes: a cleared mapping stays cleared.
  const fresh = useCallback(async () => choice, [choice]);
  const suggest = (chosen: string) => {
    if (!chosen || ctx.disabled || !action || Object.keys(mapping).length) return;
    const guess = Object.fromEntries(action.uses.map((key) => [key, fitting(key).find((f) => f.name.toLowerCase() === action.properties[key].name.toLowerCase())?.id || ""] as const).filter(([, v]) => v));
    if (Object.keys(guess).length) onChange({ ...c, properties: guess });
  };
  useAbortableTask(fresh, { onSuccess: suggest, onError: console.error });
  return (
    <>
      <Labeled id={`${id}-action`} label={t("Aktion *", "Action *")}>
        <Select id={`${id}-action`} value={String(c.action || "")} disabled={ctx.disabled || !flowlet} onChange={(e) => onChange({ ...c, action: e.target.value, properties: {}, inputs: {} })}>
          <option value="">{t("Aktion wählen …", "Choose an action …")}</option>
          {!!c.action && !action && <option value={String(c.action)}>{String(c.action)}</option>}
          {flowlet?.actions.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
        </Select>
        {action && <small className="muted">{action.description || (action.op === "create" ? t("Erstellt einen Eintrag.", "Creates a record.") : t("Ändert einen Eintrag.", "Changes a record."))}</small>}
      </Labeled>
      {action && (
        <>
          <Labeled id={`${id}-db`} label={`${t("Datenbank", "Database")}: ${action.source} *`}>
            <DatabaseSelect id={`${id}-db`} value={database} ws={ctx.ws} disabled={ctx.disabled} onChange={(v) => onChange({ ...c, database: v || undefined, properties: {} })} t={t} />
          </Labeled>
          {database && (
            <fieldset className={GROUP}>
              <legend>{t("Eigenschaften, die sie schreibt", "Properties it writes")}</legend>
              {action.uses.map((key) => (
                <Labeled key={key} id={`${id}-p-${key}`} label={`${action.properties[key].name} *`}>
                  <FieldSelect id={`${id}-p-${key}`} fields={fitting(key)} value={String(mapping[key] || "")} disabled={ctx.disabled} onChange={(v) => onChange({ ...c, properties: { ...mapping, [key]: v } })} t={t} />
                </Labeled>
              ))}
            </fieldset>
          )}
          {action.op === "update" && (
            <TemplateInput label={t("Eintrag (leer: der auslösende)", "Record (empty: the triggering one)")} value={String(c.record || "")} picker={ctx.picker} disabled={ctx.disabled} onChange={(record) => onChange({ ...c, record })} />
          )}
          {Object.entries(action.inputs).map(([key, spec]) => (
            <TemplateInput key={key} label={spec.name + (spec.required ? " *" : "")} value={String(inputs[key] ?? "")} picker={ctx.picker} disabled={ctx.disabled} onChange={(v) => onChange({ ...c, inputs: { ...inputs, [key]: v } })} />
          ))}
        </>
      )}
    </>
  );
}
