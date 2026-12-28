"use client";
// The settings of a node in the side panel, built from its configuration
// schema in the catalogue (modules/workflows/catalog.ts, as JSON Schema): every
// property gets a control by its type – text with placeholders, number,
// yes/no, a choice, a list, a group – and the properties that name
// something in the workspace get the matching picker (database, property,
// page, space, person, record template), conditions their own editor.
import { useWorkspaceChanges } from "@/modules/ui/ui/use-workspace-changes";
import { formatDateTime } from "@/modules/ui/clock";
import { useId, useRef, useState, type ReactNode, useMemo } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { usePanelKey, usePanelQuery, useQuerySession } from "@/modules/ui/ui/query-boundary";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { Plus, Trash, Copy, ArrowsClockwise, Warning } from "@phosphor-icons/react";
import { z } from "zod";
import { Select } from "@/modules/ui/ui/select";
import { errorText } from "@/modules/platform/error-message";
import { isOneOf } from "@/modules/shared/is-one-of";
import { isConfigText } from "@/modules/workflows/node-schema";
import { nodeSpec } from "@/modules/workflows/catalog";
import { multiValueOperators, operatorNames, operatorsFor, valuelessOperators } from "@/modules/database-model/database-filters";
import { isRelativeOperator, relativeDateNames } from "@/modules/database-model/relative-dates";
import { SLA_STATES, SLA_STATE_TEXT } from "@/modules/shared/sla-schema";
import { comparedValues, withOperator, type Comparison } from "@/modules/workflows/conditions";
import type { WorkflowNode } from "@/modules/workflows/graph";
import type { Field } from "@/modules/shared/types";
import { NotifyMessageInput } from "./notify-message-input";
import { TemplateInput, type PickerContext } from "./template-input";
import { isUuid, recipientName, displayContext, type Credential, type Resources, type T, type Workspace, type WorkflowLabels, useStableT } from "./model";
import { api, Modal } from "@/modules/ui/ui/ui";
import type { DatabaseInfo } from "./use-databases";
import { useLocale } from "@/modules/i18n/ui/i18n";
import { DatabaseOptions, useDatabaseGroups } from "@/modules/database-model/ui/database-picker";
import { cn } from "@/modules/ui/cn";
import { CHECK, CHECKS, DIALOG, FIELD, FIELD_CAPTION, FIELD_ERROR, FIELD_LABEL, GROUP, INLINE, LIST_GROUP, STEP_ERROR, WARNING_BOX } from "./styles";

// A bordered box of the form: a block, a case, a condition.
const BOX = cn("flex gap-1.5 rounded-[0.5rem] border border-border p-2");
const CHIPS = cn("no-select m-0 flex list-none flex-wrap gap-1.5 p-0");
const CHIP = cn("inline-flex items-center gap-0.5 rounded-control border border-border bg-surface py-px pr-0.5 pl-2.25 text-sm-plus");
const CHIP_REMOVE = cn("icon-button size-5.5 p-0.75");
const LIST_ITEM = cn("flex items-start gap-1.5 [&>:first-child]:min-w-0 [&>:first-child]:flex-1");

type NodeConfig = WorkflowNode["config"];
type Schema = z.core.JSONSchema.BaseSchema;
const properties = (schema: Schema) =>
  Object.entries(schema.properties ?? {}).filter((entry): entry is [string, Schema] => z.util.isObject(entry[1]));

const schemas = new Map<string, Schema>();
export function configSchema(type: string): Schema {
  let s = schemas.get(type);
  if (!s) {
    const spec = nodeSpec(type);
    s = spec ? z.toJSONSchema(spec.config, { io: "input", unrepresentable: "any" }) : {};
    schemas.set(type, s);
  }
  return s;
}
// A new node's settings: the schema's defaults and a sensible start.
export function initialConfig(type: string, context: { database?: string } = {}): NodeConfig {
  const s = configSchema(type);
  const out: NodeConfig = {};
  for (const [k, p] of properties(s)) if (p.default !== undefined) out[k] = structuredClone(p.default);
  if (s.properties?.database && context.database && type.startsWith("trigger.record") ) out.database = context.database;
  if (type === "action.page.append") out.blocks = [{ type: "bullet", text: "" }];
  if (type === "notify.person") out.to = ["@actor"];
  if (type === "action.page.create") Object.assign(out, { parent: "", title: "" });
  if (type === "action.page.move") Object.assign(out, { page: "", parent: "" });
  if (type === "action.page.tag") Object.assign(out, { page: "", tags: [] });
  if (type === "action.task.create") Object.assign(out, { page: "", text: "", assignee: [] });
  if (type === "action.journal.append") Object.assign(out, { journal: "", content: "" });
  if (type === "action.journal.read") out.journal = "";
  if (type === "logic.if") out.condition = { kind: "group", join: "and", rules: [{ kind: "condition", left: "", op: "eq", value: "" }] };
  if (type === "action.record.find") out.filter = { kind: "group", join: "and", rules: [] };
  if (type === "logic.switch") out.cases = [{ id: newCaseId(), label: "", op: "eq", value: "" }];
  if (type === "logic.approval") out.approvers = ["@runner"];
  if (type === "notify.email") out.to = ["@runner"];
  if (type === "ai.classify") out.categories = [{ name: "", description: "" }];
  if (type === "ai.extract") out.fields = [{ name: "name", type: "text", description: "" }];
  // "PDF erzeugen" (#1207): the triggering record into its Files property.
  if (type === "action.pdf.create") Object.assign(out, { source: "record", save: "record", page: "", records: "", targetPage: "" });
  return out;
}
export const newCaseId = () => Math.random().toString(36).slice(2, 10);

