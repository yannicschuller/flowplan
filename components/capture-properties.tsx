"use client";
// "+ Eigenschaft" in quick capture (#1936), as in the desktop app's capture
// window (#821): any property of the target database the person may set, one
// line each under the text. The instance says which (GET
// /api/capture/fields) and finds a relation's records (GET
// /api/capture/records); the values travel with capture.record as `fields`
// and are checked again there with the person's rights (lib/capture-fields.ts).
// Above them the record template (#1937), when the database has any: its
// default is preselected, what is set here goes over the template's values.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api, friendlyError } from "./ui";
import DateInput from "./date-input";
import { MenuContent } from "./menu-sheet";
import { Select } from "./select";

type CaptureField = {
  id: string;
  name: string;
  type: string;
  options?: string[];
  multiple?: boolean;
  noTime?: boolean;
  unit?: string;
  relation?: { title: string };
};
type Named = { id: string; title: string };
type Template = { id: string; name: string; default: boolean };
// The chosen template: undefined the database's default, null none.
export type CaptureTemplate = string | null | undefined;
export type CapturePropertyValue = string | boolean | string[];
// `titles`: a relation's chosen records, by id.
export type CaptureProperty = { field: CaptureField; value: CapturePropertyValue; titles?: Record<string, string> };

const list = (value: CapturePropertyValue) => (Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []);

// What goes with the save: values by property id, none for a line left empty.
export function capturePropertyFields(properties: CaptureProperty[]) {
  const out: Record<string, unknown> = {};
  for (const { field, value } of properties) {
    if (value === "" || (Array.isArray(value) && !value.length)) continue;
    if (field.type === "number") {
      const number = Number(String(value).replace(",", "."));
      if (Number.isFinite(number)) out[field.id] = number;
    } else out[field.id] = value;
  }
  return out;
}

