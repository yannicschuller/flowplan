"use client";
// The property bar under a page's title (issue #70): the page's tags as
// coloured chips (a click opens the tag view) and its properties, edited
// with the database cell editors (modules/databases/ui/cell-input.tsx). Empty, it is
// one quiet line with "+ Tag" and "+ Eigenschaft" – and gone when the page
// cannot be edited (read mode, viewers).
//
// Collapsible (#83): a chevron folds the bar into one line – a few tags as
// small chips, "+3" for the rest, and "5 Eigenschaften" – that opens it
// again. The person's choice is stored per page in their account
// (modules/document-model/page-view-prefs.ts, command page.collapseProperties); without one the
// bar starts collapsed when the page shows more than four properties
// (modules/document-model/page-properties.ts isBarCollapsed), decided when the page opens so it
// never folds away while one is filling it in.
import { z } from "zod";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useQuerySession } from "@/modules/ui/ui/query-boundary";
import { documentFailed } from "./document-action";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode, useMemo } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import {
  CalendarBlank,
  CaretRight,
  CheckSquare,
  Clock,
  Database,
  Hash,
  Link as LinkIcon,
  ListBullets,
  Plus,
  Tag as TagIcon,
  TextT,
  User as UserIcon,
  X,
  type Icon,
} from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { CellInput } from "@/modules/databases/ui/cell-input";
import { LinkValue } from "@/modules/databases/ui/link-cell";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { formatDateValue, sqlTimestampToIso } from "@/modules/shared/date-values";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { isLinkField } from "@/modules/database-model/cell-links";
import { ScopeBadge, ScopeChoice } from "./meta-scope";
import { TagChip, TagPicker } from "./tag-picker";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import {
  contextOf,
  isBarCollapsed,
  isDatabaseOnlyTypeQuery,
  matchesTypeQuery,
  isComputedProperty,
  isEmptyValue,
  PAGE_PROPERTY_TYPES,
  propertyCountLabel,
  SUMMARY_TAGS,
  SUMMARY_TAGS_NARROW,
  summaryTags,
  visibleProperties,
  type PageMeta,
  type PagePropertyDef,
  type PagePropertyType,
  type PageTag,
  type PageTagColor,
  type WorkspaceTaxonomy,
} from "@/modules/document-model/page-properties";
import type { Field, Page, User } from "@/modules/shared/types";
import { docsLanguage } from "@/modules/i18n/i18n";
import { pageLocationHash } from "@/modules/ui/page-location";
import { useLinkedDatabasesOf } from "@/modules/databases/ui/linked-database-registry";
import type { CommandAnswer } from "@/modules/shared/command-answer";

type Act = (b: z.core.$loose["in"]) => Promise<CommandAnswer>;
type Member = Pick<User, "id" | "name"> & Partial<User>;

export const TYPE_ICONS = {
  text: TextT,
  number: Hash,
  date: CalendarBlank,
  select: ListBullets,
  multiselect: ListBullets,
  checkbox: CheckSquare,
  person: UserIcon,
  url: LinkIcon,
  email: LinkIcon,
  phone: LinkIcon,
  created_at: Clock,
  updated_at: Clock,
  created_by: UserIcon,
  updated_by: UserIcon,
} satisfies Record<PagePropertyType, Icon>;
export function typeLabel(type: PagePropertyType, t: (de: string, en: string) => string) {
  const labels = {
    text: t("Text", "Text"),
    number: t("Zahl", "Number"),
    date: t("Datum", "Date"),
    select: t("Auswahl", "Select||property type"),
    multiselect: t("Mehrfachauswahl", "Multi-select"),
    checkbox: t("Checkbox", "Checkbox"),
    person: t("Person", "Person"),
    url: t("URL", "URL"),
    email: t("E-Mail", "Email"),
    phone: t("Telefon", "Phone"),
    created_at: t("Erstellt am", "Created at"),
    updated_at: t("Geändert am", "Edited at"),
    created_by: t("Erstellt von", "Created by"),
    updated_by: t("Geändert von", "Edited by"),
  } satisfies Record<PagePropertyType, string>;
  return labels[type];
}