// i18n-table: 1 – [German, English] pairs (names of the settings)
const KEY_TEXT: WorkflowLabels = {
  database: ["Datenbank", "Database"],
  includeForm: ["Auch Formularantworten", "Form answers too"],
  fields: ["Nur bei diesen Eigenschaften", "Only for these properties"],
  from: ["Von (Wert vorher)", "From (value before)"],
  to: ["Nach (neuer Wert)", "To (new value)"],
  field: ["Datumseigenschaft", "Date property"],
  offsetDays: ["Tage davor (−) oder danach (+)", "Days before (−) or after (+)"],
  time: ["Uhrzeit", "Time"],
  mode: ["Art", "Kind"],
  freq: ["Wiederholung", "Repeats"],
  interval: ["Alle … (Abstand)", "Every … (interval)"],
  weekday: ["Wochentag", "Weekday"],
  day: ["Tag im Monat", "Day of the month"],
  timeZone: ["Zeitzone", "Time zone"],
  scope: ["Wo", "Where"],
  kinds: ["Nur diese Seitentypen", "Only these page types"],
  what: ["Was sich ändert", "What changes"],
  tags: ["Tags (IDs)", "Tags (ids)"],
  on: ["Kommentare an", "Comments on"],
  inline: ["Auch Textkommentare", "Text comments too"],
  who: ["Wer", "Who"],
  people: ["Personen", "People"],
  inputs: ["Eingabefelder", "Input fields"],
  name: ["Name", "Name"],
  type: ["Typ", "Type"],
  required: ["Pflicht", "Required"],
  condition: ["Bedingungen", "Conditions"],
  values: ["Werte", "Values"],
  value: ["Wert", "Value"],
  result: ["Ergebnis", "Result"],
  message: ["Nachricht", "Message"],
  template: ["Eintragsvorlage", "Record template"],
  record: ["Eintrag (leer: der auslösende)", "Record (empty: the triggering one)"],
  onlyEmpty: ["Nur leere Eigenschaften füllen", "Fill empty properties only"],
  filter: ["Bedingungen", "Conditions"],
  sort: ["Sortierung", "Sort||noun"],
  direction: ["Richtung", "Direction"],
  limit: ["Höchstens", "At most"],
  parent: ["Elternseite", "Parent page"],
  title: ["Titel", "Title"],
  blocks: ["Inhalt", "Content"],
  page: ["Seite", "Page"],
  where: ["Position", "Position"],
  kind: ["Stelle", "Place||position"],
  heading: ["Überschrift", "Heading"],
  noDuplicate: ["Nicht doppelt (Link schon da: nichts anhängen)", "Not twice (link already there: append nothing)"],
  op: ["Aktion", "Action"],
  position: ["Position", "Position"],
  link: ["Link in der Benachrichtigung", "Link in the notification"],
  channels: ["Kanäle", "Channels"],
  cases: ["Fälle", "Cases"],
  label: ["Bezeichnung", "Label"],
  list: ["Liste", "List"],
  parallel: ["Gleichzeitig höchstens", "At most at once"],
  amount: ["Dauer", "Duration"],
  unit: ["Einheit", "Unit"],
  until: ["Bis (Datum oder Zeitpunkt)", "Until (date or moment)"],
  weekdays: ["Nur an Werktagen", "Working days only"],
  approvers: ["Freigebende", "Approvers"],
  deadline: ["Frist", "Deadline"],
  onTimeout: ["Nach Ablauf der Frist", "When the deadline passes"],
  text: ["Text", "Text"],
  length: ["Länge", "Length"],
  language: ["Sprache", "Language"],
  languageCode: ["Sprachcode (z. B. de, en, fr)", "Language code (e.g. de, en, fr)"],
  source: ["Kategorien aus", "Categories from"],
  categories: ["Kategorien", "Categories"],
  description: ["Beschreibung", "Description"],
  multiple: ["Mehrere Kategorien erlaubt", "Several categories allowed"],
  unclear: ["Ausgang „unklar“, wenn keine passt", "Output “unclear” when none fits"],
  options: ["Auswahlwerte", "Choices"],
  system: ["Systemhinweis (optional)", "System hint (optional)"],
  prompt: ["Anweisung", "Prompt"],
  format: ["Antwort als", "Answer as"],
  maxTokens: ["Höchstens Tokens", "At most tokens"],
  temperature: ["Temperatur (0–2)", "Temperature (0–2)"],
  method: ["Methode", "Method"],
  url: ["Adresse (https://…, fester Host)", "Address (https://…, fixed host)"],
  query: ["Query-Parameter", "Query parameters"],
  headers: ["Header", "Headers"],
  bodyKind: ["Inhalt", "Body"],
  body: ["Inhalt", "Body"],
  credential: ["Zugangsdaten", "Credential"],
  timeoutSeconds: ["Zeitlimit (Sekunden)", "Time limit (seconds)"],
  failOnStatus: ["Fehler bei Status ab 400", "Fail on status 400 and above"],
  runInDry: ["Auch im Probelauf ausführen (nur GET)", "Also run in dry runs (GET only)"],
  subject: ["Betreff", "Subject"],
  webhook: ["Chat-Webhook", "Chat webhook"],
  address: ["E-Mail-Adresse", "E-mail address"],
  senders: ["Absender", "Senders"],
  journal: ["Journal", "Journal"],
  target: ["Wohin", "Where||target"],
  assignee: ["Person", "Person"],
  due: ["Fällig am (Datum oder Platzhalter)", "Due on (date or placeholder)"],
  maxLength: ["Höchstens Zeichen", "At most characters"],
  pattern: ["Muster (optional)", "Pattern (optional)"],
  overwrite: ["Titel ersetzen", "Replace the title"],
};
// Names that mean something else in another node.
// i18n-table: 1 – [German, English] pairs (names per node type)
const TYPE_KEY_TEXT: WorkflowLabels = {
  "ai.extract:fields": ["Felder", "Fields"],
  "ai.prompt:fields": ["Felder der JSON-Antwort", "Fields of the JSON answer"],
  "trigger.webhook:fields": ["Erwartete Felder (für die Platzhalter)", "Expected fields (for placeholders)"],
  "trigger.webhook:mode": ["Absicherung", "Protection"],
  "trigger.record.sla:level": ["Wenn die Frist", "When the deadline is"],
  "trigger.record.sla:target": ["Frist", "Target||time"],
  "trigger.flowlet.event:event": ["Ereignis", "Event"],
  "action.flowlet.run:action": ["Aktion", "Action"],
  "action.flowlet.run:properties": ["Eigenschaften, die sie schreibt", "Properties it writes"],
  "logic.wait:mode": ["Warten", "Wait"],
  "logic.foreach:mode": ["Reihenfolge", "Order"],
  "logic.foreach:limit": ["Höchstens Elemente", "At most items"],
  "logic.switch:value": ["Wert", "Value"],
  "ai.classify:field": ["Auswahleigenschaft", "Select property"],
  "trigger.mail.received:address": ["E-Mail-Eingang", "Inbound address"],
  "trigger.page.changed:wait": ["Warten nach der letzten Änderung", "Wait after the last change"],
  "notify.email:to": ["An", "To"],
  "notify.person:to": ["Empfänger", "Recipients"],
  "action.page.create:template": ["Seitenvorlage", "Page template"],
  "action.task.create:text": ["Aufgabe", "Task"],
  "action.task.create:heading": ["Unter der Überschrift (optional)", "Below the heading (optional)"],
  "action.journal.append:day": ["Tag", "Day"],
  "action.journal.append:date": ["Datum (Datum oder Platzhalter)", "Date (a date or placeholder)"],
  "action.journal.append:content": ["Inhalt (Markdown, mit Platzhaltern)", "Content (Markdown, with placeholders)"],
  "action.journal.append:place": ["Stelle", "Place||position"],
  "action.journal.append:heading": ["Überschrift im Tag", "Heading in the day"],
  "action.journal.read:day": ["Tag", "Day"],
  "action.journal.read:date": ["Datum (Datum oder Platzhalter)", "Date (a date or placeholder)"],
  "ai.title:target": ["Titel für", "Title for"],
  "ai.title:page": ["Seite (meist ein Platzhalter eines vorigen Schritts)", "Page (usually a placeholder of an earlier step)"],
  "ai.title:source": ["Titel aus", "Title from"],
  "ai.title:fields": ["Eigenschaften (leer: alle außer dem Titel)", "Properties (empty: all but the title)"],
  "ai.title:language": ["Sprache des Titels", "Language of the title"],
  "action.pdf.create:source": ["PDF aus", "PDF of"],
  "action.pdf.create:page": ["Seite (oder Platzhalter)", "Page (or placeholder)"],
  "action.pdf.create:children": ["Mit Unterseiten", "With sub-pages"],
  "action.pdf.create:records": ["Einträge (Platzhalter auf eine Liste, z. B. aus „Einträge finden“)", "Records (a placeholder on a list, e.g. from “Find records”)"],
  "action.pdf.create:view": ["Ansicht", "View"],
  "action.pdf.create:template": ["Layout", "Layout"],
  "action.pdf.create:preset": ["Druckvorlage", "Print preset"],
  "action.pdf.create:save": ["Ablegen", "Store"],
  "action.pdf.create:field": ["Dateien-Eigenschaft", "Files property"],
  "action.pdf.create:targetPage": ["Dokument (leer: die Seite selbst)", "Document (empty: the page itself)"],
  "action.pdf.create:replace": ["Vorhandene Dateien der Eigenschaft ersetzen", "Replace the property’s existing files"],
  "action.pdf.create:fileName": ["Dateiname (optional, mit Platzhaltern)", "File name (optional, with placeholders)"],
};
// i18n-table: 1 – [German, English] pairs (choices)
const ENUM_TEXT: WorkflowLabels = {
  "mode.reached": ["Erreicht", "Reached"],
  "level.risk": ["Gefährdet (Vorwarnung)", "At risk (warning)"],
  "level.missed": ["Verpasst", "Missed"],
  "target.any": ["Erste Antwort oder Lösung", "First response or resolution"],
  "target.response": ["Erste Antwort", "First response"],
  "target.resolution": ["Lösung", "Resolution"],
  "mode.overdue": ["Überfällig", "Overdue"],
  "freq.daily": ["Täglich", "Daily"],
  "freq.weekly": ["Wöchentlich", "Weekly"],
  "freq.monthly": ["Monatlich", "Monthly"],
  "what.title": ["Titel", "Title"],
  "what.content": ["Inhalt", "Content"],
  "on.pages": ["Seiten", "Pages"],
  "on.records": ["Einträge", "Records"],
  "who.any": ["Irgendwer", "Anyone"],
  "who.me": ["Ich", "Me"],
  "who.people": ["Diese Personen", "These people"],
  "who.editors": ["Bearbeitende des Workflows", "Editors of the workflow"],
  "who.members": ["Alle Mitglieder, die die Seite sehen", "All members who see the page"],
  "type.text": ["Text", "Text"],
  "type.number": ["Zahl", "Number"],
  "type.date": ["Datum", "Date"],
  "type.boolean": ["Ja/Nein", "Yes/no"],
  "type.auto": ["Automatisch", "Automatic"],
  "type.list": ["Liste", "List"],
  "type.paragraph": ["Absatz", "Paragraph"],
  "type.heading": ["Überschrift", "Heading"],
  "type.bullet": ["Aufzählung", "Bullet"],
  "type.task": ["Aufgabe", "Task"],
  "type.link": ["Seitenlink", "Page link"],
  "type.divider": ["Trennlinie", "Divider"],
  "result.succeeded": ["Erfolgreich", "Succeeded"],
  "result.failed": ["Als Fehler", "As failed"],
  "direction.asc": ["Aufsteigend", "Ascending"],
  "direction.desc": ["Absteigend", "Descending"],
  "kind.end": ["Am Ende", "At the end"],
  "kind.start": ["Am Anfang", "At the start"],
  "kind.heading": ["Unter einer Überschrift", "Below a heading"],
  "op.add": ["Hinzufügen", "Add"],
  "op.remove": ["Entfernen", "Remove"],
  "position.start": ["Als erste", "First||position"],
  "position.end": ["Als letzte", "Last||position"],
  "mode.empty": ["Nur leere Teile füllen", "Fill empty parts only"],
  "mode.append": ["Anhängen", "Append"],
  "channels.inbox": ["Posteingang", "Inbox"],
  "channels.push": ["Push", "Push"],
  "channels.email": ["E-Mail", "Email"],
  "channels.messenger": ["Chat-App", "Chat app"],
  "depth.children": ["Nur direkt darunter", "Directly below only"],
  "depth.all": ["Alles darunter", "Everything below"],
  "join.and": ["Alle Bedingungen", "All conditions"],
  "join.or": ["Eine der Bedingungen", "Any condition"],
  "mode.sequential": ["Nacheinander", "One after the other"],
  "mode.parallel": ["Parallel (bis 5)", "In parallel (up to 5)"],
  "mode.duration": ["Eine Dauer", "For a duration"],
  "mode.until": ["Bis zu einem Zeitpunkt", "Until a moment"],
  "mode.next": ["Bis zur nächsten Uhrzeit", "Until the next time of day"],
  "mode.signed": ["Signiert (empfohlen)", "Signed (recommended)"],
  "mode.token": ["Nur Token", "Token only"],
  "unit.minutes": ["Minuten", "Minutes"],
  "unit.hours": ["Stunden", "Hours"],
  "unit.days": ["Tage", "Days"],
  "onTimeout.timeout": ["Ausgang „Frist abgelaufen“", "Output “timed out”"],
  "onTimeout.rejected": ["Als abgelehnt", "As rejected"],
  "length.sentence": ["Ein Satz", "One sentence"],
  "length.short": ["Kurz (2–3 Sätze)", "Short (2–3 sentences)"],
  "length.paragraph": ["Ein Absatz", "One paragraph"],
  "length.bullets": ["Stichpunkte", "Bullet points"],
  "language.auto": ["Wie der Text", "Like the text"],
  "language.workflow": ["Sprache des Workflows", "The workflow’s language"],
  "language.fixed": ["Feste Sprache", "A fixed language"],
  "source.list": ["Eigener Liste", "A list of my own"],
  "source.field": ["Optionen einer Auswahleigenschaft", "The options of a select property"],
  "format.text": ["Text", "Text"],
  "format.json": ["JSON mit Feldern", "JSON with fields"],
  "type.select": ["Auswahl", "Choice"],
  "type.object": ["Gruppe", "Group"],
  "bodyKind.none": ["Kein Inhalt", "No body"],
  "bodyKind.json": ["JSON", "JSON"],
  "bodyKind.form": ["Formular", "Form"],
  "bodyKind.text": ["Text", "Text"],
  "senders.verified": ["Nur geprüfte Absender (SPF/DKIM/DMARC bestanden)", "Verified senders only (SPF/DKIM/DMARC passed)"],
  "senders.not_failed": ["Alle außer durchgefallenen", "All but failed ones"],
  "senders.any": ["Alle erlaubten Absender", "All allowed senders"],
  "target.page": ["In eine Seite", "Into a page"],
  "target.personal": ["In die eigene Aufgabenseite (Meine Aufgaben)", "Into the own task page (My tasks)"],
  "day.today": ["Heute", "Today"],
  "day.yesterday": ["Gestern", "Yesterday"],
  "day.date": ["Ein bestimmtes Datum", "A given date"],
  "place.end": ["Am Ende des Tages", "At the end of the day"],
  "place.heading": ["Unter einer Überschrift", "Below a heading"],
  "ai.title:target.record": ["Einen Eintrag", "A record"],
  "ai.title:target.page": ["Eine Seite", "A page"],
  "source.document": ["Dem Dokument (ohne Text: den Eigenschaften)", "The document (without text: the properties)"],
  "source.properties": ["Den Eigenschaften", "The properties"],
  "source.both": ["Dokument und Eigenschaften", "Document and properties"],
  "overwrite.default": ["Nur wenn leer oder ein Standardtitel", "Only if empty or a default title"],
  "overwrite.always": ["Immer", "Always"],
  "action.pdf.create:source.record": ["Einem Eintrag", "A record"],
  "action.pdf.create:source.page": ["Einer Seite", "A page"],
  "action.pdf.create:source.records": ["Einträgen eines vorigen Schritts", "Records of an earlier step"],
  "action.pdf.create:source.view": ["Den Einträgen einer Ansicht", "The records of a view"],
  "save.record": ["In der Dateien-Eigenschaft des Eintrags", "In the record’s Files property"],
  "save.page": ["Am Ende eines Dokuments", "At the end of a document"],
  "save.workflow": ["Nur weitergeben (Datei der Workflow-Seite)", "Pass on only (a file of the workflow page)"],
};
// i18n-table: 1 – [German, English] pairs (page types)
const KIND_TEXT = {
  document: ["Dokument", "Document"],
  database: ["Datenbank", "Database"],
  whiteboard: ["Whiteboard", "Whiteboard"],
  journal: ["Journal", "Journal"],
  dashboard: ["Dashboard", "Dashboard"],
  notebook: ["Notizbuch", "Notebook"],
} satisfies Record<string, [string, string]>;
// i18n-table: 1 – [German, English] pairs (weekdays)
const WEEKDAYS: [string, string][] = [
  ["Montag", "Monday"],
  ["Dienstag", "Tuesday"],
  ["Mittwoch", "Wednesday"],
  ["Donnerstag", "Thursday"],
  ["Freitag", "Friday"],
  ["Samstag", "Saturday"],
  ["Sonntag", "Sunday"],
];
// Internal settings of database rules opened in the canvas: not shown.
const HIDDEN = new Set(["notify.person:kind", "notify.person:ruleName"]);