export function CaptureProperties({
  database,
  properties,
  onChange,
  template,
  onTemplate,
}: {
  database: string;
  properties: CaptureProperty[];
  onChange: (next: CaptureProperty[]) => void;
  template: CaptureTemplate;
  onTemplate: (next: CaptureTemplate) => void;
}) {
  const t = useT();
  // The answer and the database it is for: another one's is never offered.
  const [found, setFound] = useState<{ database: string; fields: CaptureField[]; members: Named[]; templates: Template[] } | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!database) return;
    let current = true;
    api<{ fields: CaptureField[]; members: { id: string; name: string }[]; templates: Template[] }>(`/api/capture/fields?${new URLSearchParams({ target: database })}`).then(
      (answer) => current && setFound({ database, fields: answer.fields, members: answer.members.map((m) => ({ id: m.id, title: m.name })), templates: answer.templates }),
      // No properties to offer (offline, no longer allowed): no button.
      () => current && setFound({ database, fields: [], members: [], templates: [] }),
    );
    return () => {
      current = false;
    };
  }, [database]);
  // A new line takes the focus once the menu has given it back.
  const focusAdded = () => {
    const line = [...(rows.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.field === added);
    (line?.querySelector<HTMLElement>(".capture-property-value :is(input, select, button)") ?? addButton.current)?.focus();
    setAdded(null);
  };
  const shown = found?.database === database ? found : null;
  const free = shown?.fields.filter((f) => !properties.some((p) => p.field.id === f.id)) ?? [];
  const set = (id: string, patch: Partial<CaptureProperty>) => onChange(properties.map((p) => (p.field.id === id ? { ...p, ...patch } : p)));
  if (!shown?.fields.length && !shown?.templates.length) return null;
  const standard = shown.templates.find((x) => x.default)?.id;
  return (
    <div className="capture-properties">
      {shown.templates.length > 0 && (
        <label className="capture-template">
          {t("Vorlage", "Template")}
          <Select
            value={template === undefined ? (standard ?? "") : (template ?? "")}
            onChange={(e) => {
              const next = e.target.value;
              onTemplate(next === (standard ?? "") ? undefined : next || null);
            }}
          >
            <option value="">{t("Ohne Vorlage", "No template")}</option>
            {shown.templates.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {properties.length > 0 && (
        <div className="capture-property-list" ref={rows}>
          {properties.map((property) => (
            <div key={property.field.id} className="capture-property" role="group" aria-label={property.field.name} data-field={property.field.id}>
              <span className="capture-property-name" title={property.field.name}>
                {property.field.name}
              </span>
              <div className="capture-property-value">
                <PropertyValue database={database} property={property} members={shown.members} onChange={(patch) => set(property.field.id, patch)} />
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={t(`${property.field.name} entfernen`, `Remove ${property.field.name}`)}
                title={t(`${property.field.name} entfernen`, `Remove ${property.field.name}`)}
                onClick={() => {
                  onChange(properties.filter((p) => p !== property));
                  requestAnimationFrame(() => addButton.current?.focus());
                }}
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          ))}
        </div>
      )}
      {free.length > 0 && (
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger asChild>
            <button ref={addButton} type="button" className="text-button capture-property-add">
              <Plus size={14} aria-hidden /> {t("Eigenschaft", "Property")}
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent
              className="dropdown capture-property-menu"
              align="start"
              sideOffset={4}
              collisionPadding={8}
              onCloseAutoFocus={(e) => {
                if (!added) return;
                e.preventDefault();
                focusAdded();
              }}
            >
              {free.map((field) => (
                <Dropdown.Item
                  key={field.id}
                  className="dropdown-item"
                  onSelect={() => {
                    setAdded(field.id);
                    onChange([...properties, { field, value: field.type === "checkbox" ? true : field.multiple || field.type === "multiselect" ? [] : "" }]);
                  }}
                >
                  {field.name}
                </Dropdown.Item>
              ))}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
    </div>
  );
}

function PropertyValue({ database, property, members, onChange }: { database: string; property: CaptureProperty; members: Named[]; onChange: (patch: Partial<CaptureProperty>) => void }) {
  const t = useT();
  const { field, value } = property;
  if (field.type === "checkbox") return <input type="checkbox" aria-label={field.name} checked={value === true} onChange={(e) => onChange({ value: e.target.checked })} />;
  if (field.type === "date") return <DateInput name={field.name} value={value} commit="change" allowTime={!field.noTime} onChange={(next) => onChange({ value: next })} />;
  if (field.type === "relation") return <RelationValue database={database} property={property} onChange={onChange} />;
  if (field.type === "select" || field.type === "multiselect" || field.type === "person") {
    const choices: Named[] = field.type === "person" ? members : (field.options ?? []).map((option) => ({ id: option, title: option }));
    if (field.type === "multiselect" || field.multiple) {
      const chosen = list(value);
      return (
        <>
          <Chosen items={chosen.map((id) => ({ id, title: choices.find((c) => c.id === id)?.title ?? id }))} onRemove={(id) => onChange({ value: chosen.filter((x) => x !== id) })} />
          {choices.length > chosen.length && (
            <Select aria-label={field.name} value="" onChange={(e) => e.target.value && onChange({ value: [...chosen, e.target.value] })}>
              <option value="">{t("Auswählen …", "Choose …")}</option>
              {choices
                .filter((c) => !chosen.includes(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
            </Select>
          )}
        </>
      );
    }
    return (
      <Select aria-label={field.name} value={String(value)} onChange={(e) => onChange({ value: e.target.value })}>
        <option value="">{t("Auswählen …", "Choose …")}</option>
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </Select>
    );
  }
  const type = field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text";
  return (
    <input
      // Text for links and numbers: "1,5" and an address without https:// can be typed.
      type={type}
      inputMode={field.type === "number" ? "decimal" : field.type === "url" ? "url" : undefined}
      aria-label={field.name}
      maxLength={field.type === "number" ? 40 : 2000}
      placeholder={field.type === "number" ? field.unit : undefined}
      value={String(value)}
      onChange={(e) => onChange({ value: e.target.value })}
    />
  );
}

function Chosen({ items, onRemove }: { items: Named[]; onRemove: (id: string) => void }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <ul className="collection-chips">
      {items.map((item) => (
        <li key={item.id} className="collection-chip">
          <span>{item.title}</span>
          <button type="button" aria-label={t(`${item.title} entfernen`, `Remove ${item.title}`)} onClick={() => onRemove(item.id)}>
            <X size={12} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

const DELAY = 200;
// Records of the linked database by title; without words the most recently
// changed. The list shows while the field has the focus.
function RelationValue({ database, property, onChange }: { database: string; property: CaptureProperty; onChange: (patch: Partial<CaptureProperty>) => void }) {
  const t = useT();
  const id = useId();
  const { field, value, titles } = property;
  const chosen = list(value);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ query: string; records: Named[]; error?: string } | null>(null);
  const options = useRef<HTMLDivElement>(null);
  const asked = query.trim();
  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = window.setTimeout(
      () => {
        api<{ records: Named[] }>(`/api/capture/records?${new URLSearchParams({ target: database, field: field.id, q: asked.slice(0, 200) })}`).then(
          ({ records }) => {
            if (!current) return;
            setFound({ query: asked, records });
            setActive(0);
          },
          (e) => current && setFound({ query: asked, records: [], error: friendlyError(e) }),
        );
      },
      asked ? DELAY : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [open, asked, database, field.id]);
  useEffect(() => {
    options.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const shown = open && found?.query === asked ? found : null;
  const records = shown?.records.filter((r) => !chosen.includes(r.id)) ?? [];
  const choose = (record: Named) => {
    onChange({ value: field.multiple ? [...chosen, record.id] : [record.id], titles: { ...titles, [record.id]: record.title } });
    setQuery("");
    setActive(0);
    if (!field.multiple) setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (records.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + records.length) % records.length);
    } else if (e.key === "Enter") {
      // Never saves the capture while a record is being looked for.
      e.preventDefault();
      if (records[active]) choose(records[active]);
    }
  };
  return (
    <>
      <Chosen items={chosen.map((r) => ({ id: r, title: titles?.[r] ?? "…" }))} onRemove={(r) => onChange({ value: chosen.filter((x) => x !== r) })} />
      {(field.multiple || !chosen.length) && (
        <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
          <div className="move-target-search">
            <MagnifyingGlass size={16} aria-hidden />
            <input
              type="search"
              role="combobox"
              aria-label={field.name}
              aria-expanded={records.length > 0}
              aria-controls={`${id}-list`}
              aria-autocomplete="list"
              aria-activedescendant={records.length ? `${id}-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
              value={query}
              placeholder={t("Eintrag suchen …", "Search record …")}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          {shown && (
            <div className="move-target-list capture-entry-list" role="listbox" id={`${id}-list`} aria-label={field.relation?.title || field.name} ref={options}>
              {records.map((record, i) => (
                <div
                  key={record.id}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`move-target-option${i === active ? " active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => choose(record)}
                >
                  <span className="move-target-label">{record.title}</span>
                </div>
              ))}
              {!records.length && (
                <p className="move-target-empty muted" role="presentation">
                  {shown.error || t("Nichts gefunden.", "Nothing found.")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
