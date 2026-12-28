"use client";
// Creating and changing a collection (#86): its name and emoji in one row,
// then what it contains – simple by default: quick conditions (tag, space,
// type, last changed, created by, all required) as chips, each chosen from
// a small picker (modules/database-model/collection-simple.ts). Everything else sits under
// "Erweitert": the visual filter builder (groups with ALL/ANY, negation,
// conditions by kind) and the query as text in the search language
// (modules/database-model/collection-query.ts). All three show the same query: the chips and
// the builder write the text, the text is read into the builder again (when
// the builder cannot show it, the text stays). A stored query the chips
// cannot show opens with "Erweitert" and is never rewritten by opening it.
// Sharing is one switch row; the live count sits in the footer. Loaded on
// demand.
import { util } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { isCellText } from "@/modules/database-model/empty-value";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { DatePart } from "@/modules/ui/ui/date-part";
import { useId, useRef, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { Funnel, Plus, Smiley, Trash, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { DialogFooter, Segmented, SettingsDisclosure, SettingsGroup, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import {
  builderCanShow,
  DATE_PRESETS,
  fromBuilder,
  isGroup,
  joinDate,
  joinPropValue,
  parseQuery,
  queryText,
  splitDate,
  splitPropValue,
  toBuilder,
  type BuilderGroup,
  type Cond,
  type CondType,
  type DateParts,
  type PropOp,
  type QueryNode,
} from "@/modules/database-model/collection-query";
import { addSimple, editorStart, removeSimple, simpleConditions, simpleQuery, SIMPLE_KINDS, type SimpleCond, type SimpleKind } from "@/modules/database-model/collection-simple";
import type { Bootstrap } from "@/modules/shared/types";
import type { PagePropertyDef, PageTag } from "@/modules/document-model/page-properties";
// What the filter builder needs of the bootstrap (also the query block's
// settings, #808, modules/documents/ui/query-block-view.tsx).
export type FilterBoot = {
  user: { id: string; name: string };
  members: { id: string; name: string }[];
  spaces: { id: string; name: string }[];
  taxonomy?: { tags: PageTag[]; properties: PagePropertyDef[] };
};
import { typeName } from "./collection-type-name";

const EmojiPicker = dynamic(() => import("@/modules/ui/ui/emoji-picker"), { ssr: false });

export type CollectionDraft = { id?: string; name: string; icon: string; query: string; shared: boolean; mine?: boolean };
type Act = (command: { name: string; icon: string; query: string; shared?: boolean } & (
  | { action: "collection.create"; workspaceId: string }
  | { action: "collection.update"; collectionId: string }
)) => ReturnType<CommandRunner>;
type T = Awaited<ReturnType<typeof useT>>;

const MAX_DEPTH = 2;
const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export default function CollectionEditor({
  boot,
  draft,
  onClose,
  onSaved,
  act,
}: {
  boot: Bootstrap;
  draft: CollectionDraft;
  onClose: () => void;
  onSaved: (id: string) => void;
  act: Act;
}) {
  const t = useT();
  // The stored text as it is; "Erweitert" opens when the chips cannot show it.
  const [start] = useState(() => editorStart(draft.query));
  const [name, setName] = useState(draft.name),
    [icon, setIcon] = useState(draft.icon),
    [picking, setPicking] = useState(false),
    [shared, setShared] = useState(draft.shared),
    [text, setText] = useState(start.text),
    [mode, setMode] = useState<"builder" | "text">(() => (builderCanShow(draft.query) ? "builder" : "text")),
    [tree, setTree] = useState<BuilderGroup>(() => toBuilder(parseQuery(draft.query).node)),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false);
  const nameId = useId(),
    whatId = useId(),
    modeName = useId();
  const guest = !!boot.workspace.guest;
  // Only its creator shares a collection; guests do not share.
  const mayShare = !guest && (draft.mine ?? true);
  // The chips' view of the query as it stands (null: only "Erweitert").
  const simple = simpleConditions(text);
  const editTree = (next: BuilderGroup) => {
    setTree(next);
    setText(queryText(fromBuilder(next)));
  };
  const editSimple = (next: SimpleCond[]) => {
    const nextText = simpleQuery(next);
    setText(nextText);
    setTree(toBuilder(parseQuery(nextText).node));
    setNote("");
  };
  const toBuilderMode = () => {
    if (!builderCanShow(text)) {
      setNote(
        t(
          "Diese Abfrage lässt sich nicht als Filter darstellen (z. B. eine fehlende Klammer oder sehr tief verschachtelt). Bearbeite sie hier als Text.",
          "This query cannot be shown as filters (e.g. a missing parenthesis or very deep nesting). Edit it here as text.",
        ),
      );
      return;
    }
    setNote("");
    setTree(toBuilder(parseQuery(text).node));
    setMode("builder");
  };
  // Results of the query as it stands (debounced).
  const [preview, setPreview] = useState<{ total: number; items: unknown[]; encryptedLeftOut: boolean } | null>(null);
  if (!text.trim() && preview) setPreview(null);
  useSubscription(() => {
    const controller = new AbortController();
    const timer = text.trim() ? setTimeout(async () => {
      let result;
      try {
        const response = await fetch(`/api/collections/preview?${new URLSearchParams({ workspace: boot.workspace.id, q: text, tz: zone() })}`, { signal: controller.signal });
        result = response.ok ? await response.json() : null;
      } catch {
        return;
      }
      if (!controller.signal.aborted) setPreview(result);
    }, 300) : undefined;
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, boot.workspace.id]);
  const save = async () => {
    if (!name.trim() || !text.trim()) return;
    setBusy(true);
    let result;
    try {
      result = await act(
        draft.id
          ? { action: "collection.update", collectionId: draft.id, name: name.trim(), icon: icon.trim(), query: text, ...(mayShare && { shared }) }
          : { action: "collection.create", workspaceId: boot.workspace.id, name: name.trim(), icon: icon.trim(), query: text, shared: mayShare && shared },
      );
    } finally {
      setBusy(false);
    }
    if (util.isObject(result) && "id" in result && isCellText(result.id) && result.id) onSaved(result.id);
  };
  const count = !text.trim()
    ? t("Wähle mindestens eine Bedingung.", "Choose at least one condition.")
    : !preview
      ? ""
      : preview.total === 0
        ? t("Passt noch auf nichts", "Matches nothing yet")
        : preview.total === 1
          ? t("1 Seite oder Eintrag passt", "1 page or record matches")
          : t(`${preview.total} Seiten und Einträge passen`, `${preview.total} pages and records match`);
  return (
    <Modal open onClose={onClose} title={draft.id ? t("Sammlung bearbeiten", "Edit collection") : t("Neue Sammlung", "New collection")} wide sheet className="collection-editor">
      <form
        className="collection-editor-form display-grid gap-fixed-20"
        onSubmit={(e) => {
          e.preventDefault();
          save().catch((error) => reportError(error));
        }}
      >
        <div className="collection-editor-head flex items-stretch gap-fixed-8">
          <button
            type="button"
            className="collection-icon-button flex-none inline-flex items-center justify-center w-fixed-44 h-fixed-44 p-[0] [line-height:1]"
            aria-label={icon ? t(`Symbol ${icon} ändern`, `Change icon ${icon}`) : t("Symbol wählen (optional)", "Choose an icon (optional)")}
            onClick={() => setPicking(true)}
          >
            {icon ? <span aria-hidden="true">{icon}</span> : <Smiley size={22} aria-hidden="true" />}
          </button>
          <label htmlFor={nameId} className="sr-only">
            {t("Name", "Name")}
          </label>
          <input
            id={nameId}
            className="collection-name-input"
            value={name}
            maxLength={120}
            required
            autoFocus
            placeholder={t("Name der Sammlung", "Name of the collection")}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <section className="collection-what display-grid gap-fixed-10 min-w-[0]" aria-labelledby={whatId}>
          <h3 id={whatId} className="collection-what-title m-[0] [font-size:var(--text-md-plus)] [font-weight:600] text-foreground">
            {t("Was soll drin sein?", "What should it contain?")}
          </h3>
          {simple ? (
            <QuickConditions boot={boot} conds={simple} onChange={editSimple} t={t} />
          ) : (
            <p className="collection-note p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] text-secondary-text [font-size:var(--text-md)] collection-advanced-note">
              {t(
                "Diese Sammlung nutzt erweiterte Bedingungen – du bearbeitest sie unter „Erweitert“.",
                "This collection uses advanced conditions – edit them under “Advanced”.",
              )}
            </p>
          )}
        </section>
        <SettingsDisclosure label={t("Erweitert", "Advanced")} defaultOpen={start.advanced} className="collection-advanced">
          <div className="collection-advanced-body display-grid gap-fixed-10 min-w-[0] pt-fixed-4">
            <Segmented
              name={modeName}
              label={t("Abfrage bearbeiten als", "Edit the query as")}
              value={mode}
              options={[
                { value: "builder", title: t("Filter", "Filters") },
                { value: "text", title: t("Text", "Text") },
              ]}
              onPick={(next) => {
                if (next === "builder") toBuilderMode();
                else {
                  setNote("");
                  setMode("text");
                }
              }}
            />
            {note && (
              <p className="collection-note p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] text-secondary-text [font-size:var(--text-md)]" role="status">
                {note}
              </p>
            )}
            {mode === "builder" ? (
              <>
                <GroupEditor boot={boot} group={tree} depth={0} onChange={editTree} t={t} />
                {text && (
                  <p className="collection-text-echo m-[0] [font-size:var(--text-sm)] text-muted-foreground wrap-anywhere">
                    <span>{t("Als Text:", "As text:")}</span> <code>{text}</code>
                  </p>
                )}
              </>
            ) : (
              <label className="collection-text display-grid gap-fixed-4">
                <span>{t("Abfrage", "Query")}</span>
                <textarea value={text} rows={3} maxLength={1000} spellCheck={false} onChange={(e) => setText(e.target.value)} placeholder={'created_by:me #Projekt -#Erledigt updated:-7d'} />
                <small>
                  {t(
                    "Wörter, #Tag, -#Tag, Eigenschaft:Wert, OR, NOT, Klammern, created_by:, updated_by:, created:, updated: (-7d, this-week, 2026-03 …), type:, in:\"Bereich\", title:",
                    "Words, #tag, -#tag, Property:value, OR, NOT, parentheses, created_by:, updated_by:, created:, updated: (-7d, this-week, 2026-03 …), type:, in:\"Space\", title:",
                  )}
                </small>
              </label>
            )}
          </div>
        </SettingsDisclosure>
        {mayShare && (
          <SettingsGroup className="collection-share">
            <SettingsToggle
              label={t("Mit dem Arbeitsbereich teilen", "Share with the workspace")}
              hint={t("Alle Mitglieder sehen sie – jede Person nur, was sie lesen darf.", "All members see it – each person only what they may read.")}
              checked={shared}
              onChange={setShared}
            />
          </SettingsGroup>
        )}
        <DialogFooter
          text={
            <span className="collection-count" aria-live="polite">
              {count}
              {preview?.encryptedLeftOut && <small>{t("Ende-zu-Ende-verschlüsselte Bereiche werden nicht durchsucht.", "End-to-end encrypted spaces are not searched.")}</small>}
            </span>
          }
        >
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !name.trim() || !text.trim()}>
            {t("Speichern", "Save")}
          </button>
        </DialogFooter>
      </form>
      {picking && (
        <Modal open sheet title={t("Symbol der Sammlung", "Collection icon")} onClose={() => setPicking(false)} className="collection-emoji-dialog">
          {icon && (
            <div className="collection-emoji-remove flex justify-end mb-fixed-8">
              <button
                type="button"
                className="button compact"
                onClick={() => {
                  setIcon("");
                  setPicking(false);
                }}
              >
                <X size={14} aria-hidden="true" />
                {t("Symbol entfernen", "Remove icon")}
              </button>
            </div>
          )}
          <EmojiPicker
            selected={icon || undefined}
            onSelect={async (emoji) => {
              setIcon(emoji);
              setPicking(false);
            }}
          />
        </Modal>
      )}
    </Modal>
  );
}

// ---- The quick conditions ----

const kindLabel = (kind: SimpleKind, t: T) =>
  ({
    tag: t("Tag", "Tag"),
    in: t("Bereich", "Space"),
    type: t("Typ", "Type"),
    updated: t("Zuletzt geändert", "Last changed"),
    creator: t("Erstellt von", "Created by"),
  })[kind];
const QUICK_TYPES = ["document", "database", "whiteboard", "record", "notebook", "journal", "folder"];
const QUICK_DATES = ["today", "-7d", "-30d", "this-week", "this-month", "this-year"] as const;

// A condition in words: "Tag ist Projekt", "Geändert in den letzten 7 Tagen".
export function simpleLabel(c: SimpleCond, t: T): string {
  switch (c.type) {
    case "tag":
      return t(`Tag ist ${c.value}`, `Tag is ${c.value}`);
    case "in":
      return t(`Bereich ist ${c.value}`, `Space is ${c.value}`);
    case "type": {
      const kind = typeName(c.value, t);
      return t(`Typ ist ${kind}`, `Type is ${kind}`);
    }
    case "creator":
      return c.value.toLowerCase() === "me" ? t("Erstellt von mir", "Created by me") : t(`Erstellt von ${c.value}`, `Created by ${c.value}`);
    default:
      return changedLabel(c.value, t);
  }
}
function changedLabel(value: string, t: T): string {
  const parts = splitDate(value);
  switch (parts.mode) {
    case "last": {
      const n = parts.n;
      if (n === 1)
        return {
          d: t("Geändert heute", "Changed today"),
          w: t("Geändert in der letzten Woche", "Changed in the last week"),
          m: t("Geändert im letzten Monat", "Changed in the last month"),
          y: t("Geändert im letzten Jahr", "Changed in the last year"),
        }[parts.unit];
      return {
        d: t(`Geändert in den letzten ${n} Tagen`, `Changed in the last ${n} days`),
        w: t(`Geändert in den letzten ${n} Wochen`, `Changed in the last ${n} weeks`),
        m: t(`Geändert in den letzten ${n} Monaten`, `Changed in the last ${n} months`),
        y: t(`Geändert in den letzten ${n} Jahren`, `Changed in the last ${n} years`),
      }[parts.unit];
    }
    case "preset":
      return {
        today: t("Geändert heute", "Changed today"),
        yesterday: t("Geändert gestern", "Changed yesterday"),
        "this-week": t("Geändert diese Woche", "Changed this week"),
        "last-week": t("Geändert letzte Woche", "Changed last week"),
        "this-month": t("Geändert diesen Monat", "Changed this month"),
        "last-month": t("Geändert letzten Monat", "Changed last month"),
        "this-year": t("Geändert dieses Jahr", "Changed this year"),
        "last-year": t("Geändert letztes Jahr", "Changed last year"),
      }[parts.preset];
    case "on":
      return t(`Geändert am ${parts.date}`, `Changed on ${parts.date}`);
    case "before":
      return t(`Geändert vor dem ${parts.date}`, `Changed before ${parts.date}`);
    case "after":
      return t(`Geändert nach dem ${parts.date}`, `Changed after ${parts.date}`);
    case "between":
      return t(`Geändert zwischen ${parts.from} und ${parts.to}`, `Changed between ${parts.from} and ${parts.to}`);
    default:
      return t(`Geändert: ${parts.value}`, `Changed: ${parts.value}`);
  }
}

function QuickConditions({ boot, conds, onChange, t }: { boot: FilterBoot; conds: SimpleCond[]; onChange: (next: SimpleCond[]) => void; t: T }) {
  const [picker, setPicker] = useState<SimpleKind | null>(null);
  const pickerId = useId();
  const chips = useRef<HTMLDivElement>(null);
  const close = (focusKind?: SimpleKind) => {
    setPicker(null);
    if (focusKind) chips.current?.querySelector<HTMLElement>(`[data-kind="${focusKind}"]`)?.focus();
  };
  return (
    <>
      {conds.length ? (
        <ul className="collection-chips flex flex-wrap gap-fixed-6 m-[0] p-[0] [list-style:none]" aria-label={t("Bedingungen", "Conditions")}>
          {conds.map((c, i) => {
            const label = simpleLabel(c, t);
            return (
              <li key={`${c.type}:${c.value}:${i}`} className="collection-chip inline-flex items-center gap-fixed-2 min-h-fixed-30 max-w-full p-[0_theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] rounded-control [background:var(--blue-light)] text-primary [font-size:var(--text-md)] [font-weight:500]">
                <span>{label}</span>
                <button type="button" aria-label={t(`„${label}“ entfernen`, `Remove “${label}”`)} onClick={() => onChange(removeSimple(conds, i))}>
                  <X size={12} weight="bold" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="sd-empty display-grid justify-items-center gap-fixed-6 text-center collection-empty-state">
          <Funnel size={22} aria-hidden="true" />
          <p>
            {t(
              "Noch keine Bedingung. Ohne Bedingung würde die Sammlung alles zeigen, was du lesen darfst – wähle unten, was hinein soll.",
              "No condition yet. Without one, the collection would show everything you can read – choose below what belongs in it.",
            )}
          </p>
        </div>
      )}
      {conds.length > 1 && <p className="collection-all-hint m-[0] [font-size:var(--text-sm)] text-muted-foreground">{t("Alle Bedingungen müssen zutreffen.", "All conditions must apply.")}</p>}
      <div ref={chips} className="collection-quick flex flex-wrap gap-fixed-6" role="group" aria-label={t("Bedingung hinzufügen", "Add a condition")}>
        {SIMPLE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            data-kind={kind}
            className={`toolbar-chip${picker === kind ? " open" : ""}`}
            aria-expanded={picker === kind}
            aria-controls={picker === kind ? pickerId : undefined}
            onClick={() => setPicker(picker === kind ? null : kind)}
          >
            <Plus size={12} weight="bold" aria-hidden="true" />
            <span className="toolbar-chip-text">{kindLabel(kind, t)}</span>
          </button>
        ))}
      </div>
      {picker && (
        <QuickPicker
          id={pickerId}
          kind={picker}
          boot={boot}
          t={t}
          onPick={(value) => {
            onChange(addSimple(conds, { type: picker, value }));
            close(picker);
          }}
          onClose={() => close(picker)}
        />
      )}
    </>
  );
}

// The small picker of one quick condition: its choices as buttons, with a
// filter field when there are many. Escape closes it (data-layer: not the
// dialog, modules/ui/ui/layer-host.ts).
function QuickPicker({ id, kind, boot, t, onPick, onClose }: { id: string; kind: SimpleKind; boot: FilterBoot; t: T; onPick: (value: string) => void; onClose: () => void }) {
  const [filter, setFilter] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const focusedKind = useRef<SimpleKind | null>(null);
  const options: { value: string; label: string }[] = (() => {
    switch (kind) {
      case "tag":
        return [...new Set((boot.taxonomy?.tags ?? []).map((x) => x.name))].map((n) => ({ value: n, label: `#${n}` }));
      case "in":
        return [...new Set(boot.spaces.map((s) => s.name))].map((n) => ({ value: n, label: n }));
      case "type":
        return QUICK_TYPES.map((x) => ({ value: x, label: typeName(x, t) }));
      case "updated": {
        // Short in the picker; the chip says "Geändert …".
        const short = {
          today: t("Heute", "Today"),
          "-7d": t("Letzte 7 Tage", "Last 7 days"),
          "-30d": t("Letzte 30 Tage", "Last 30 days"),
          "this-week": t("Diese Woche", "This week"),
          "this-month": t("Dieser Monat", "This month"),
          "this-year": t("Dieses Jahr", "This year"),
        } satisfies Record<(typeof QUICK_DATES)[number], string>;
        return QUICK_DATES.map((x) => ({ value: x, label: short[x] }));
      }
      default: {
        const people = [...new Set([boot.user, ...boot.members].map((m) => m.name))].filter((n) => n && n !== boot.user.name);
        return [{ value: "me", label: t("Mir", "Me") }, ...people.map((n) => ({ value: n, label: n }))];
      }
    }
  })();
  const many = options.length > 8;
  const shown = filter.trim() ? options.filter((o) => o.label.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())) : options;
  useLayoutSync(() => {
    if (focusedKind.current === kind) return;
    focusedKind.current = kind;
    box.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [kind]);
  const empty =
    kind === "tag"
      ? t("Noch keine Tags im Arbeitsbereich.", "No tags in the workspace yet.")
      : kind === "in"
        ? t("Keine Bereiche.", "No spaces.")
        : t("Nichts gefunden.", "Nothing found.");
  return (
    <div
      ref={box}
      id={id}
      className="collection-picker display-grid gap-fixed-8 p-fixed-10 [background:var(--surface)]"
      role="group"
      aria-label={kindLabel(kind, t)}
      data-layer=""
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {many && (
        <input
          className="collection-input collection-picker-filter"
          value={filter}
          placeholder={t("Filtern …", "Filter …")}
          aria-label={t("Auswahl filtern", "Filter the choices")}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            // Enter takes the first choice instead of saving the dialog.
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (shown[0]) onPick(shown[0].value);
          }}
        />
      )}
      {shown.length ? (
        <div className="collection-picker-options flex flex-wrap gap-fixed-6 max-h-fixed-180 overflow-y-auto">
          {shown.map((o) => (
            <button key={o.value} type="button" className="collection-option min-h-fixed-30 p-[0_theme(--spacing-fixed-12)]" onClick={() => onPick(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
      ) : (
        <p className="collection-picker-empty m-[0] [font-size:var(--text-md)] text-muted-foreground">{filter.trim() ? t("Nichts gefunden.", "Nothing found.") : empty}</p>
      )}
    </div>
  );
}

// ---- The builder ----

const FIELDS: { type: CondType; de: string; en: string }[] = [
  { type: "tag", de: "Tag", en: "Tag" },
  { type: "creator", de: "Erstellt von", en: "Created by" },
  { type: "editor", de: "Zuletzt geändert von", en: "Last edited by" },
  { type: "prop", de: "Eigenschaft", en: "Property" },
  { type: "created", de: "Erstellt am", en: "Created" },
  { type: "updated", de: "Geändert am", en: "Updated" },
  { type: "type", de: "Art", en: "Type" },
  { type: "in", de: "Bereich", en: "Space" },
  { type: "title", de: "Titel enthält", en: "Title contains" },
  { type: "text", de: "Text enthält", en: "Text contains" },
];
const newCond = (boot: FilterBoot, type: CondType): Cond => {
  switch (type) {
    case "tag":
      return { type, value: boot.taxonomy?.tags[0]?.name ?? "" };
    case "creator":
    case "editor":
      return { type, value: "me" };
    case "created":
    case "updated":
      return { type, value: "-7d" };
    case "type":
      return { type, value: "document" };
    case "in":
      return { type, value: boot.spaces[0]?.name ?? "" };
    case "prop": {
      const def = boot.taxonomy?.properties[0];
      return { type, name: def?.name ?? "", value: "*" };
    }
    default:
      return { type, value: "" };
  }
};

// `empty`: the note while the outermost group has no condition (the query block shows nothing then, #1646).
export function GroupEditor({ boot, group, depth, onChange, onRemove, empty, t }: { empty?: string; boot: FilterBoot; group: BuilderGroup; depth: number; onChange: (g: BuilderGroup) => void; onRemove?: () => void; t: T }) {
  const set = (i: number, node: QueryNode) => onChange({ ...group, items: group.items.map((x, j) => (j === i ? node : x)) });
  const remove = (i: number) => onChange({ ...group, items: group.items.filter((_, j) => j !== i) });
  return (
    <fieldset className={`collection-group depth-${depth}`}>
      <legend className="sr-only">{depth ? t("Gruppe", "Group") : t("Bedingungen", "Conditions")}</legend>
      <div className="collection-group-head">
        <Select
          aria-label={t("Verknüpfung der Bedingungen", "How conditions combine")}
          value={group.type}
          onChange={(e) => {
            const type = e.target.value;
            if (type === "and" || type === "or") onChange({ ...group, type });
          }}
        >
          <option value="and">{t("Alle Bedingungen (UND)", "All conditions (AND)")}</option>
          <option value="or">{t("Mindestens eine (ODER)", "Any condition (OR)")}</option>
        </Select>
        <label className="checkbox-label collection-not">
          <input type="checkbox" checked={!!group.not} onChange={(e) => onChange({ ...group, not: e.target.checked || undefined })} />
          {t("Gruppe ausschließen (NICHT)", "Exclude group (NOT)")}
        </label>
        {onRemove && (
          <button type="button" className="icon-button" aria-label={t("Gruppe entfernen", "Remove group")} onClick={onRemove}>
            <Trash size={15} />
          </button>
        )}
      </div>
      {!group.items.length && <p className="muted collection-empty">{empty ?? t("Noch keine Bedingung – alle Seiten und Einträge.", "No condition yet – all pages and records.")}</p>}
      <ul className="collection-items display-grid gap-fixed-6 m-[0] p-[0] [list-style:none]">
        {group.items.map((item, i) => (
          <li key={i}>
            {isGroup(item) ? (
              <GroupEditor boot={boot} group={item} depth={depth + 1} onChange={(g) => set(i, g)} onRemove={() => remove(i)} t={t} />
            ) : (
              <CondEditor boot={boot} cond={item} onChange={(c) => set(i, c)} onRemove={() => remove(i)} t={t} />
            )}
          </li>
        ))}
      </ul>
      <div className="collection-group-actions">
        <button
          type="button"
          className="text-button"
          aria-label={t("Bedingung hinzufügen", "Add condition")}
          onClick={() => onChange({ ...group, items: [...group.items, newCond(boot, boot.taxonomy?.tags.length ? "tag" : "title")] })}
        >
          <Plus size={14} /> {t("Bedingung", "Condition")}
        </button>
        {depth < MAX_DEPTH && (
          <button
            type="button"
            className="text-button"
            aria-label={t("Gruppe hinzufügen", "Add group")}
            onClick={() => onChange({ ...group, items: [...group.items, { type: group.type === "and" ? "or" : "and", items: [newCond(boot, "tag")] }] })}
          >
            <Plus size={14} /> {t("Gruppe", "Group")}
          </button>
        )}
      </div>
    </fieldset>
  );
}

function CondEditor({ boot, cond, onChange, onRemove, t }: { boot: FilterBoot; cond: Cond; onChange: (c: Cond) => void; onRemove: () => void; t: T }) {
  const label = FIELDS.find((f) => f.type === cond.type);
  const what = label ? t(label.de, label.en) : cond.type;
  return (
    <div className="collection-cond p-fixed-6 rounded-control [background:var(--hover)]" role="group" aria-label={t(`Bedingung: ${what}`, `Condition: ${what}`)}>
      <Select aria-label={t("Wonach filtern", "Filter by")} value={cond.type} onChange={(e) => {
        const field = FIELDS.find((item) => item.type === e.target.value);
        if (field) onChange({ ...newCond(boot, field.type), ...(cond.not && { not: true }) });
      }}>
        {FIELDS.map((f) => (
          <option key={f.type} value={f.type}>
            {t(f.de, f.en)}
          </option>
        ))}
      </Select>
      <Select aria-label={t("Einschließen oder ausschließen", "Include or exclude")} value={cond.not ? "not" : "is"} onChange={(e) => onChange({ ...cond, not: e.target.value === "not" || undefined })}>
        <option value="is">{cond.type === "tag" ? t("hat", "has") : t("ist", "is")}</option>
        <option value="not">{cond.type === "tag" ? t("hat nicht", "has not") : t("ist nicht", "is not")}</option>
      </Select>
      <ValueEditor boot={boot} cond={cond} onChange={onChange} t={t} />
      <button type="button" className="icon-button" aria-label={t(`Bedingung ${what} entfernen`, `Remove condition ${what}`)} onClick={onRemove}>
        <X size={15} />
      </button>
    </div>
  );
}

function ValueEditor({ boot, cond, onChange, t }: { boot: FilterBoot; cond: Cond; onChange: (c: Cond) => void; t: T }) {
  const value = (v: string) => onChange({ ...cond, value: v });
  const withCurrent = (list: string[]) => (cond.value && !list.includes(cond.value) ? [cond.value, ...list] : list);
  switch (cond.type) {
    case "tag": {
      // A name stands for the tag of that name in every space (#136): once.
      const names = withCurrent([...new Set((boot.taxonomy?.tags ?? []).map((x) => x.name))]);
      return (
        <Select aria-label={t("Tag", "Tag")} value={cond.value} onChange={(e) => value(e.target.value)}>
          {!names.length && <option value="">{t("Keine Tags", "No tags")}</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              #{n}
            </option>
          ))}
        </Select>
      );
    }
    case "creator":
    case "editor": {
      const people = [...new Map([boot.user, ...boot.members].map((m) => [m.name, m])).keys()].filter((n) => n !== boot.user.name);
      const list = withCurrent(["me", ...people]);
      return (
        <Select aria-label={t("Person", "Person")} value={cond.value} onChange={(e) => value(e.target.value)}>
          {list.map((n) => (
            <option key={n} value={n}>
              {n === "me" ? t("mir", "me") : n}
            </option>
          ))}
        </Select>
      );
    }
    case "created":
    case "updated":
      return <DateEditor value={cond.value} onChange={value} t={t} />;
    case "type":
      return (
        <Select aria-label={t("Art", "Type")} value={cond.value} onChange={(e) => value(e.target.value)}>
          {withCurrent(["document", "database", "whiteboard", "record", "notebook", "journal", "folder"]).map((x) => (
            <option key={x} value={x}>
              {typeName(x, t)}
            </option>
          ))}
        </Select>
      );
    case "in": {
      const list = withCurrent(boot.spaces.map((s) => s.name));
      return (
        <Select aria-label={t("Bereich", "Space")} value={cond.value} onChange={(e) => value(e.target.value)}>
          {list.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
      );
    }
    case "prop":
      return <PropEditor boot={boot} cond={cond} onChange={onChange} t={t} />;
    default:
      return (
        <input
          className="collection-input"
          value={cond.value}
          maxLength={200}
          aria-label={cond.type === "title" ? t("Wörter im Titel", "Words in the title") : t("Wörter", "Words")}
          placeholder={t("Wörter", "Words")}
          onChange={(e) => value(e.target.value)}
        />
      );
  }
}
function DateEditor({ value, onChange, t }: { value: string; onChange: (v: string) => void; t: T }) {
  const parts = splitDate(value);
  const set = (p: DateParts) => onChange(joinDate(p));
  const today = new Date().toISOString().slice(0, 10);
  const presets = {
    today: t("heute", "today"),
    yesterday: t("gestern", "yesterday"),
    "this-week": t("diese Woche", "this week"),
    "last-week": t("letzte Woche", "last week"),
    "this-month": t("diesen Monat", "this month"),
    "last-month": t("letzten Monat", "last month"),
    "this-year": t("dieses Jahr", "this year"),
    "last-year": t("letztes Jahr", "last year"),
  } satisfies Record<string, string>;
  return (
    <span className="collection-date">
      <Select
        aria-label={t("Zeitraum", "Period")}
        value={parts.mode}
        onChange={(e) => {
          const mode = e.target.value;
          if (mode === "last") set({ mode, n: 7, unit: "d" });
          else if (mode === "preset") set({ mode, preset: "this-week" });
          else if (mode === "between") set({ mode, from: today, to: today });
          else if (mode === "custom") set({ mode, value: value });
          else if (isOneOf(["on", "before", "after"], mode)) set({ mode, date: today });
        }}
      >
        <option value="last">{t("in den letzten", "in the last")}</option>
        <option value="preset">{t("Zeitraum", "period")}</option>
        <option value="on">{t("am", "on")}</option>
        <option value="before">{t("vor dem", "before")}</option>
        <option value="after">{t("nach dem", "after")}</option>
        <option value="between">{t("zwischen", "between")}</option>
        <option value="custom">{t("Ausdruck", "expression")}</option>
      </Select>
      {parts.mode === "last" && (
        <>
          <input
            type="number"
            className="collection-input collection-number w-fixed-72"
            min={1}
            max={9999}
            value={parts.n}
            aria-label={t("Anzahl", "Number||count")}
            onChange={(e) => set({ ...parts, n: Number(e.target.value) || 1 })}
          />
          <Select aria-label={t("Einheit", "Unit")} value={parts.unit} onChange={(e) => {
            const unit = e.target.value;
            if (isOneOf(["d", "w", "m", "y"], unit)) set({ ...parts, unit });
          }}>
            <option value="d">{t("Tagen", "days")}</option>
            <option value="w">{t("Wochen", "weeks")}</option>
            <option value="m">{t("Monaten", "months")}</option>
            <option value="y">{t("Jahren", "years")}</option>
          </Select>
        </>
      )}
      {parts.mode === "preset" && (
        <Select aria-label={t("Zeitraum", "Period")} value={parts.preset} onChange={(e) => {
          const preset = e.target.value;
          if (isOneOf(DATE_PRESETS, preset)) set({ mode: "preset", preset });
        }}>
          {DATE_PRESETS.map((p) => (
            <option key={p} value={p}>
              {presets[p]}
            </option>
          ))}
        </Select>
      )}
      {(parts.mode === "on" || parts.mode === "before" || parts.mode === "after") && (
        <DatePart type="date" className="collection-input" value={parts.date} aria-label={t("Datum", "Date")} onChange={(e) => set({ ...parts, date: e.target.value })} />
      )}
      {parts.mode === "between" && (
        <>
          <DatePart type="date" className="collection-input" value={parts.from} aria-label={t("Von", "From||range")} onChange={(e) => set({ ...parts, from: e.target.value })} />
          <DatePart type="date" className="collection-input" value={parts.to} aria-label={t("Bis", "To||range")} onChange={(e) => set({ ...parts, to: e.target.value })} />
        </>
      )}
      {parts.mode === "custom" && (
        <input
          className="collection-input"
          value={parts.value}
          aria-label={t("Datumsausdruck, z. B. -30d oder 2026-03", "Date expression, e.g. -30d or 2026-03")}
          placeholder="-30d"
          onChange={(e) => set({ mode: "custom", value: e.target.value })}
        />
      )}
    </span>
  );
}

const OPS = {
  select: ["is", "set", "empty"],
  multiselect: ["is", "set", "empty"],
  number: ["is", "gt", "lt", "gte", "lte", "between", "set", "empty"],
  date: ["is", "gt", "lt", "between", "set", "empty"],
  checkbox: ["is"],
  person: ["is", "set", "empty"],
} satisfies Record<string, PropOp[]>;
const hasOperators = (kind: string): kind is keyof typeof OPS => Object.hasOwn(OPS, kind);
function PropEditor({ boot, cond, onChange, t }: { boot: FilterBoot; cond: Cond; onChange: (c: Cond) => void; t: T }) {
  const defs = boot.taxonomy?.properties ?? [];
  const def = defs.find((d) => d.name.toLocaleLowerCase() === (cond.name ?? "").toLocaleLowerCase());
  const type = def?.type ?? "text";
  const kind = type === "created_at" || type === "updated_at" ? "date" : type === "created_by" || type === "updated_by" ? "person" : type;
  const ops: PropOp[] = hasOperators(kind) ? OPS[kind] : ["is", "set", "empty"];
  const parts = splitPropValue(cond.value, !!cond.quoted);
  const op = ops.includes(parts.op) ? parts.op : "is";
  const set = (nextOp: PropOp, v: string, to?: string) => {
    const joined = joinPropValue(nextOp, v, to);
    const next: Cond = { ...cond, value: joined.value };
    if (joined.quoted) next.quoted = true;
    else delete next.quoted;
    onChange(next);
  };
  const opLabel = {
    is: kind === "text" || kind === "url" || kind === "email" || kind === "phone" ? t("enthält", "contains") : "=",
    contains: t("enthält", "contains"),
    gt: kind === "date" ? t("nach", "after") : ">",
    lt: kind === "date" ? t("vor", "before") : "<",
    gte: "≥",
    lte: "≤",
    between: t("zwischen", "between"),
    set: t("ist gesetzt", "is set"),
    empty: t("ist leer", "is empty"),
  } satisfies Record<PropOp, string>;
  const names = [...new Set(def || !cond.name ? defs.map((d) => d.name) : [cond.name, ...defs.map((d) => d.name)])];
  const input = (v: string, onValue: (v: string) => void, aria: string) => {
    if (kind === "select" || kind === "multiselect")
      return (
        <Select aria-label={aria} value={v} onChange={(e) => onValue(e.target.value)}>
          {[...(v && !def?.options.includes(v) ? [v] : []), ...(def?.options ?? [])].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      );
    if (kind === "checkbox")
      return (
        <Select aria-label={aria} value={/^(yes|ja|oui|true|1|x|on|wahr)$/i.test(v) ? "yes" : "no"} onChange={(e) => onValue(e.target.value)}>
          <option value="yes">{t("ja", "yes")}</option>
          <option value="no">{t("nein", "no")}</option>
        </Select>
      );
    return (
      <input
        className="collection-input"
        type={kind === "date" && /^\d{4}-\d{2}-\d{2}$|^$/.test(v) ? "date" : kind === "number" ? "number" : "text"}
        value={v}
        aria-label={aria}
        placeholder={kind === "person" ? t("Name oder me", "Name or me") : ""}
        onChange={(e) => onValue(e.target.value)}
      />
    );
  };
  return (
    <span className="collection-prop">
      <Select aria-label={t("Eigenschaft", "Property")} value={cond.name ?? ""} onChange={(e) => onChange({ type: "prop", name: e.target.value, value: "*", ...(cond.not && { not: true }) })}>
        {!names.length && <option value="">{t("Keine Eigenschaften", "No properties")}</option>}
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </Select>
      {ops.length > 1 && (
        <Select aria-label={t("Vergleich", "Comparison")} value={op} onChange={(e) => {
            const next = ops.find((op) => op === e.target.value);
            if (!next) return;
            const keep = op === "set" || op === "empty" ? "" : parts.value;
            // A choice of options starts with the first one.
            set(next, !keep && next === "is" && def?.options[0] ? def.options[0] : keep, parts.to);
          }}
        >
          {ops.map((o) => (
            <option key={o} value={o}>
              {opLabel[o]}
            </option>
          ))}
        </Select>
      )}
      {op !== "set" && op !== "empty" && input(parts.value, (v) => set(op, v, parts.to), t("Wert", "Value"))}
      {op === "between" && input(parts.to ?? "", (v) => set(op, parts.value, v), t("bis", "to||range"))}
    </span>
  );
}