const keyLabel = (key: string, t: T, type?: string) => {
  const own = type ? TYPE_KEY_TEXT[`${type}:${key}`] : undefined;
  if (own) return t(own[0], own[1]);
  return KEY_TEXT[key] ? t(KEY_TEXT[key][0], KEY_TEXT[key][1]) : key;
};
// A choice's name; "type:key.value" where a node names it differently.
const enumLabel = (key: string, value: string, t: T, type?: string) => {
  const pair = (type ? ENUM_TEXT[`${type}:${key}.${value}`] : undefined) ?? ENUM_TEXT[`${key}.${value}`];
  return pair ? t(pair[0], pair[1]) : value;
};
const typeOf = (s: Schema) => (Array.isArray(s.type) ? s.type[0] : s.type);

export type FormContext = {
  // The workflow page (resources, credentials, webhook addresses).
  pageId?: string;
  node: WorkflowNode;
  ws: Workspace;
  databases: Map<string, DatabaseInfo>;
  picker: PickerContext;
  // The database of the triggering record (for "the triggering record").
  triggerDatabase: string | null;
  disabled: boolean;
};

export function ConfigForm({ ctx, onChange }: { ctx: FormContext; onChange: (config: NodeConfig) => void }) {
  const t = useStableT();
  const schema = configSchema(ctx.node.type);
  const config = ctx.node.config;
  return (
    <div className="flex flex-col gap-3">
      {properties(schema).map(([key, s]) =>
        HIDDEN.has(`${ctx.node.type}:${key}`) || !visible(ctx.node.type, key, config) ? null : (
          <Property key={key} name={key} schema={s} value={config[key]} ctx={ctx} config={config} required={schema.required?.includes(key)} t={t} onChange={(v) => onChange(v === undefined ? omit(config, key) : { ...config, [key]: v })} />
        ),
      )}
    </div>
  );
}
const omit = (o: NodeConfig, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
// Settings that only matter for some choices.
function visible(type: string, key: string, c: NodeConfig) {
  if (type === "trigger.schedule") {
    if (key === "weekday") return c.freq === "weekly";
    if (key === "day") return c.freq === "monthly";
  }
  if (type === "trigger.mention" && key === "people") return c.who === "people";
  if ((type === "action.record.update" || type === "action.record.template") && key === "database") return !!String(c.record || "").trim();
  if (type === "logic.wait") {
    if (key === "amount" || key === "unit") return (c.mode || "duration") === "duration";
    if (key === "until") return c.mode === "until";
    if (key === "time") return c.mode === "until" || c.mode === "next";
    if (key === "weekdays") return c.mode === "next";
  }
  if (type === "logic.foreach" && key === "parallel") return c.mode === "parallel";
  if (type === "action.task.create" && key === "page") return c.target !== "personal";
  if (type === "action.journal.read" && key === "date") return c.day === "date";
  if (type === "action.journal.append") {
    if (key === "date") return c.day === "date";
    if (key === "heading") return c.place === "heading";
  }
  if (type === "logic.approval" && key === "onTimeout") return !!c.deadline;
  if (type === "ai.summarize" && key === "languageCode") return c.language === "fixed";
  if (type === "ai.classify") {
    if (key === "categories") return c.source !== "field";
    if (key === "database" || key === "field") return c.source === "field";
  }
  if (type === "ai.prompt" && key === "fields") return c.format === "json";
  // "KI: Titel erzeugen" (#845): a record's settings or a page's.
  if (type === "ai.title") {
    const page = c.target === "page";
    if (key === "page") return page;
    if (key === "record" || key === "source" || key === "fields") return !page;
    if (key === "database") return !page && !!String(c.record || "").trim();
    if (key === "languageCode") return c.language === "fixed";
  }
  // "PDF erzeugen" (#1207): the settings of the chosen source and target.
  if (type === "action.pdf.create") {
    const source = c.source || "record";
    if (key === "record") return source === "record";
    if (key === "page" || key === "children") return source === "page";
    if (key === "records") return source === "records";
    if (key === "view") return source === "view";
    if (key === "database") return source === "view" || (source === "record" && !!String(c.record || "").trim());
    if (key === "preset") return !c.template;
    if (key === "field" || key === "replace") return (c.save || "record") === "record";
    if (key === "targetPage") return c.save === "page";
  }
  if (type === "http.request" && (key === "bodyKind" || key === "body")) return (c.method || "GET") !== "GET" && (key === "bodyKind" || (c.bodyKind && c.bodyKind !== "none"));
  return true;
}

// Drafts can be incomplete. Read only the fields a control needs and retain siblings on edits.
const draft = (value: NodeConfig[string]): NodeConfig => z.util.isObject(value) ? value : {};
const list = (value: NodeConfig[string]): NodeConfig[string][] => Array.isArray(value) ? value : [];
const text = (value: NodeConfig[string]) => isConfigText(value) ? value : "";

function Property({ name, schema, value, onChange, ctx, config, required, t }: { name: string; schema: Schema; value: NodeConfig[string]; onChange: (v: NodeConfig[string]) => void; ctx: FormContext; config: NodeConfig; required?: boolean; t: T }) {
  const id = useId();
  const type = ctx.node.type;
  const label = keyLabel(name, t, type) + (required ? " *" : "");
  const db = (isConfigText(config.database) && config.database) || ctx.triggerDatabase || "";
  const info = ctx.databases.get(db);
  // Pickers for references.
  if (name === "database") return <Labeled id={id} label={label}><DatabaseSelect id={id} value={String(value || "")} ws={ctx.ws} disabled={ctx.disabled} onChange={onChange} t={t} /></Labeled>;
  if (name === "field" && type === "trigger.record.date")
    return <Labeled id={id} label={label}><FieldSelect id={id} fields={(info?.fields || []).filter((f) => ["date", "created_at", "updated_at"].includes(f.type))} value={String(value || "")} disabled={ctx.disabled} onChange={onChange} t={t} /></Labeled>;
  if (name === "fields" && type === "trigger.record.changed")
    return <CheckList label={label} options={(info?.fields || []).map((f) => [f.id, f.name])} value={list(value)} disabled={ctx.disabled} onChange={onChange} />;
  if (name === "template" && (type === "action.record.create" || type === "action.record.template"))
    return (
      <Labeled id={id} label={label}>
        <Select id={id} value={String(value || "")} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("Keine", "None")}</option>
          {(info?.templates || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      </Labeled>
    );
  if (name === "template" && type === "action.page.create") return <PageTemplateSelect id={id} label={label} value={String(value || "")} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "scope") return <ScopeEditor value={value} ws={ctx.ws} disabled={ctx.disabled} onChange={onChange} t={t} />;
  // Wave 2 (§6): their own editors.
  if (name === "cases" && type === "logic.switch") return <CasesEditor label={label} value={list(value)} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "approvers" && type === "logic.approval") return <Recipients label={label} value={list(value)} ctx={ctx} fields={info?.fields || []} onChange={onChange} t={t} noActor={false} />;
  if (name === "deadline" && type === "logic.approval") return <DeadlineEditor label={label} value={value} disabled={ctx.disabled} onChange={onChange} t={t} />;
  if (name === "to" && type === "notify.email") return <Recipients label={label} value={list(value)} ctx={ctx} fields={info?.fields || []} onChange={onChange} t={t} addresses />;
  if (name === "webhook" && type === "notify.chat") return <ResourceSelect id={id} label={label} kind="chatHooks" value={String(value || "")} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "address" && type === "trigger.mail.received") return <ResourceSelect id={id} label={label} kind="addresses" value={String(value || "")} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "journal" && type === "trigger.journal.day") return <ResourceSelect id={id} label={label} kind="journals" value={String(value || "")} ctx={ctx} onChange={onChange} t={t} />;
  // One journal to write into (#250): no "any journal".
  if (name === "journal" && (type === "action.journal.append" || type === "action.journal.read"))
    return <ResourceSelect id={id} label={label} kind="journals" value={String(value || "")} ctx={ctx} onChange={onChange} t={t} empty={t("Journal wählen …", "Choose a journal …")} />;
  if (name === "credential" && type === "http.request") return <CredentialSelect key={JSON.stringify([ctx.ws.workspaceId, ctx.pageId, ctx.node.id])} id={id} label={label} value={String(value || "")} url={String(config.url || "")} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "wait" && type === "trigger.page.changed") return <PageChangedWait id={id} label={label} value={value} what={config.what} disabled={ctx.disabled} onChange={onChange} t={t} />;
  if (name === "mode" && type === "trigger.webhook")
    return (
      <>
        <Generic name={name} label={label} schema={schema} value={value} ctx={ctx} onChange={onChange} t={t} />
        {value === "token" && (
          <p className={cn(WARNING_BOX, "flex items-start gap-1.75 text-sm-plus")}>
            <Warning aria-hidden /> {t("Wer die Adresse kennt, kann den Workflow starten. Nur wählen, wenn der Sender nicht signieren kann; höchstens 10 Aufrufe je Minute.", "Anyone who knows the address can start the workflow. Choose it only when the sender cannot sign; at most 10 calls a minute.")}
          </p>
        )}
        {!ctx.disabled && ctx.pageId && (
          <HookBox key={JSON.stringify([ctx.pageId, ctx.node.id])} pageId={ctx.pageId} nodeId={ctx.node.id} t={t} mode={value === "token" ? "token" : "signed"} />
        )}
      </>
    );
  // The properties a title is made from: all of the record's but the title.
  if (name === "fields" && type === "ai.title")
    return <CheckList label={label} options={(info?.fields || []).slice(1).map((f) => [f.id, f.name])} value={list(value)} disabled={ctx.disabled} onChange={onChange} />;
  if (name === "pattern" && type === "ai.title")
    return (
      <>
        <Generic name={name} label={label} schema={schema} value={value} ctx={ctx} onChange={onChange} t={t} />
        <small className="muted">{t("„…“ ist der erzeugte Teil, {Eigenschaft} der Wert einer Eigenschaft des Eintrags – z. B. „[{Kategorie}] …“.", "“…” is the generated part, {Property} the value of a property of the record – e.g. “[{Category}] …”.")}</small>
      </>
    );
  if (type === "action.pdf.create") {
    if (name === "field")
      return <Labeled id={id} label={label}><FieldSelect id={id} fields={(info?.fields || []).filter((f) => f.type === "files")} value={String(value || "")} disabled={ctx.disabled} empty={t("Die einzige Dateien-Eigenschaft", "The only Files property")} onChange={onChange} t={t} /></Labeled>;
    if (name === "view")
      return (
        <Labeled id={id} label={label}>
          <Select id={id} value={String(value || "")} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
            <option value="">{t("Ansicht wählen …", "Choose a view …")}</option>
            {(info?.views || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Labeled>
      );
    if (name === "template") return <PdfTemplateSelect id={id} label={label} value={String(value || "")} ctx={ctx} database={config.source === "page" ? null : db || null} onChange={onChange} t={t} />;
    if (name === "preset") return <PrintPresetSelect id={id} label={label} value={String(value || "")} ctx={ctx} onChange={onChange} t={t} />;
    if (name === "targetPage") return <PageRef label={label} value={String(value ?? "")} ctx={ctx} onChange={onChange} t={t} />;
  }
  if (name === "field" && type === "ai.classify")
    return <Labeled id={id} label={label}><FieldSelect id={id} fields={(info?.fields || []).filter((f) => f.type === "select" || f.type === "multiselect")} value={String(value || "")} disabled={ctx.disabled} onChange={onChange} t={t} /></Labeled>;
  if (name === "tags" && (type === "action.page.tag" || type === "trigger.page.tagged")) return <TagPicker label={keyLabel("tags", t).replace(/ \(IDs\)| \(ids\)/, "")} value={list(value)} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "kinds") return <CheckList label={label} options={Object.entries(KIND_TEXT).map(([k, v]) => [k, t(v[0], v[1])])} value={list(value)} disabled={ctx.disabled} onChange={onChange} />;
  if (name === "people") return <CheckList label={label} options={ctx.ws.members.map((m) => [m.id, m.name])} value={list(value)} disabled={ctx.disabled} onChange={onChange} />;
  if (name === "weekday")
    return (
      <Labeled id={id} label={label}>
        <Select id={id} value={String(value ?? 1)} disabled={ctx.disabled} onChange={(e) => onChange(Number(e.target.value))}>
          {WEEKDAYS.map((d, i) => <option key={i} value={i + 1}>{t(d[0], d[1])}</option>)}
        </Select>
      </Labeled>
    );
  if ((name === "condition" && type === "logic.if") || (name === "filter" && type === "action.record.find"))
    return <ConditionEditor label={label} value={value} fields={name === "filter" ? info?.fields || [] : null} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "values" && (type === "action.record.create" || type === "action.record.update"))
    return <ValuesEditor label={label} value={draft(value)} fields={info?.fields || []} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "blocks") return <BlocksEditor label={label} value={list(value)} ctx={ctx} onChange={onChange} t={t} />;
  // A formatted message with mentions and formulas (#330).
  if (name === "message" && type === "notify.person")
    return <NotifyMessageInput label={label} value={String(value ?? "")} picker={ctx.picker} members={ctx.ws.members} disabled={ctx.disabled} template={config.kind !== "automation"} onChange={onChange} />;
  if (name === "to" && type === "notify.person") return <Recipients label={label} value={list(value)} ctx={ctx} fields={info?.fields || []} onChange={onChange} t={t} />;
  // One person at most (#208).
  if (name === "assignee" && type === "action.task.create")
    return <Recipients label={label} value={list(value)} ctx={ctx} fields={info?.fields || []} onChange={onChange} t={t} single />;
  if ((name === "page" || name === "parent") && typeOf(schema) === "string")
    return <PageRef label={label} value={String(value ?? "")} ctx={ctx} onChange={onChange} t={t} />;
  if (name === "where" && type === "action.page.append") {
    const w = draft(value);
    return (
      <>
        <Labeled id={id} label={label}>
          <Select id={id} value={text(w.kind) || "end"} disabled={ctx.disabled} onChange={(e) => onChange({ ...w, kind: e.target.value })}>
            {["end", "start", "heading"].map((k) => <option key={k} value={k}>{enumLabel("kind", k, t)}</option>)}
          </Select>
        </Labeled>
        {w.kind === "heading" && (
          <Labeled id={`${id}-heading`} label={keyLabel("heading", t)}>
            <input id={`${id}-heading`} type="text" value={text(w.heading)} maxLength={200} disabled={ctx.disabled} onChange={(e) => onChange({ ...w, heading: e.target.value })} />
          </Labeled>
        )}
      </>
    );
  }
  if (name === "sort" && type === "action.record.find") {
    const s = draft(value);
    const direction = text(s.direction) || "asc";
    return (
      <Labeled id={id} label={label}>
        <div className={INLINE}>
          <FieldSelect id={id} fields={info?.fields || []} value={text(s.field)} disabled={ctx.disabled} empty={t("Nicht sortieren", "Do not sort")} onChange={(f) => onChange(f ? { field: f, direction } : undefined)} t={t} />
          {text(s.field) && (
            <Select aria-label={keyLabel("direction", t)} value={direction} disabled={ctx.disabled} onChange={(e) => onChange({ ...s, direction: e.target.value })}>
              <option value="asc">{enumLabel("direction", "asc", t)}</option>
              <option value="desc">{enumLabel("direction", "desc", t)}</option>
            </Select>
          )}
        </div>
      </Labeled>
    );
  }
  return <Generic name={name} label={label} schema={schema} value={value} ctx={ctx} onChange={onChange} t={t} />;
}