// The SQLite time of a page ("2026-11-01 09:30:00", UTC) for people: in
// their time zone, like a date property with time.
const sqlTime = (value: string | null) => formatDateValue(sqlTimestampToIso(value || ""));

// Choices made in this tab, ahead of page data that may still be cached
// from before (switching pages back and forth, offline).
const sessionChoices = new Map<string, boolean>();
const goToHash = (hash: string) => {
  location.hash = hash;
};

// Phones get fewer chips in the collapsed line.
const NARROW = "(max-width: 600px)";
function useNarrow() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(NARROW);
      query?.addEventListener("change", onChange);
      return () => query?.removeEventListener("change", onChange);
    },
    () => !!window.matchMedia?.(NARROW).matches,
    () => false,
  );
}

export function PagePropertyBar({
  page,
  taxonomy: everything,
  meta,
  collapsedChoice,
  members,
  editable,
  act,
  spaces = [],
}: {
  page: Page;
  // The spaces, for the scope badges (#136).
  spaces?: { id: string; name: string }[];
  taxonomy: WorkspaceTaxonomy | undefined;
  meta: PageMeta | undefined;
  // The person's stored choice (#83); null: none, the default applies.
  collapsedChoice?: boolean | null;
  members: Member[];
  editable: boolean;
  act: Act;
}) {
  const t = useT();
  const bodyId = useId();
  const narrow = useNarrow();
  const choiceKey = JSON.stringify([useQuerySession()?.accountId, page.id]);
  // Properties picked with "+ Eigenschaft" that have no value yet.
  const [added, setAdded] = useState<string[]>([]);
  const [tagging, setTagging] = useState(false);
  const [creating, setCreating] = useState(false);
  // Collapsed or not, for the open page: decided once when it opens (null
  // until the data is there); `moved` only after a toggle, so opening a
  // page never animates. `choice` is the stored choice it was decided
  // from: page data shown from the kept copy first may carry an older one – the fresh one
  // decides again, unless the person toggled meanwhile.
  const [fold, setFold] = useState<{ pageId: string; collapsed: boolean | null; moved: boolean; choice?: boolean | null }>({
    pageId: page.id,
    collapsed: null,
    moved: false,
  });
  // The page uses the workspace's tags and definitions and its space's (#136).
  const taxonomy = useMemo(() => everything ? { ...everything, tags: contextOf(everything.tags, page.space_id), properties: contextOf(everything.properties, page.space_id) } : undefined, [everything, page.space_id]);
  const manageHere = !!everything?.manage || !!everything?.manageSpaces?.includes(page.space_id);
  const spaceName = spaces.find((sp) => sp.id === page.space_id)?.name;
  const summaryRef = useRef<HTMLButtonElement>(null);
  const chevronRef = useRef<HTMLButtonElement>(null);
  const propertyTrigger = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<"summary" | "chevron" | null>(null);
  useLayoutSync(() => {
    const target = fold.collapsed ? summaryRef.current : chevronRef.current;
    if (focusAfter.current !== (fold.collapsed ? "summary" : "chevron")) return;
    focusAfter.current = null;
    target?.focus();
  }, [fold.collapsed]);
  const ready = !!taxonomy && !!meta;
  const visibleCount = ready ? visibleProperties(taxonomy.properties, meta.values).length : 0;
  const stored = sessionChoices.get(choiceKey) ?? collapsedChoice ?? null;
  if (fold.pageId !== page.id) {
    setFold({ pageId: page.id, collapsed: null, moved: false });
    setAdded([]);
    setTagging(false);
  } else if (ready && (fold.collapsed === null || (!fold.moved && fold.choice !== stored)))
    setFold({ ...fold, collapsed: isBarCollapsed(stored, visibleCount), choice: stored });
  if (!taxonomy || !meta) return null;
  const tags = meta.tags.map((tid) => everything!.tags.find((x) => x.id === tid)).filter((x): x is PageTag => !!x);
  const shown = taxonomy.properties.filter((p) => isComputedProperty(p.type) || !isEmptyValue(meta.values[p.id]) || added.includes(p.id));
  const addable = taxonomy.properties.filter((p) => !shown.includes(p));
  const propertyLabel = <><Plus size={13} aria-hidden /> {t("Eigenschaft", "Property")}</>;
  if (!editable && !tags.length && !shown.length) return null;
  // A new tag belongs to the page's space unless chosen for the whole
  // workspace (owners).
  // A colour chosen for a new tag (#948) creates it first, like one for
  // the whole workspace.
  const addTag = async (ref: string, scope?: "workspace", color?: PageTagColor) => {
    if (scope !== "workspace" && !color) return act({ action: "page.properties", pageId: page.id, addTags: [ref] });
    const made = z.object({ id: z.string().optional() }).safeParse(await act({ action: "tag.save", workspaceId: page.workspace_id, name: ref, spaceId: scope === "workspace" ? null : page.space_id, ...(!!color && { color }) })).data;
    return made?.id ? act({ action: "page.properties", pageId: page.id, addTags: [made.id] }) : null;
  };
  const removeTag = (tagId: string) => act({ action: "page.properties", pageId: page.id, removeTags: [tagId] });
  const setValue = (def: PagePropertyDef, value: JsonValue | undefined) => act({ action: "page.properties", pageId: page.id, values: { [def.id]: value } });
  const openTag = (tagId: string) => {
    goToHash(`tags/${tagId}`);
  };
  const empty = !tags.length && !shown.length;
  // Only a bar with something in it folds; an empty one is a single line.
  const collapsible = !empty;
  const collapsed = collapsible && fold.pageId === page.id && fold.collapsed === true;
  const toggle = () => {
    const next = !collapsed;
    sessionChoices.set(choiceKey, next);
    focusAfter.current = next ? "summary" : "chevron";
    setFold({ pageId: page.id, collapsed: next, moved: true, choice: next });
    if (!next) setTagging(false);
    // The kept copy of the page (modules/shared/swr-cache.ts) opens it the same way
    // next time, before the fresh data is there.
    const cache = appCache();
    const kept = cache.get<Record<string, JsonValue | undefined>>(pageKey(page.id));
    if (kept)
      cache.set(pageKey(page.id), { ...kept.value, propertiesCollapsed: next }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
    // Stored in the account; a failure (offline) keeps it for this tab.
    api("/api/command", { action: "page.collapseProperties", pageId: page.id, collapsed: next }).catch(documentFailed);
  };
  const summary = summaryTags(tags, narrow ? SUMMARY_TAGS_NARROW : SUMMARY_TAGS);
  const count = propertyCountLabel(shown.length, t);
  const label = t("Tags und Eigenschaften", "Tags and properties");
  return (
    <section
      className={`page-properties${empty ? " empty" : ""}${collapsible ? " collapsible" : ""}${collapsed ? " collapsed" : ""}${fold.moved ? " animated" : ""}`}
      aria-label={label}
    >
      {collapsed && (
        <button
          ref={summaryRef}
          type="button"
          className="page-properties-summary"
          aria-expanded={false}
          aria-controls={bodyId}
          title={t("Tags und Eigenschaften ausklappen", "Expand tags and properties")}
          onClick={toggle}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <span className="sr-only">{t("Ausklappen:", "Expand:")} </span>
          {summary.shown.map((tag) => (
            <span key={tag.id} className={`page-tag page-tag-small page-tag-${tag.color}`}>
              <span className="page-tag-name">
                <TagSymbol icon={tag.icon} size={11} />
                {tag.name}
              </span>
            </span>
          ))}
          {summary.more > 0 && (
            <span className="page-properties-more">
              <span aria-hidden>+{summary.more}</span>
              <span className="sr-only">{summary.more === 1 ? t("1 weiterer Tag", "1 more tag") : t(`${summary.more} weitere Tags`, `${summary.more} more tags`)}</span>
            </span>
          )}
          {count && (
            <span className="page-properties-count">
              {tags.length > 0 && <span aria-hidden>· </span>}
              {count}
            </span>
          )}
        </button>
      )}
      <div className="page-properties-body display-grid" id={bodyId} inert={collapsed}>
        <div className="page-properties-inner display-grid gap-fixed-6 min-h-[0] min-w-[0]">
          {(tags.length > 0 || editable || collapsible) && (
            <div className="page-properties-head flex items-start gap-fixed-4 min-w-[0]">
              {collapsible && (
                <button
                  ref={chevronRef}
                  type="button"
                  className="icon-button page-properties-toggle"
                  aria-expanded={!collapsed}
                  aria-controls={bodyId}
                  aria-label={t("Tags und Eigenschaften einklappen", "Collapse tags and properties")}
                  title={t("Einklappen", "Collapse")}
                  onClick={toggle}
                >
                  <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
                </button>
              )}
              {(tags.length > 0 || editable) && (
                <div className="page-properties-tags" role="group" aria-label={t("Tags", "Tags")}>
                  {tags.length > 0 && <TagIcon size={15} className="page-properties-icon" aria-hidden />}
                  {tags.map((tag) => (
                    <TagChip
                      key={tag.id}
                      tag={tag}
                      onOpen={() => openTag(tag.id)}
                      onRemove={editable ? () => removeTag(tag.id).catch(documentFailed) : undefined}
                    />
                  ))}
                  {editable &&
                    (tagging ? (
                      <TagPicker
                        taxonomy={taxonomy}
                        exclude={meta.tags}
                        onPick={(...args) => addTag(...args).catch(documentFailed)}
                        onClose={() => setTagging(false)}
                        spaces={spaces}
                        createScopes={{ spaceName, workspace: !!taxonomy.manage }}
                        chooseColor
                      />
                    ) : (
                      <button type="button" className="page-properties-add" onClick={() => setTagging(true)}>
                        <Plus size={13} aria-hidden /> {t("Tag", "Tag")}
                      </button>
                    ))}
                  {editable && manageHere && !addable.length && (
                    <button ref={propertyTrigger} type="button" className="page-properties-add" aria-haspopup="dialog" onClick={() => setCreating(true)}>
                      {propertyLabel}
                    </button>
                  )}
                  {editable && addable.length > 0 && (
                    <Dropdown.Root modal={false}>
                      <Dropdown.Trigger asChild>
                        <button ref={propertyTrigger} type="button" className="page-properties-add">
                          {propertyLabel}
                        </button>
                      </Dropdown.Trigger>
                      <Dropdown.Portal>
                        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                          {addable.map((def) => {
                            const TypeIcon = TYPE_ICONS[def.type];
                            return (
                              <Dropdown.Item key={def.id} className="dropdown-item" onSelect={() => setAdded((list) => [...list, def.id])}>
                                <TypeIcon size={15} aria-hidden />
                                {def.name}
                                {def.spaceId && <ScopeBadge spaceId={def.spaceId} spaces={spaces} compact />}
                              </Dropdown.Item>
                            );
                          })}
                          {manageHere && <Dropdown.Separator className="dropdown-separator" />}
                          {manageHere && (
                            <Dropdown.Item className="dropdown-item" onSelect={() => setCreating(true)}>
                              <Plus size={15} aria-hidden />
                              {t("Neue Eigenschaft …", "New property …")}
                            </Dropdown.Item>
                          )}
                        </MenuContent>
                      </Dropdown.Portal>
                    </Dropdown.Root>
                  )}
                </div>
              )}
            </div>
          )}
          {shown.length > 0 && (
            <dl className="page-properties-list">
              {shown.map((def) => (
                <PropertyRow
                  key={def.id}
                  def={def}
                  value={meta.values[def.id]}
                  meta={meta}
                  members={members}
                  editable={editable}
                  onChange={(value) => setValue(def, value).catch(documentFailed)}
                  onRemove={() => {
                    setAdded((list) => list.filter((x) => x !== def.id));
                    if (!isEmptyValue(meta.values[def.id])) setValue(def, null).catch(documentFailed);
                  }}
                />
              ))}
            </dl>
          )}
        </div>
      </div>
      {creating && (
        <PropertyDialog
          workspaceId={page.workspace_id}
          act={act}
          onClose={() => setCreating(false)}
          onCloseAutoFocus={() => propertyTrigger.current?.focus({ preventScroll: true })}
          onSaved={(propertyId) => setAdded((list) => [...list, propertyId])}
          pageId={page.id}
          scope={{ spaceId: page.space_id, spaceName, space: manageHere, workspace: !!taxonomy.manage }}
        />
      )}
    </section>
  );
}

function PropertyRow({
  def,
  value,
  meta,
  members,
  editable,
  onChange,
  onRemove,
}: {
  def: PagePropertyDef;
  value: unknown;
  meta: PageMeta;
  members: Member[];
  editable: boolean;
  onChange: (value: JsonValue | undefined) => Promise<CommandAnswer>;
  onRemove: () => void;
}) {
  const t = useT();
  const TypeIcon = TYPE_ICONS[def.type];
  const labelId = useId();
  const computed = isComputedProperty(def.type);
  const name = (uid: string | null) => members.find((m) => m.id === uid)?.name ?? (uid ? t("Unbekannt", "Unknown") : "");
  const field: Field = { id: def.id, name: def.name, type: def.type, options: def.options };
  let shown: ReactNode;
  if (def.type === "created_at") shown = sqlTime(meta.info.createdAt);
  else if (def.type === "updated_at") shown = sqlTime(meta.info.updatedAt);
  else if (def.type === "created_by") shown = name(meta.info.createdBy);
  else if (def.type === "updated_by") shown = name(meta.info.updatedBy);
  else if (!editable) shown = <PropertyValue def={def} value={value} members={members} />;
  return (
    <div className={`page-property page-property-${def.type}`}>
      <dt id={labelId}>
        <TypeIcon size={14} aria-hidden />
        <span>{def.name}</span>
      </dt>
      <dd aria-labelledby={labelId}>
        {shown !== undefined ? (
          <span className="page-property-value">{shown || <span className="muted">{t("Leer", "Empty")}</span>}</span>
        ) : (
          <CellInput
            field={field}
            value={value ?? (def.type === "multiselect" ? [] : def.type === "checkbox" ? false : "")}
            members={members}
            related={{}}
            links={isLinkField(def.type)}
            placeholder={t("Leer", "Empty")}
            onChange={(next) => {
              const same = JSON.stringify(next ?? "") === JSON.stringify(value ?? "");
              return same ? undefined : onChange(parsedJson.optional().parse(next === "" ? null : next));
            }}
          />
        )}
        {editable && !computed && (
          <button type="button" className="icon-button page-property-remove" aria-label={t(`${def.name} entfernen`, `Remove ${def.name}`)} title={t("Entfernen", "Remove")} onClick={onRemove}>
            <X size={13} />
          </button>
        )}
      </dd>
    </div>
  );
}

// A value for reading (viewers, read mode).
function PropertyValue({ def, value, members }: { def: PagePropertyDef; value: unknown; members: Member[] }) {
  const t = useT();
  if (isEmptyValue(value)) return null;
  if (def.type === "checkbox") return <>{t("Ja", "Yes")}</>;
  if (def.type === "date") return <>{formatDateValue(value)}</>;
  if (def.type === "person") return <>{members.find((m) => m.id === value)?.name ?? t("Unbekannt", "Unknown")}</>;
  if (isLinkField(def.type)) return <LinkValue type={def.type} value={value} />;
  if (def.type === "select" || def.type === "multiselect")
    return (
      <span className="tags">
        {(Array.isArray(value) ? value : [value]).map((v) => (
          <span key={String(v)} className="tag">
            {String(v)}
          </span>
        ))}
      </span>
    );
  return <>{String(value)}</>;
}

// The type of a page property: a list with a search (#853). At its end a
// note that formulas, relations and rollups are properties of databases,
// with the docs and – for each database linked in the page – a button that
// opens that database's properties; searching for one of them shows the
// note instead of an empty list.
function PropertyTypePicker({
  value,
  onChange,
  pageId,
  onLeave,
}: {
  value: PagePropertyType;
  onChange: (type: PagePropertyType) => void;
  pageId?: string;
  // Called before a button leaves for a database (closes the dialog).
  onLeave: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const labelId = useId(),
    listId = useId();
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const linked = useLinkedDatabasesOf(pageId).slice(0, 3);
  // The label plus the type's own name ("created at"), so English words
  // find a type in every language.
  const types = PAGE_PROPERTY_TYPES.filter((type) => matchesTypeQuery(query, `${typeLabel(type, t)} ${type.replace("_", " ")}`));
  const databaseOnly = isDatabaseOnlyTypeQuery(query);
  const focusable = types.includes(value) ? value : types[0];
  const move = (from: number, step: number) => {
    const next = types[(from + step + types.length) % types.length];
    onChange(next);
    list.current?.querySelector<HTMLElement>(`[data-type="${next}"]`)?.focus();
  };
  const hint = t("Formeln, Relationen und Rollups sind Eigenschaften von Datenbanken.", "Formulas, relations and rollups are properties of databases.");
  return (
    <div className="field-group property-type-field" role="group" aria-labelledby={labelId}>
      <span id={labelId}>{t("Typ", "Type")}</span>
      <input
        type="search"
        className="property-type-search"
        aria-label={t("Typ suchen", "Search type")}
        aria-controls={listId}
        placeholder={t("Typ suchen …", "Search type …")}
        value={query}
        maxLength={60}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Enter takes the first type found, it does not save the dialog.
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (types[0]) onChange(types[0]);
        }}
      />
      <div ref={list} className="property-type-list grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-150),_1fr))] gap-fixed-4 max-h-fixed-232 overflow-y-auto [font-weight:400]" role="radiogroup" id={listId} aria-labelledby={labelId} hidden={!types.length}>
        {types.map((type, i) => {
          const TypeIcon = TYPE_ICONS[type];
          return (
            <button
              key={type}
              type="button"
              role="radio"
              data-type={type}
              aria-checked={type === value}
              tabIndex={type === focusable ? 0 : -1}
              className={type === value ? "selected" : undefined}
              onClick={() => onChange(type)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowRight") move(i, 1);
                else if (e.key === "ArrowUp" || e.key === "ArrowLeft") move(i, -1);
                else return;
                e.preventDefault();
              }}
            >
              <TypeIcon size={15} aria-hidden />
              {typeLabel(type, t)}
            </button>
          );
        })}
      </div>
      <p className="sr-only" role="status">
        {types.length ? "" : databaseOnly ? hint : t("Kein passender Typ.", "No matching type.")}
      </p>
      {!types.length && !databaseOnly && (
        <p className="property-type-empty muted" aria-hidden>
          {t("Kein passender Typ.", "No matching type.")}
        </p>
      )}
      <div className={`property-type-note display-grid justify-items-start gap-fixed-8 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] [font-size:var(--text-sm)] [font-weight:400]${databaseOnly ? " found" : ""}`}>
        <p>
          {hint}{" "}
          <a href={`https://docs.flowplan.org/${docsLanguage(locale)}/properties-and-formulas`} target="_blank" rel="noopener noreferrer">
            {t("Mehr dazu", "Learn more")}
          </a>
        </p>
        {linked.map((database) => (
          <button
            key={database.source}
            type="button"
            className="button compact"
            onClick={() => {
              onLeave();
              location.hash = pageLocationHash({ pageId: database.source, properties: true }).slice(1);
            }}
          >
            <Database size={15} aria-hidden />
            {t(`Eigenschaften von „${database.title}“ öffnen`, `Open the properties of “${database.title}”`)}
          </button>
        ))}
      </div>
    </div>
  );
}

