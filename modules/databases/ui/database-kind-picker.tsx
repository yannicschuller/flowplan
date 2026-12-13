"use client";
// What a new database starts as: tasks, documents, contacts, only a title, or one of
// the saved database templates. The last choice is remembered per device.
import { isOneOf } from "@/modules/shared/is-one-of";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useId } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { moduleShown, useHiddenModules } from "@/modules/feature-modules/feature-modules-client";

export const DATABASE_KIND_KEY = "flowplan-database-kind";
export type DatabaseChoice = "tasks" | "documents" | "contacts" | "flashcards" | "empty" | `template:${string}`;
type Template = { id: string; name: string; kind: string };

function isDatabaseChoice(value: string): value is DatabaseChoice {
  return isOneOf(["tasks", "documents", "contacts", "flashcards", "empty"], value) || value.startsWith("template:");
}

export function rememberedDatabaseKind(): DatabaseChoice {
  try {
    const stored = localStorage.getItem(DATABASE_KIND_KEY) || "";
    // Flashcards switched off since (#378): the default kind instead.
    if (stored === "flashcards" && !moduleShown("flashcards")) return "tasks";
    if (isDatabaseChoice(stored)) return stored;
  } catch {}
  return "tasks";
}
export function rememberDatabaseKind(choice: DatabaseChoice) {
  try {
    localStorage.setItem(DATABASE_KIND_KEY, choice);
  } catch {}
}
// The fields of page.create for a choice.
export function databaseChoicePayload(choice: DatabaseChoice) {
  return choice.startsWith("template:") ? { templateId: choice.slice(9) } : { databaseKind: choice };
}

function useDatabaseTemplates(workspaceId: string) {
  return usePanelQuery(["database-templates", workspaceId], async (signal) => {
    const list = await api<Template[]>(`/api/templates?workspace=${workspaceId}`, undefined, {}, signal);
    return list.filter((template) => template.kind === "database");
  });
}

export function DatabaseKindPicker({
  workspaceId,
  value,
  onChange,
}: {
  workspaceId: string;
  value: DatabaseChoice;
  onChange: (choice: DatabaseChoice, template?: Template) => void;
}) {
  const t = useT();
  const hiddenModules = useHiddenModules();
  const query = useDatabaseTemplates(workspaceId);
  const templates = query.data ?? [];
  // A choice made while loading takes priority over the remembered one.
  const missing = !query.isPending && value.startsWith("template:") && !templates.some((template) => `template:${template.id}` === value);
  const kinds = [
    { id: "tasks" as const, label: t("Aufgaben", "Tasks"), hint: t("Status, Priorität, Fälligkeit, Verantwortlich", "Status, priority, due date, assignee") },
    { id: "documents" as const, label: t("Dokumente", "Documents"), hint: t("Titel, Tags, Erstellt, Bearbeitet – Einträge öffnen als ganze Seite", "Title, tags, created, edited – records open as a full page") },
    {
      id: "contacts" as const,
      label: t("Kontakte", "Contacts"),
      hint: t("Name, Firma, E-Mail, Telefon, Adresse, Geburtstag – mit Profilseite, vCard und LDAP", "Name, company, e-mail, phone, address, birthday – with a profile page, vCard and LDAP"),
    },
    {
      id: "flashcards" as const,
      label: t("Lernkarten", "Flashcards"),
      hint: t("Vorderseite, Rückseite, Tags – mit der Ansicht „Lernen“ und Wiederholung in Abständen", "Front, back, tags – with the view “Study” and spaced repetition"),
    },
    { id: "empty" as const, label: t("Leer", "Empty"), hint: t("Nur ein Titel", "Only a title") },
    // Flashcards switched off (#378): no such kind, unless it is chosen.
  ].filter((kind) => kind.id !== "flashcards" || value === "flashcards" || !hiddenModules.includes("flashcards"));
  const hint = kinds.find((kind) => kind.id === value)?.hint || (value.startsWith("template:") ? t("Eine deiner gespeicherten Datenbank-Vorlagen", "One of your saved database templates") : undefined);
  const hintId = useId();
  // "Art" as one select – the kinds, then the saved database templates –
  // with the chosen one's fields as a line below (design review: five
  // segments wrapped into a centred 3 + 2). The "New page" dialog,
  // app/new-page-dialog.css.
  return (
    <div className="np-kind min-w-[0] p-[0] [border:0]">
      <label className="np-row-label [font-weight:500]" htmlFor={`${hintId}-select`}>
        {t("Art", "Kind")}
      </label>
      <Select
        ref={missing ? (select) => {
          if (select) onChange("tasks");
        } : undefined}
        id={`${hintId}-select`}
        className="np-kind-select"
        aria-label={t("Art der Datenbank", "Kind of database")}
        aria-describedby={hint ? hintId : undefined}
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          if (!isDatabaseChoice(next)) return;
          onChange(next, templates.find((template) => `template:${template.id}` === next));
        }}
      >
        {kinds.map((kind) => (
          <option key={kind.id} value={kind.id}>
            {kind.label}
          </option>
        ))}
        {templates.length > 0 && (
          <optgroup label={t("Deine Vorlagen", "Your templates")}>
            {templates.map((template) => (
              <option key={template.id} value={`template:${template.id}`}>
                {template.name}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
      {hint && (
        <small id={hintId} className="np-kind-hint col-2 [font-size:var(--text-sm)] [font-weight:400] text-muted-foreground">
          {hint}
        </small>
      )}
    </div>
  );
}