export function Labeled({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={FIELD}>
      <label className={FIELD_LABEL} htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

// Any other property by its schema.
function Generic({ name, label, schema, value, ctx, onChange, t }: { name: string; label: string; schema: Schema; value: NodeConfig[string]; ctx: FormContext; onChange: (v: NodeConfig[string]) => void; t: T }) {
  const id = useId();
  const type = typeOf(schema);
  if (schema.enum?.every(isConfigText) && type === "string")
    return (
      <Labeled id={id} label={label}>
        <Select id={id} value={String(value ?? schema.default ?? "")} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
          {schema.enum.map((v) => <option key={v} value={v}>{enumLabel(name, v, t, ctx.node.type)}</option>)}
        </Select>
        {name === "senders" && String(value ?? schema.default) === "verified" && (
          <small className="muted">
            {t(
              "Braucht INBOUND_MAIL_AUTHSERV_ID auf dem Server (die Kennung des eigenen Mailservers in Authentication-Results) – ohne gilt kein Absender als geprüft.",
              "Needs INBOUND_MAIL_AUTHSERV_ID on the server (your own mail server’s id in Authentication-Results) – without it no sender counts as verified.",
            )}
          </small>
        )}
      </Labeled>
    );
  if (type === "boolean")
    return (
      <label className={CHECK}>
        <input type="checkbox" checked={!!(value ?? schema.default)} disabled={ctx.disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
    );
  if (type === "integer" || type === "number")
    return (
      <Labeled id={id} label={label}>
        <input
          id={id}
          type="number"
          className="max-w-30"
          min={schema.minimum}
          max={schema.maximum}
          value={value === undefined || value === null ? "" : String(value)}
          placeholder={schema.default !== undefined ? String(schema.default) : ""}
          disabled={ctx.disabled}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      </Labeled>
    );
  if (type === "string") {
    // Ids and short codes are plain fields, longer texts take placeholders.
    if ((schema.maxLength ?? 0) >= 500)
      return <TemplateInput label={label} value={String(value ?? "")} picker={ctx.picker} disabled={ctx.disabled} multiline={["message", "text", "prompt", "body", "system", "content"].includes(name) || (name === "value" && ctx.node.type !== "logic.switch")} onChange={onChange} />;
    return (
      <Labeled id={id} label={label}>
        <input id={id} type={name === "time" ? "time" : "text"} value={String(value ?? "")} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value === "" && !schema.minLength ? undefined : e.target.value)} />
      </Labeled>
    );
  }
  if (type === "array" && z.util.isObject(schema.items)) {
    const items = list(value);
    if (schema.items.enum?.every(isConfigText))
      return <CheckList label={label} options={schema.items.enum.map((v) => [v, enumLabel(name, v, t)])} value={items} disabled={ctx.disabled} onChange={onChange} />;
    const item = schema.items;
    return (
      <fieldset className={LIST_GROUP}>
        <legend>{label}</legend>
        {items.map((v, i) => (
          <div className={LIST_ITEM} key={i}>
            {typeOf(item) === "object" ? (
              <div className={GROUP}>
                {properties(item).map(([k, s]) => (
                  <Generic key={k} name={k} label={keyLabel(k, t, ctx.node.type)} schema={s} value={draft(v)[k]} ctx={ctx} onChange={(x) => onChange(items.map((y, j) => (j === i ? { ...draft(y), [k]: x } : y)))} t={t} />
                ))}
              </div>
            ) : (
              <Generic name={name} label={`${label} ${i + 1}`} schema={item} value={v} ctx={ctx} onChange={(x) => onChange(items.map((y, j) => (j === i ? x : y)))} t={t} />
            )}
            {!ctx.disabled && (
              <button type="button" className="icon-button" aria-label={t(`${label} ${i + 1} entfernen`, `Remove ${label} ${i + 1}`)} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <Trash />
              </button>
            )}
          </div>
        ))}
        {!ctx.disabled && (
          <button type="button" className="button compact" onClick={() => onChange([...items, typeOf(item) === "object" ? defaults(item) : ""])}>
            <Plus /> {t("Hinzufügen", "Add")}
          </button>
        )}
      </fieldset>
    );
  }
  if (type === "object" && schema.properties)
    return (
      <fieldset className={GROUP}>
        <legend>{label}</legend>
        {properties(schema).map(([k, s]) => (
          <Generic key={k} name={k} label={keyLabel(k, t)} schema={s} value={draft(value)[k]} ctx={ctx} onChange={(x) => onChange({ ...draft(value), [k]: x })} t={t} />
        ))}
      </fieldset>
    );
  // Anything else as JSON.
  return (
    <Labeled id={id} label={label}>
      <textarea
        id={id}
        className="[font-family:var(--font-mono)] text-sm!"
        rows={3}
        defaultValue={JSON.stringify(value ?? null, null, 1)}
        disabled={ctx.disabled}
        onBlur={(e) => {
          try {
            onChange(JSON.parse(e.target.value));
          } catch {}
        }}
      />
    </Labeled>
  );
}
function defaults(s: Schema) {
  const out: NodeConfig = {};
  for (const [k, p] of properties(s)) out[k] = p.default ?? (typeOf(p) === "string" ? "" : undefined);
  return out;
}

function CheckList({ label, options, value, disabled, onChange }: { label: string; options: [string, string][]; value: NodeConfig[string][]; disabled: boolean; onChange: (v: NodeConfig[string][]) => void }) {
  return (
    <fieldset className={CHECKS}>
      <legend>{label}</legend>
      {options.map(([v, text]) => (
        <label key={v} className={CHECK}>
          <input type="checkbox" checked={value.includes(v)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...value, v] : value.filter((x) => x !== v))} />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function DatabaseSelect({ id, value, ws, disabled, onChange, t }: { id: string; value: string; ws: Workspace; disabled: boolean; onChange: (v: string) => void; t: T }) {
  const dbs = ws.pages.filter((p) => p.kind === "database");
  // Grouped by space, twins named apart (#520).
  const groups = useDatabaseGroups(dbs, { pages: ws.pages, spaces: ws.spaces });
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("Datenbank wählen …", "Choose a database …")}</option>
      {value && !dbs.some((d) => d.id === value) && <option value={value}>{t("Datenbank ohne Zugriff", "Database without access")}</option>}
      <DatabaseOptions groups={groups} selected={value} />
    </Select>
  );
}
export function FieldSelect({ id, fields, value, disabled, onChange, t, empty }: { id?: string; fields: Field[]; value: string; disabled: boolean; onChange: (v: string) => void; t: T; empty?: string }) {
  return (
    <Select id={id} aria-label={id ? undefined : t("Eigenschaft", "Property")} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty || t("Eigenschaft wählen …", "Choose a property …")}</option>
      {value && !fields.some((f) => f.id === value) && <option value={value}>{value}</option>}
      {fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </Select>
  );
}

export function ScopeEditor({ value, ws, disabled, onChange, t }: { value: NodeConfig["scope"]; ws: Workspace; disabled: boolean; onChange: (v: NodeConfig) => void; t: T }) {
  const id = useId();
  const v = draft(value);
  return (
    <fieldset className={GROUP}>
      <legend>{keyLabel("scope", t)}</legend>
      <Select
        aria-label={keyLabel("scope", t)}
        value={text(v.kind) || "workspace"}
        disabled={disabled}
        onChange={(e) => {
          const kind = e.target.value;
          onChange(kind === "space" ? { kind: "space", spaceId: ws.spaces[0]?.id || "" } : kind === "below" ? { kind: "below", pageId: "", depth: "children" } : { kind: "workspace" });
        }}
      >
        <option value="workspace">{t("Im ganzen Arbeitsbereich", "In the whole workspace")}</option>
        <option value="space">{t("In einem Bereich", "In one space")}</option>
        <option value="below">{t("Unter einer Seite", "Below a page")}</option>
      </Select>
      {v.kind === "space" && (
        <Labeled id={id} label={t("Bereich", "Space")}>
          <Select id={id} value={text(v.spaceId)} disabled={disabled} onChange={(e) => onChange({ kind: "space", spaceId: e.target.value })}>
            {ws.spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Labeled>
      )}
      {v.kind === "below" && (
        <>
          <Labeled id={id} label={t("Seite", "Page")}>
            <PageSelect id={id} value={text(v.pageId)} ws={ws} disabled={disabled} onChange={(pageId) => onChange({ ...v, pageId })} t={t} />
          </Labeled>
          <Select aria-label={t("Tiefe", "Depth")} value={text(v.depth) || "children"} disabled={disabled} onChange={(e) => onChange({ ...v, depth: e.target.value === "all" ? "all" : "children" })}>
            <option value="children">{enumLabel("depth", "children", t)}</option>
            <option value="all">{enumLabel("depth", "all", t)}</option>
          </Select>
        </>
      )}
    </fieldset>
  );
}

export function PageSelect({ id, value, ws, disabled, onChange, t }: { id?: string; value: string; ws: Workspace; disabled: boolean; onChange: (v: string) => void; t: T }) {
  // Pages by space, indented below their parents.
  const options = (() => {
    const out: { id: string; label: string; group: string }[] = [];
    const kids = new Map<string | null, typeof ws.pages>();
    const ids = new Set(ws.pages.map((p) => p.id));
    for (const p of ws.pages) {
      const key = p.parent_id && ids.has(p.parent_id) ? p.parent_id : `space:${p.space_id}`;
      const list = kids.get(key);
      if (list) list.push(p);
      else kids.set(key, [p]);
    }
    const walk = (key: string, depth: number, group: string) => {
      for (const p of kids.get(key) || []) {
        if (p.kind === "workflow") continue;
        out.push({ id: p.id, label: `${"  ".repeat(depth)}${p.title || t("Ohne Titel", "Untitled")}`, group });
        if (depth < 6) walk(p.id, depth + 1, group);
      }
    };
    for (const s of ws.spaces) walk(`space:${s.id}`, 0, s.name);
    return out;
  })();
  return (
    <Select id={id} aria-label={id ? undefined : t("Seite", "Page")} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("Seite wählen …", "Choose a page …")}</option>
      {value && isUuid(value) && !options.some((o) => o.id === value) && <option value={value}>{t("Seite ohne Zugriff", "Page without access")}</option>}
      {ws.spaces.map((s) => (
        <optgroup key={s.id} label={s.name}>
          {options.filter((o) => o.group === s.name).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}

// A page: chosen from the tree, or a placeholder ({{Trigger.page.parent}}).
function PageRef({ label, value, ctx, onChange, t }: { label: string; value: string; ctx: FormContext; onChange: (v: string) => void; t: T }) {
  const id = useId();
  const [mode, setMode] = useState<"page" | "placeholder">(!value || isUuid(value) ? "page" : "placeholder");
  const chosen = mode === "page";
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      <div className="flex flex-wrap gap-3 text-md" role="radiogroup" aria-label={label}>
        <label className="inline-flex flex-row items-center gap-1.25 [&_input]:w-auto">
          <input type="radio" name={id} checked={chosen} disabled={ctx.disabled} onChange={() => (setMode("page"), onChange(""))} /> {t("Seite wählen", "Choose a page")}
        </label>
        <label className="inline-flex flex-row items-center gap-1.25 [&_input]:w-auto">
          <input type="radio" name={id} checked={!chosen} disabled={ctx.disabled} onChange={() => (setMode("placeholder"), onChange(""))} /> {t("Aus Platzhalter", "From a placeholder")}
        </label>
      </div>
      {chosen ? (
        <PageSelect value={value} ws={ctx.ws} disabled={ctx.disabled} onChange={onChange} t={t} />
      ) : (
        <TemplateInput label={t("Platzhalter oder Seiten-ID", "Placeholder or page id")} value={value} picker={ctx.picker} disabled={ctx.disabled} onChange={onChange} />
      )}
    </fieldset>
  );
}

const comparison = (c: NodeConfig): NodeConfig & Comparison => ({
  ...c,
  op: text(c.op),
  value: text(c.value),
  values: Array.isArray(c.values) ? c.values.filter(isConfigText) : undefined,
  to: isConfigText(c.to) ? c.to : undefined,
  days: z.number().optional().catch(undefined).parse(c.days),
});
// What an operator compares with: one value, several ("is any of"), a
// second one ("is between") or a period with its days, as in the filter
// editor (modules/databases/ui/database-filter-editor.tsx), all with placeholders.
function ComparedWith({ label, value, field, ctx, onChange, t }: { label: string; value: NodeConfig; field?: Field; ctx: FormContext; onChange: (v: NodeConfig) => void; t: T }) {
  const input = { picker: ctx.picker, disabled: ctx.disabled };
  const c = comparison(value);
  if (valuelessOperators.has(c.op)) return null;
  if (multiValueOperators.has(c.op)) return <ComparedValues label={label} value={comparedValues(c)} field={field} ctx={ctx} onChange={(values) => onChange({ ...value, value: "", values })} t={t} />;
  if (isRelativeOperator(c.op)) {
    const counted = c.value === "past_days" || c.value === "next_days";
    return (
      <>
        <Select
          aria-label={`${label} – ${t("Relativer Zeitraum", "Relative period")}`}
          value={c.value || ""}
          disabled={ctx.disabled}
          onChange={(e) => onChange({ ...value, value: e.target.value, days: ["past_days", "next_days"].includes(e.target.value) ? c.days || 30 : undefined })}
        >
          {!Object.hasOwn(relativeDateNames, c.value || "") && <option value={c.value || ""}>{c.value || t("Auswählen …", "Select …")}</option>}
          {Object.entries(relativeDateNames).map(([key, name]) => (
            <option key={key} value={key}>
              {t(name)}
            </option>
          ))}
        </Select>
        {counted && (
          <input
            type="number"
            className="max-w-30"
            aria-label={`${label} – ${t("Anzahl Tage", "Number of days")}`}
            min={1}
            max={36600}
            step={1}
            value={c.days ?? ""}
            disabled={ctx.disabled}
            onChange={(e) => onChange({ ...value, days: e.target.value ? Math.min(36600, Math.max(1, Math.round(Number(e.target.value)))) : undefined })}
          />
        )}
      </>
    );
  }
  return (
    <>
      <TemplateInput label={label} value={c.value || ""} {...input} onChange={(v) => onChange({ ...value, value: v })} />
      {c.op === "between" && <TemplateInput label={t("Bis", "To||range")} value={c.to || ""} {...input} onChange={(to) => onChange({ ...value, to })} />}
    </>
  );
}
// Several values: the property's choices to tick, any others as texts.
function ComparedValues({ label, value, field, ctx, onChange, t }: { label: string; value: string[]; field?: Field; ctx: FormContext; onChange: (v: NodeConfig[string][]) => void; t: T }) {
  const choices: [string, string][] =
    field?.type === "select" || field?.type === "multiselect"
      ? (field.options || []).map((o) => [o, o])
      : field && ["person", "created_by", "updated_by"].includes(field.type)
        ? ctx.ws.members.map((m) => [m.id, m.name])
        : field?.type === "sla"
          ? SLA_STATES.map((state) => [state, t(...SLA_STATE_TEXT[state])])
          : [];
  const shown = value.length || choices.length ? value : [""];
  const texts = shown.map((text, index) => ({ text, index })).filter(({ text }) => !choices.some(([v]) => v === text));
  return (
    <div className="flex min-w-0 flex-[1_1_100%] flex-col items-start gap-1.5">
      <CheckList label={label} options={choices} value={value} disabled={ctx.disabled} onChange={onChange} />
      {texts.map(({ text, index }, i) => (
        <div key={index} className={cn(LIST_ITEM, "items-end self-stretch")}>
          <TemplateInput label={t(`Wert ${i + 1}`, `Value ${i + 1}`)} value={text} picker={ctx.picker} disabled={ctx.disabled} onChange={(v) => onChange(shown.map((x, j) => (j === index ? v : x)))} />
          {!ctx.disabled && value.length > 0 && (
            <button type="button" className="icon-button" aria-label={t(`Wert ${i + 1} entfernen`, `Remove value ${i + 1}`)} onClick={() => onChange(value.filter((_, j) => j !== index))}>
              <Trash />
            </button>
          )}
        </div>
      ))}
      {!ctx.disabled && value.length < 100 && (
        <button type="button" className="button compact" onClick={() => onChange([...shown, ""])}>
          <Plus /> {t("Wert", "Value")}
        </button>
      )}
    </div>
  );
}

// Conditions with groups inside (and/or, two levels below the top, as the
// schema allows): each group has its own combination.
function ConditionEditor({ label, value, fields, ctx, onChange, t }: { label: string; value: NodeConfig["condition"]; fields: Field[] | null; ctx: FormContext; onChange: (v: NodeConfig) => void; t: T }) {
  const g = z.util.isObject(value) ? value : { kind: "group", join: "and", rules: [] };
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      <GroupEditor group={g} depth={0} path={[]} fields={fields} ctx={ctx} onChange={onChange} t={t} />
    </fieldset>
  );
}
function GroupEditor({ group: g, depth, path, fields, ctx, onChange, onRemove, t }: { group: NodeConfig; depth: number; path: number[]; fields: Field[] | null; ctx: FormContext; onChange: (v: NodeConfig) => void; onRemove?: () => void; t: T }) {
  const rules = list(g.rules);
  const join = text(g.join) || "and";
  const set = (i: number, c: NodeConfig) => onChange({ ...g, rules: rules.map((r, j) => (j === i ? c : r)) });
  const name = (i: number) => [...path, i + 1].join(".");
  return (
    <div className={cn("wf-cond-group flex flex-col gap-2", `depth-${depth}`, (depth === 1 || depth === 2) && "border-s-2 border-s-primary py-2 pr-0 pl-2.5")}>
      {(rules.length > 1 || depth > 0) && (
        <div className={INLINE}>
          <Select aria-label={depth ? t(`Gruppe ${path.join(".")}: Verknüpfung`, `Group ${path.join(".")}: combination`) : t("Verknüpfung", "Combination")} value={join} disabled={ctx.disabled} onChange={(e) => onChange({ ...g, join: e.target.value === "or" ? "or" : "and" })}>
            <option value="and">{enumLabel("join", "and", t)}</option>
            <option value="or">{enumLabel("join", "or", t)}</option>
          </Select>
          {onRemove && !ctx.disabled && (
            <button type="button" className="icon-button" aria-label={t(`Gruppe ${path.join(".")} entfernen`, `Remove group ${path.join(".")}`)} onClick={onRemove}>
              <Trash />
            </button>
          )}
        </div>
      )}
      {rules.map(draft).map((r, i) =>
        r.kind === "group" ? (
          <GroupEditor key={i} group={r} depth={depth + 1} path={[...path, i + 1]} fields={fields} ctx={ctx} onChange={(x) => set(i, x)} onRemove={() => onChange({ ...g, rules: rules.filter((_, j) => j !== i) })} t={t} />
        ) : (
          <div key={i} className={cn(BOX, "flex-wrap items-start [&>.wf-template]:flex-[1_1_100%]")}>
            {fields ? (
              <FieldSelect fields={fields} value={text(r.left)} disabled={ctx.disabled} onChange={(left) => set(i, { ...r, left })} t={t} />
            ) : (
              <TemplateInput label={t(`Bedingung ${name(i)}: Wert`, `Condition ${name(i)}: value`)} value={text(r.left)} picker={ctx.picker} disabled={ctx.disabled} onChange={(left) => set(i, { ...r, left })} />
            )}
            <Select aria-label={t(`Bedingung ${name(i)}: Vergleich`, `Condition ${name(i)}: comparison`)} value={text(r.op)} disabled={ctx.disabled} onChange={(e) => set(i, withOperator(comparison(r), e.target.value))}>
              {(fields ? operatorsFor(fields.find((f) => f.id === r.left)).map((op) => [op, operatorNames[op]]) : Object.entries(operatorNames)).map(([op, label]) => (
                <option key={op} value={op}>
                  {t(label)}
                </option>
              ))}
            </Select>
            <ComparedWith label={t(`Bedingung ${name(i)}: Vergleichswert`, `Condition ${name(i)}: compared with`)} value={r} field={fields?.find((f) => f.id === r.left)} ctx={ctx} onChange={(v) => set(i, v)} t={t} />
            {!ctx.disabled && (
              <button type="button" className="icon-button" aria-label={t(`Bedingung ${name(i)} entfernen`, `Remove condition ${name(i)}`)} onClick={() => onChange({ ...g, rules: rules.filter((_, j) => j !== i) })}>
                <Trash />
              </button>
            )}
          </div>
        ),
      )}
      {!ctx.disabled && (
        <div className={INLINE}>
          <button type="button" className="button compact" onClick={() => onChange({ ...g, rules: [...rules, { kind: "condition", left: "", op: "eq", value: "" }] })}>
            <Plus /> {t("Bedingung", "Condition")}
          </button>
          {depth < 2 && (
            <button type="button" className="button compact" onClick={() => onChange({ ...g, rules: [...rules, { kind: "group", join: join === "and" ? "or" : "and", rules: [{ kind: "condition", left: "", op: "eq", value: "" }] }] })}>
              <Plus /> {t("Gruppe", "Group")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Property → value, values with placeholders (fixed values of rules stay).
function ValuesEditor({ label, value, fields, ctx, onChange, t }: { label: string; value: NodeConfig; fields: Field[]; ctx: FormContext; onChange: (v: NodeConfig) => void; t: T }) {
  const free = fields.filter((f) => !(f.id in value) && !["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id"].includes(f.type));
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      {!fields.length && <p className="muted">{t("Zuerst die Datenbank wählen.", "Choose the database first.")}</p>}
      {Object.entries(value).map(([fid, v]) => {
        const name = fields.find((f) => f.id === fid)?.name || fid;
        return (
          <div key={fid} className={LIST_ITEM}>
            {isConfigText(v) ? (
              <TemplateInput label={name} value={v} picker={ctx.picker} disabled={ctx.disabled} onChange={(x) => onChange({ ...value, [fid]: x })} />
            ) : (
              <p className="m-0 text-md">
                <span className={FIELD_CAPTION}>{name}</span> <code>{JSON.stringify(v)}</code>
              </p>
            )}
            {!ctx.disabled && (
              <button type="button" className="icon-button" aria-label={t(`„${name}“ entfernen`, `Remove “${name}”`)} onClick={() => onChange(Object.fromEntries(Object.entries(value).filter(([k]) => k !== fid)))}>
                <Trash />
              </button>
            )}
          </div>
        );
      })}
      {!ctx.disabled && free.length > 0 && (
        <Select aria-label={t("Eigenschaft hinzufügen", "Add a property")} value="" onChange={(e) => e.target.value && onChange({ ...value, [e.target.value]: "" })}>
          <option value="">{t("+ Eigenschaft …", "+ Property …")}</option>
          {free.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </Select>
      )}
    </fieldset>
  );
}

function BlocksEditor({ label, value, ctx, onChange, t }: { label: string; value: NodeConfig[string][]; ctx: FormContext; onChange: (v: NodeConfig[string][]) => void; t: T }) {
  const set = (i: number, b: NodeConfig) => onChange(value.map((x, j) => (j === i ? b : x)));
  const types = ["paragraph", "heading", "bullet", "task", "link", "divider"];
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      {value.map(draft).map((b, i) => (
        <div key={i} className={cn(BOX, "flex-col [&_.wf-inline]:items-center [&_.wf-inline]:justify-between")}>
          <div className={INLINE}>
            <Select aria-label={t(`Block ${i + 1}: Art`, `Block ${i + 1}: kind`)} value={text(b.type)} disabled={ctx.disabled} onChange={(e) => set(i, { ...b, type: e.target.value })}>
              {types.map((x) => <option key={x} value={x}>{enumLabel("type", x, t)}</option>)}
            </Select>
            {!ctx.disabled && (
              <button type="button" className="icon-button" aria-label={t(`Block ${i + 1} entfernen`, `Remove block ${i + 1}`)} onClick={() => onChange(value.filter((_, j) => j !== i))}>
                <Trash />
              </button>
            )}
          </div>
          {b.type === "link" ? (
            <TemplateInput label={t(`Block ${i + 1}: Seite`, `Block ${i + 1}: page`)} value={text(b.page)} picker={ctx.picker} disabled={ctx.disabled} onChange={(page) => set(i, { ...b, page })} />
          ) : b.type !== "divider" ? (
            <TemplateInput label={t(`Block ${i + 1}: Text`, `Block ${i + 1}: text`)} value={text(b.text)} picker={ctx.picker} disabled={ctx.disabled} multiline onChange={(text) => set(i, { ...b, text })} />
          ) : null}
        </div>
      ))}
      {!ctx.disabled && (
        <button type="button" className="button compact" onClick={() => onChange([...value, { type: "bullet", text: "" }])}>
          <Plus /> {t("Block", "Block")}
        </button>
      )}
    </fieldset>
  );
}

function Recipients({ label, value, ctx, fields, onChange, t, addresses = false, single = false }: { label: string; value: NodeConfig[string][]; ctx: FormContext; fields: Field[]; onChange: (v: NodeConfig[string][]) => void; t: T; addresses?: boolean; noActor?: boolean; single?: boolean }) {
  // `single`: one person (a task's assignee); remove it to choose another.
  const adding = !ctx.disabled && !(single && value.length >= 1);
  const locale = useLocale();
  const [free, setFree] = useState("");
  const freeId = useId();
  const dctx = useMemo(() => displayContext(ctx.picker.graph, locale, ctx.ws), [ctx.picker.graph, locale, ctx.ws]);
  const options: [string, string][] = [
    ["@actor", recipientName("@actor", ctx.ws, dctx, t)],
    ["@creator", recipientName("@creator", ctx.ws, dctx, t)],
    ["@runner", recipientName("@runner", ctx.ws, dctx, t)],
    ...fields.filter((f) => f.type === "person").map((f): [string, string] => [`field:${f.id}`, t(`Personen aus „${f.name}“`, `People from “${f.name}”`)]),
    ...ctx.ws.members.map((m): [string, string] => [m.id, m.name]),
  ];
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      <ul className={CHIPS}>
        {value.filter(isConfigText).map((r) => (
          <li key={r} className={CHIP}>
            <span>{options.find((o) => o[0] === r)?.[1] || recipientName(r, ctx.ws, dctx, t)}</span>
            {!ctx.disabled && (
              <button type="button" className={CHIP_REMOVE} aria-label={t("Entfernen", "Remove")} onClick={() => onChange(value.filter((x) => x !== r))}>
                <Trash />
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <Select aria-label={single ? t("Person wählen", "Choose a person") : t("Empfänger hinzufügen", "Add a recipient")} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">{single ? t("+ Person …", "+ Person …") : t("+ Empfänger …", "+ Recipient …")}</option>
          {options.filter((o) => !value.includes(o[0])).map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}
        </Select>
      )}
      {adding && (
        // An address (e-mail) or a placeholder on people or addresses.
        <div className={INLINE}>
          <TemplateInput
            id={freeId}
            label={addresses ? t("Adresse oder Platzhalter", "Address or placeholder") : t("Oder aus Platzhalter", "Or from a placeholder")}
            value={free}
            picker={ctx.picker}
            onChange={setFree}
          />
          <button type="button" className="button compact" disabled={!free.trim() || value.includes(free.trim())} onClick={() => (onChange([...value, free.trim()]), setFree(""))}>
            <Plus /> {t("Hinzufügen", "Add")}
          </button>
        </div>
      )}
    </fieldset>
  );
}

/* ---------- Wave 2 editors ---------- */

// The cases of "Switch": a label, a comparison and a value each, in order.
function CasesEditor({ label, value, ctx, onChange, t }: { label: string; value: NodeConfig[string][]; ctx: FormContext; onChange: (v: NodeConfig[string][]) => void; t: T }) {
  const set = (i: number, c: NodeConfig) => onChange(value.map((x, j) => (j === i ? c : x)));
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      {value.map(draft).map((c, i) => (
        <div key={text(c.id) || i} className={cn(BOX, "flex-col")}>
          <div className={INLINE}>
            <input className="flex-[1_1_6.25rem]" aria-label={t(`Fall ${i + 1}: Bezeichnung`, `Case ${i + 1}: label`)} placeholder={t(`Fall ${i + 1}`, `Case ${i + 1}`)} value={text(c.label)} maxLength={60} disabled={ctx.disabled} onChange={(e) => set(i, { ...c, label: e.target.value })} />
            <Select aria-label={t(`Fall ${i + 1}: Vergleich`, `Case ${i + 1}: comparison`)} value={text(c.op)} disabled={ctx.disabled} onChange={(e) => set(i, withOperator(comparison(c), e.target.value))}>
              {Object.entries(operatorNames).map(([op, label]) => (
                <option key={op} value={op}>
                  {t(label)}
                </option>
              ))}
            </Select>
            {!ctx.disabled && (
              <button type="button" className="icon-button" aria-label={t(`Fall ${i + 1} entfernen`, `Remove case ${i + 1}`)} onClick={() => onChange(value.filter((_, j) => j !== i))}>
                <Trash />
              </button>
            )}
          </div>
          <ComparedWith label={t(`Fall ${i + 1}: Vergleichswert`, `Case ${i + 1}: compared with`)} value={c} ctx={ctx} onChange={(v) => set(i, v)} t={t} />
        </div>
      ))}
      {!ctx.disabled && value.length < 20 && (
        <button type="button" className="button compact" onClick={() => onChange([...value, { id: newCaseId(), label: "", op: "eq", value: "" }])}>
          <Plus /> {t("Fall", "Case")}
        </button>
      )}
      <p className="muted small">{t("Der erste passende Fall gewinnt; sonst geht es über „sonst“ weiter.", "The first matching case wins; otherwise it goes on through “otherwise”.")}</p>
    </fieldset>
  );
}

function DeadlineEditor({ label, value: deadline, disabled, onChange, t }: { label: string; value: NodeConfig["deadline"]; disabled: boolean; onChange: (v: NodeConfig | undefined) => void; t: T }) {
  const id = useId();
  const value = z.util.isObject(deadline) ? deadline : undefined;
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      <label className={CHECK}>
        <input type="checkbox" checked={!!value} disabled={disabled} onChange={(e) => onChange(e.target.checked ? { amount: 2, unit: "days" } : undefined)} />
        <span>{t("Mit Frist", "With a deadline")}</span>
      </label>
      {value && (
        <div className={INLINE}>
          <input id={id} aria-label={t("Frist: Dauer", "Deadline: duration")} type="number" className="max-w-30" min={1} value={String(value.amount ?? "")} disabled={disabled} onChange={(e) => onChange({ ...value, amount: Math.max(1, Number(e.target.value) || 1) })} />
          <Select aria-label={t("Frist: Einheit", "Deadline: unit")} value={text(value.unit)} disabled={disabled} onChange={(e) => {
            const unit = e.target.value;
            if (isOneOf(["minutes", "hours", "days"], unit)) onChange({ ...value, unit });
          }}>
            {["minutes", "hours", "days"].map((u) => <option key={u} value={u}>{enumLabel("unit", u, t)}</option>)}
          </Select>
        </div>
      )}
    </fieldset>
  );
}

// Lists the workflow editor offers (webhooks, templates, tags): read when a
// field with them opens, and again when something changes in the workspace
// (#1827). Without an answer what is known stays.
function useOffered<T>(key: readonly unknown[], read: (signal: AbortSignal) => Promise<T>, enabled: boolean) {
  const queryClient = useQueryClient();
  const queryKey = usePanelKey(key);
  const { data, refetch } = usePanelQuery(key, read, enabled);
  // An answer under way may be older than the change.
  const reload = () => { queryClient.cancelQueries({ queryKey, exact: true }).then(() => refetch()).catch(console.error); };
  useWorkspaceChanges(reload, undefined, enabled);
  return { data, reload };
}

// What the editor may pick, per workflow page.
export function useResources(pageId: string | undefined) {
  const { data, reload } = useOffered(["workflow.resources", pageId], (signal) =>
    api<Resources>(`/api/workflows/${pageId}/resources`, undefined, {}, signal), !!pageId);
  return { res: data ?? null, reload };
}
function ResourceSelect({ id, label, kind, value, ctx, onChange, t, empty: emptyText }: { id: string; label: string; kind: keyof Resources; value: string; ctx: FormContext; onChange: (v: string) => void; t: T; empty?: string }) {
  const { res } = useResources(ctx.pageId);
  const items: [string, string][] =
    kind === "chatHooks"
      ? (res?.chatHooks || []).map((h) => [h.id, `${h.format === "json" ? "JSON" : h.format[0].toUpperCase() + h.format.slice(1)} · ${h.host}`])
      : kind === "addresses"
        ? (res?.addresses || []).map((a) => [a.id, `${a.label || t("Ohne Namen", "Unnamed")}${a.signed ? "" : t(" · ohne Signierschlüssel", " · without signing key")}`])
        : (res?.journals || []).filter((j) => !j.locked).map((j) => [j.id, j.title || t("Ohne Titel", "Untitled")]);
  const empty =
    emptyText ??
    (kind === "journals" ? t("Jedes Journal, das du siehst", "Any journal you see") : kind === "chatHooks" ? t("Webhook wählen …", "Choose a webhook …") : t("Adresse wählen …", "Choose an address …"));
  return (
    <Labeled id={id} label={label}>
      <Select id={id} value={value} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {value && !items.some((i) => i[0] === value) && <option value={value}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
        {items.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </Select>
      {res && !items.length && kind !== "journals" && (
        <small className="muted">
          {kind === "chatHooks"
            ? t("Noch kein Webhook für Workflows freigegeben: Eigentümer tun das in den Einstellungen unter Webhooks.", "No webhook released for workflows yet: owners do that in the settings under Webhooks.")
            : t("Noch keine Adresse, die an diesen Workflow geht: Eigentümer erstellen sie in den Einstellungen unter E-Mail-Eingang (Ziel: diese Seite).", "No address goes to this workflow yet: owners create one in the settings under Inbound e-mail (target: this page).")}
        </small>
      )}
    </Labeled>
  );
}

// "PDF erzeugen" (#1207): the standard layout or a PDF template of the
// workspace or of the source's database; the workspace's print presets.
function PdfTemplateSelect({ id, label, value, ctx, database, onChange, t }: { id: string; label: string; value: string; ctx: FormContext; database: string | null; onChange: (v: string) => void; t: T }) {
  const { res } = useResources(ctx.pageId);
  const items = (res?.pdfTemplates || []).filter((x) => !x.databaseId || x.databaseId === database);
  return (
    <Labeled id={id} label={label}>
      <Select id={id} value={value} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("Standardlayout", "Standard layout")}</option>
        {value && !items.some((x) => x.id === value) && <option value={value}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
        {items.map((x) => <option key={x.id} value={x.id}>{x.databaseId ? x.name : `${x.name} · ${t("Arbeitsbereich", "Workspace")}`}</option>)}
      </Select>
    </Labeled>
  );
}
function PrintPresetSelect({ id, label, value, ctx, onChange, t }: { id: string; label: string; value: string; ctx: FormContext; onChange: (v: string) => void; t: T }) {
  const { res } = useResources(ctx.pageId);
  const items = res?.printPresets || [];
  return (
    <Labeled id={id} label={label}>
      <Select id={id} value={value} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("Standard des Arbeitsbereichs", "The workspace’s default")}</option>
        {value && !items.some((x) => x.id === value) && <option value={value}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
        {items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
    </Labeled>
  );
}

// Credentials of the HTTP node: chosen by name; set and changed in a dialog,
// never shown again (§9.5).
function CredentialSelect({ id, label, value, url, ctx, onChange, t }: { id: string; label: string; value: string; url: string; ctx: FormContext; onChange: (v: string) => void; t: T }) {
  const session = useQuerySession();
  const client = useQueryClient();
  const key = ["workflow.credentials", ctx.pageId];
  const queryKey = usePanelKey(key);
  const scope = queryKey[2];
  const [editing, setEditing] = useState<{ credential: Credential | null; scope: typeof scope } | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  if (editing && (!session || editing.scope !== scope)) setEditing(null);
  // Once replaced, the draft never selects itself again, even if the owner
  // changes the node back before the request finishes.
  if (editing && selection !== null && selection !== value) setSelection(null);
  const activeForm = useRef<{ editing: typeof editing; apply: ((id: string) => void) | null } | null>(null);
  const credentials = usePanelQuery(key, (signal) =>
    api<{ credentials: Credential[] }>(`/api/workflows/${ctx.pageId}/credentials`, undefined, {}, signal), !!ctx.pageId);
  const list = credentials.isError ? [] : credentials.data?.credentials;
  const host = /^https?:\/\/([^/?#{}]+)/i.exec(url.trim())?.[1]?.toLowerCase() || "";
  const chosen = list?.find((c) => c.id === value);
  return (
    <Labeled id={id} label={label}>
      <div className={INLINE} ref={(element) => {
        // A late response belongs to the dialog that started it. Use the latest
        // node config only while the original choice is still editable.
        activeForm.current = element && editing ? { editing, apply: !ctx.disabled && selection !== null ? onChange : null } : null;
      }}>
        <Select id={id} value={value} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("Keine", "None")}</option>
          {value && !chosen && <option value={value}>{list ? t("Nicht (mehr) da", "Gone") : ""}</option>}
          {(list || []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.host}
            </option>
          ))}
        </Select>
        {session && !ctx.disabled && ctx.pageId && (
          <button type="button" className="button compact" onClick={() => {
            setEditing({ credential: chosen ?? null, scope });
            setSelection(value);
          }}>
            {chosen ? t("Ändern", "Change") : t("Neu", "New")}
          </button>
        )}
      </div>
      {chosen && host && chosen.host !== host && <small className={FIELD_ERROR}>{t(`Diese Zugangsdaten gelten nur für ${chosen.host}.`, `This credential only applies to ${chosen.host}.`)}</small>}
      {editing && session && ctx.pageId && (
        <CredentialDialog
          pageId={ctx.pageId}
          credential={editing.credential}
          disabled={ctx.disabled}
          selectionChanged={selection === null}
          signal={session.signal}
          host={host}
          onClose={() => setEditing(null)}
          onSaved={(cid) => {
            const current = activeForm.current;
            if (current?.editing !== editing || session.signal.aborted) return;
            setEditing(null);
            current.apply?.(cid || "");
          }}
          refresh={async () => {
            await client.cancelQueries({ queryKey });
            await client.invalidateQueries({ queryKey });
          }}
          t={t}
        />
      )}
    </Labeled>
  );
}
function CredentialDialog({ pageId, credential, disabled, selectionChanged, signal, host: suggested, onClose, onSaved, refresh, t }: {
  pageId: string;
  credential: Credential | null;
  disabled: boolean;
  selectionChanged: boolean;
  signal: AbortSignal;
  host: string;
  onClose: () => void;
  onSaved: (id: string | null) => void;
  refresh: () => Promise<void>;
  t: T;
}) {
  const [pending, setPending] = useState(false);
  const ids = { name: useId(), kind: useId(), host: useId(), a: useId(), b: useId() };
  const [name, setName] = useState(credential?.name || "");
  const [kind, setKind] = useState(credential?.kind || "bearer");
  const [host, setHost] = useState(credential?.host || suggested);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (disabled) return null;
  const hostChanged = !!credential && (credential.host !== host.trim().toLowerCase() || credential.kind !== kind);
  const secret = kind === "bearer" ? { token: a } : kind === "basic" ? { username: a, password: b } : { name: a, value: b };
  const filled = kind === "bearer" ? !!a : kind === "basic" ? !!(a || b) : !!(a && b);
  const save = async () => {
    setPending(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("/api/command", { action: "workflow.credential.set", pageId, id: credential?.id, name, kind, host: host.trim().toLowerCase(), ...(filled && { secret }) }, {}, signal);
      onSaved(r.id);
      await refresh();
    } catch (e) {
      setError(errorText(e));
      setPending(false);
    }
  };
  return (
    <Modal sheet open onClose={onClose} title={credential ? t("Zugangsdaten ändern", "Change the credential") : t("Neue Zugangsdaten", "New credential")}>
      <div className={DIALOG}>
        {selectionChanged && <p role="status" className={WARNING_BOX}>{t("Die Auswahl hat sich geändert. Speichern ändert die Auswahl nicht.", "The selection changed. Saving will keep the new selection.")}</p>}
        <p className="muted small">{t("Wird versiegelt gespeichert und nur an diesen Host gesendet; niemand sieht das Geheimnis wieder. Ein neuer Host braucht das Geheimnis neu.", "Stored sealed and sent to this host only; nobody sees the secret again. A new host needs the secret again.")}</p>
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={ids.name}>{t("Name", "Name")}</label>
          <input disabled={pending} id={ids.name} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={ids.kind}>{t("Art", "Kind")}</label>
          <Select disabled={pending} id={ids.kind} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="bearer">{t("Bearer-Token", "Bearer token")}</option>
            <option value="basic">{t("Benutzer und Passwort (Basic)", "User and password (Basic)")}</option>
            <option value="header">{t("Eigener Header", "Own header")}</option>
            <option value="query">{t("Query-Parameter", "Query parameter")}</option>
          </Select>
        </div>
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={ids.host}>{t("Host (z. B. api.github.com)", "Host (e.g. api.github.com)")}</label>
          <input disabled={pending} id={ids.host} value={host} maxLength={260} autoComplete="off" onChange={(e) => setHost(e.target.value)} />
        </div>
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={ids.a}>{kind === "bearer" ? t("Token", "Token") : kind === "basic" ? t("Benutzer", "User") : t("Name", "Name")}</label>
          <input disabled={pending} id={ids.a} type={kind === "bearer" ? "password" : "text"} value={a} autoComplete="off" placeholder={credential ? t("unverändert", "unchanged") : ""} onChange={(e) => setA(e.target.value)} />
        </div>
        {kind !== "bearer" && (
          <div className={FIELD}>
            <label className={FIELD_LABEL} htmlFor={ids.b}>{kind === "basic" ? t("Passwort", "Password") : t("Wert", "Value")}</label>
            <input disabled={pending} id={ids.b} type="password" value={b} autoComplete="new-password" placeholder={credential ? t("unverändert", "unchanged") : ""} onChange={(e) => setB(e.target.value)} />
          </div>
        )}
        {error && <p className={STEP_ERROR}>{error}</p>}
        <div className="modal-actions">
          {credential && (
            <button
              type="button"
              className="button danger"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await api("/api/command", { action: "workflow.credential.remove", pageId, id: credential.id }, {}, signal);
                  onSaved(null);
                  await refresh();
                } catch (e) {
                  setError(errorText(e));
                  setPending(false);
                }
              }}
            >
              {t("Entfernen", "Remove")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>{t("Abbrechen", "Cancel")}</button>
          <button type="button" className="button primary" disabled={pending || !name.trim() || !host.trim() || ((!credential || hostChanged) && !filled)} onClick={save}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

type HookAddress = { url: string | null; secret: string | null; lastUsedAt: number | null; lastError: string | null };

function HookBox({ pageId, nodeId, t, mode }: { pageId: string; nodeId: string; t: T; mode: "signed" | "token" }) {
  const client = useQueryClient();
  const session = useQuerySession();
  const key = ["workflow.hook", pageId, nodeId];
  const queryKey = usePanelKey(key);
  const rotating = useIsMutating({ mutationKey: queryKey }) > 0;
  const request = async (rotate: boolean, signal: AbortSignal) => {
    const result = await api<{ hook: HookAddress }>("/api/command", { action: "workflow.hook", pageId, nodeId, rotate }, {}, signal);
    return result.hook;
  };
  const address = usePanelQuery(key, (signal) => request(false, signal));
  const rotation = useMutation({
    mutationKey: queryKey,
    mutationFn: async () => {
      if (!session) throw new Error("Session ended");
      const updated = await request(true, session.signal);
      await client.cancelQueries({ queryKey });
      if (!session.signal.aborted && client.getQueryState(queryKey)) client.setQueryData(queryKey, updated);
    },
    gcTime: 0,
    retry: false,
    networkMode: "always",
  });
  const hook = rotation.isPending || rotating || !address.isSuccess || address.isFetching ? null : address.data;
  const error = (rotation.error || address.error)?.message;
  return (
    <div className="flex flex-col gap-2 rounded-[0.5rem] border border-border bg-surface px-2.5 py-2.25">
      {error && <p className={STEP_ERROR}>{error}</p>}
      {hook?.url && (
        <>
          <div className={FIELD}>
            <span className={FIELD_CAPTION}>{t("Adresse (POST)", "Address (POST)")}</span>
            <div className="flex items-center gap-1.5">
              <code className="min-w-0 flex-1 rounded-[0.3125rem] bg-background px-1.5 py-1 text-xs-plus wrap-anywhere">{hook.url}</code>
              <button type="button" className="icon-button" aria-label={t("Adresse kopieren", "Copy the address")} onClick={() => copyToClipboard(hook.url!)}>
                <Copy />
              </button>
            </div>
          </div>
          {mode === "signed" && hook.secret && (
            <div className={FIELD}>
              <span className={FIELD_CAPTION}>{t("Signiergeheimnis", "Signing secret")}</span>
              <div className="flex items-center gap-1.5">
                <code className="min-w-0 flex-1 rounded-[0.3125rem] bg-background px-1.5 py-1 text-xs-plus wrap-anywhere">{hook.secret}</code>
                <button type="button" className="icon-button" aria-label={t("Geheimnis kopieren", "Copy the secret")} onClick={() => copyToClipboard(hook.secret!)}>
                  <Copy />
                </button>
              </div>
              <small className="muted">
                {t(
                  "Header X-Flowplan-Timestamp (Unix-Sekunden) und X-Flowplan-Signature: sha256=HMAC-SHA256(Geheimnis, Zeitstempel + \".\" + Inhalt). Gilt nur aktiviert.",
                  "Headers X-Flowplan-Timestamp (Unix seconds) and X-Flowplan-Signature: sha256=HMAC-SHA256(secret, timestamp + \".\" + body). Works once activated.",
                )}
              </small>
            </div>
          )}
          <p className="muted small">
            {hook.lastUsedAt ? t(`Zuletzt aufgerufen: ${formatDateTime(new Date(hook.lastUsedAt), undefined)}`, `Last called: ${formatDateTime(new Date(hook.lastUsedAt), undefined)}`) : t("Noch nicht aufgerufen.", "Not called yet.")}
            {hook.lastError ? ` · ${hook.lastError}` : ""}
          </p>
          <button type="button" className="button compact" disabled={rotation.isPending} onClick={() => rotation.mutate()}>
            <ArrowsClockwise /> {t("Adresse neu erzeugen (die alte gilt sofort nicht mehr)", "New address (the old one stops working at once)")}
          </button>
        </>
      )}
    </div>
  );
}

// The saved document templates of "Create page" by name (stored by id). The
// configured title wins over the template's name (#213).
function PageTemplateSelect({ id, label, value, ctx, onChange, t }: { id: string; label: string; value: string; ctx: FormContext; onChange: (v: string) => void; t: T }) {
  const workspaceId = ctx.ws.workspaceId;
  const { data: templates } = useOffered(["workflow.templates", workspaceId], async (signal) => {
    const list = await api<{ id: string; name: string; kind: string }[]>(`/api/templates?workspace=${workspaceId}`, undefined, {}, signal);
    return list.filter((item) => item.kind === "document");
  }, !!workspaceId);
  return (
    <Labeled id={id} label={label}>
      <Select id={id} value={value} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("Keine", "None")}</option>
        {templates && value && !templates.some((x) => x.id === value) && <option value={value}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
        {(templates || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
      <small className="muted">
        {t(
          "Die Seite bekommt den Titel oben (mit Platzhaltern), auch mit Vorlage; den Namen der Vorlage nur, wenn der Titel leer bleibt.",
          "The page gets the title above (with placeholders), with a template as well; the template’s name only when the title comes out empty.",
        )}
      </small>
    </Labeled>
  );
}

// Tags by name (stored by id).
function TagPicker({ label, value, ctx, onChange, t }: { label: string; value: NodeConfig[string][]; ctx: FormContext; onChange: (v: NodeConfig[string][]) => void; t: T }) {
  const workspaceId = ctx.ws.workspaceId;
  const { data: tags = [] } = useOffered(["workflow.tags", workspaceId], async (signal) => {
    const result = await api<{ tags: { id: string; name: string }[] }>(`/api/tags?workspaceId=${workspaceId}`, undefined, {}, signal);
    return result.tags || [];
  }, !!workspaceId);
  const name = (id: string) => tags.find((x) => x.id === id)?.name || t("Tag ohne Zugriff", "Tag without access");
  return (
    <fieldset className={GROUP}>
      <legend>{label}</legend>
      <ul className={CHIPS}>
        {value.filter(isConfigText).map((id) => (
          <li key={id} className={CHIP}>
            <span>{name(id)}</span>
            {!ctx.disabled && (
              <button type="button" className={CHIP_REMOVE} aria-label={t(`„${name(id)}“ entfernen`, `Remove “${name(id)}”`)} onClick={() => onChange(value.filter((x) => x !== id))}>
                <Trash />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!ctx.disabled && (
        <Select aria-label={t("Tag hinzufügen", "Add a tag")} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">{t("+ Tag …", "+ Tag …")}</option>
          {tags.filter((x) => !value.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      )}
    </fieldset>
  );
}

// "Wait after the last change" of a page-changed trigger (#829): empty is the
// default (10 s while only the title changed, 2 minutes once the content did).
function PageChangedWait({ id, label, value, what, disabled, onChange, t }: { id: string; label: string; value: NodeConfig["wait"]; what: NodeConfig["what"]; disabled: boolean; onChange: (v: number | undefined) => void; t: T }) {
  const watched = Array.isArray(what) && what.length ? what : ["title", "content"];
  const standard = !watched.includes("content")
    ? t("Standard (10 Sek.)", "Default (10 s)")
    : !watched.includes("title")
      ? t("Standard (2 Min.)", "Default (2 min)")
      : t("Standard (Titel 10 Sek., Inhalt 2 Min.)", "Default (title 10 s, content 2 min)");
  const choices: [number, string][] = [
    [0, t("Sofort", "Right away")],
    [10, t("10 Sek.", "10 s")],
    [60, t("1 Min.", "1 min")],
    [120, t("2 Min.", "2 min")],
    [300, t("5 Min.", "5 min")],
  ];
  return (
    <Labeled id={id} label={label}>
      <Select id={id} value={Number.isFinite(value) ? String(value) : ""} disabled={disabled} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}>
        <option value="">{standard}</option>
        {choices.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </Select>
    </Labeled>
  );
}