// A new or changed property definition (workspace owners).
// `scope`: where a new one may go (#136) – this space (the default when
// allowed) or the whole workspace; `spaces` lists the spaces to choose from
// instead (settings).
export function PropertyDialog({
  workspaceId,
  def,
  act,
  onClose,
  onCloseAutoFocus,
  onSaved,
  scope,
  spaces,
  pageId,
}: {
  workspaceId: string;
  // The page whose "+ Eigenschaft" opened it: its linked databases are
  // offered for formulas, relations and rollups (#853).
  pageId?: string;
  def?: PagePropertyDef;
  act: Act;
  onClose: () => void;
  onCloseAutoFocus?: () => void;
  onSaved?: (propertyId: string) => void;
  scope?: { spaceId: string | null; spaceName?: string; space: boolean; workspace: boolean };
  spaces?: { id: string; name: string }[];
}) {
  const t = useT();
  const [spaceId, setSpaceId] = useState<string | null>(def ? (def.spaceId ?? null) : scope?.space ? scope.spaceId : spaces?.length && !scope?.workspace ? spaces[0].id : null);
  const [name, setName] = useState(def?.name ?? ""),
    [type, setType] = useState<PagePropertyType>(def?.type ?? "text"),
    [options, setOptions] = useState((def?.options ?? []).join("\n")),
    [busy, setBusy] = useState(false);
  const choices = type === "select" || type === "multiselect";
  const save = async () => {
    setBusy(true);
    try {
      const result = z.object({ id: z.string().optional() }).safeParse(await act({
        action: "property.save",
        workspaceId,
        ...(def ? { propertyId: def.id } : { spaceId }),
        name,
        type,
        ...(choices && { options: options.split(/\n|,/).map((o) => o.trim()).filter(Boolean) }),
      })).data;
      if (result?.id) {
        onSaved?.(result.id);
        onClose();
      }
    } catch (error) {
      documentFailed(error);
    }
    setBusy(false);
  };
  return (
    <Modal open sheet title={def ? t("Eigenschaft bearbeiten", "Edit property") : t("Neue Eigenschaft", "New property")} onClose={onClose} onCloseAutoFocus={onCloseAutoFocus}>
      <form
        className="property-form display-grid gap-fixed-12"
        onSubmit={(e) => {
          e.preventDefault();
          save().catch(documentFailed);
        }}
      >
        <p className="muted">
          {t(
            "Jede Seite, für die eine Eigenschaft gilt, kann einen Wert dafür haben – im ganzen Arbeitsbereich oder nur in einem Bereich.",
            "Every page a property applies to can have a value for it – in the whole workspace or only in one space.",
          )}
        </p>
        {!def && scope && !spaces && (
          <ScopeChoice
            value={spaceId}
            spaceId={scope.spaceId}
            spaceName={scope.spaceName}
            spaceAllowed={scope.space}
            workspaceAllowed={scope.workspace}
            onChange={setSpaceId}
          />
        )}
        {!def && spaces && (
          <label>
            <span>{t("Gilt", "Applies")}</span>
            <Select aria-label={t("Geltungsbereich", "Scope")} value={spaceId ?? ""} onChange={(e) => setSpaceId(e.target.value || null)}>
              {scope?.workspace && <option value="">{t("Im ganzen Arbeitsbereich", "In the whole workspace")}</option>}
              {spaces.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {t(`Nur im Bereich „${sp.name}“`, `Only in the space “${sp.name}”`)}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label>
          <span>{t("Name", "Name")}</span>
          <input value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <PropertyTypePicker value={type} onChange={setType} pageId={pageId} onLeave={onClose} />
        {def && def.type !== type && (
          <p className="muted" role="note">
            {t("Werte, die nicht zum neuen Typ passen, werden entfernt.", "Values that do not fit the new type are removed.")}
          </p>
        )}
        {choices && (
          <label>
            <span>{t("Optionen (eine je Zeile)", "Options (one per line)")}</span>
            <textarea rows={5} value={options} onChange={(e) => setOptions(e.target.value)} />
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !name.trim()}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
