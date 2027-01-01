"use client";
import { counted } from "@/lib/counted";
import { NumberTextInput } from "./number-text-input";
import { useState } from "react";
import { formatClockTime } from "@/lib/clock";
import { Lightning, Plus, Trash, PencilSimple, FlowArrow, ArrowSquareOut } from "@phosphor-icons/react";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { api, reportError } from "./ui";
import { Select } from "./select";
import { NotifyTextInput } from "./notify-text-input";
import { useReportDirty } from "./settings-draft";
import { useChanged } from "./use-changed";
import type { Automation, AutomationAction, DatabaseSettings } from "@/lib/database-settings-schema";
import { doneRule, dueField } from "@/lib/database-settings-schema";
import { browserZone } from "@/lib/date-values";
import { conditionTimeZone, dateTypes, movedByOperator, operatorNames, valuelessOperators } from "@/lib/database-filters";
import { buttonLabel, isButton, withoutButtons } from "@/lib/record-button";
import { MovingDate } from "./moving-date";
import { DateField } from "./date-picker";
import type { Field, User } from "@/lib/types";
import { ScheduleFields, CreateActionFields, scheduleLabel, scheduledTrigger, createAction, type RowTemplateRef } from "./automation-schedule";
import { TaskActionFields, taskAction, taskLabel, taskProblems, type DatabaseRef } from "./automation-task";

type Props = {
  fields: Field[];
  settings: DatabaseSettings;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  save: (patch: Partial<DatabaseSettings> | Record<string, null>) => Promise<boolean>;
  // Whether a rule is being edited and not saved yet.
  onDirty?: (dirty: boolean) => void;
  // Record templates of the database, for scheduled rules.
  templates?: RowTemplateRef[];
  // The database page: "Open in canvas" makes a workflow page next to it.
  pageId?: string;
  // The workspace's databases, for "Aufgabe erstellen" into one (#380).
  databases?: DatabaseRef[];
  // Opens with a new rule for this button (#2087, "Automation einrichten").
  startButton?: string;
};
type Condition = Automation["conditions"][number];
// The comparisons of a condition; on dates also by their order (#1863).
const comparisonsFor = (field: Field): Condition["op"][] =>
  dateTypes.includes(field.type)
    ? ["eq", "neq", "before", "after", "on_or_before", "on_or_after", "empty", "notempty"]
    : ["eq", "neq", "contains", "empty", "notempty"];
const newId = () => crypto.randomUUID().slice(0, 12);
// The natural first value of a "set" action for a property.
const startValue = (f: Field | undefined): unknown =>
  !f ? "" : f.type === "date" ? "@today" : f.type === "person" ? "@actor" : f.type === "checkbox" ? true : f.type === "select" ? f.options?.[0] || "" : "";
const settable = (f: Field) => !["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "files", "relation", "checklist", "aliases", "button"].includes(f.type);

// "Apply template" with the default (or first) record template.
const templateAction = (templates: RowTemplateRef[]): AutomationAction => ({
  type: "template",
  template: (templates.find((x) => x.is_default) || templates[0])?.id || "",
  mode: "empty",
});

// A rule for a button (#2087): the record is done, as far as the database
// has a done rule; else the first property to set, or a notification.
function buttonRule(button: Field, fields: Field[], settings: DatabaseSettings): Automation {
  const done = doneRule(fields, settings);
  return {
    id: newId(),
    name: buttonLabel(button).slice(0, 120),
    enabled: true,
    trigger: { type: "button", field: button.id },
    conditions: [],
    actions: [done ? { type: "set", field: done.field.id, value: done.field.type === "checkbox" ? true : done.values[0] } : { type: "notify", to: "@creator", message: "" }],
  };
}

// Rules of a database: "When …, only if …, then …". Each rule can be
// switched off; suggestions fill in the usual cases.
// Opens a page of the workspace (the app follows the address).
const openPage = (id: string) => {
  window.dispatchEvent(new CustomEvent("flowplan:pages-changed"));
  window.location.hash = `page=${id}`;
};

export function DatabaseAutomations({ fields, settings, members, editable, save, onDirty, templates = [], pageId, databases = [], startButton }: Props) {
  const t = useT();
  const rules = settings.automations || [];
  const [draft, setDraft] = useState<Automation | null>(() => {
    const button = fields.find((f) => f.id === startButton && isButton(f));
    return button ? buttonRule(button, fields, settings) : null;
  });
  const [busy, setBusy] = useState(false);
  const status = doneRule(fields, settings);
  const dates = fields.filter((f) => f.type === "date");
  const people = fields.filter((f) => f.type === "person");

  const store = async (next: Automation[]) => {
    setBusy(true);
    try {
      return await save({ automations: next });
    } finally {
      setBusy(false);
    }
  };
  // The three usual rules, with this database's properties.
  const suggestions: { label: string; rule: () => Automation }[] = [];
  if (status && status.field.type === "select" && dates.length)
    suggestions.push({
      label: t(`Wenn ${status.field.name} → ${status.values[0]}, Datum setzen`, `When ${status.field.name} → ${status.values[0]}, set a date`),
      rule: () => ({
        id: newId(),
        name: t("Abschlussdatum setzen", "Set completion date"),
        enabled: true,
        trigger: { type: "changed", field: status.field.id, to: status.values[0] },
        conditions: [],
        actions: [{ type: "set", field: (dates.find((f) => /erledigt|abgeschlossen|done|closed|fertig|완료/i.test(f.name)) || dates[0]).id, value: "@today" }],
      }),
    });
  // The status (or another choice) property, e.g. "Status → Genehmigt".
  const choice =
    (status?.field.type === "select" ? status.field : undefined) ||
    fields.find((f) => f.type === "select" && /status|phase|stand|stage|state/i.test(f.name)) ||
    fields.find((f) => f.type === "select" && f.options?.length);
  const approved = choice?.options?.find((o) => /genehmigt|freigegeben|approved|accepted|bestätigt|zugesagt|gewonnen|won/i.test(o)) || choice?.options?.[1] || choice?.options?.[0];
  if (choice && approved && templates.length) {
    suggestions.push({
      label: t(`Wenn ${choice.name} → ${approved}, Vorlage anwenden`, `When ${choice.name} → ${approved}, apply a template`),
      rule: () => ({
        id: newId(),
        name: t("Vorlage anwenden", "Apply template"),
        enabled: true,
        trigger: { type: "changed", field: choice.id, to: approved },
        conditions: [],
        actions: [templateAction(templates)],
      }),
    });
  }
  // The database's due date (setting or name guess); none: no suggestion.
  const due = dueField(fields, settings);
  if (due)
    suggestions.push({
      label: t("Wenn die Fälligkeit überschritten ist, benachrichtigen", "When the due date has passed, notify"),
      rule: () => ({
        id: newId(),
        name: t("Überfällig", "Overdue"),
        enabled: true,
        trigger: { type: "overdue", field: due.id },
        conditions: [],
        actions: [{ type: "notify", to: people[0] ? `field:${people[0].id}` : "@creator", message: t("Überfällig", "Overdue") }],
      }),
    });
  if (people.length)
    suggestions.push({
      label: t("Neue Formular-Einträge zuweisen", "Assign new form records"),
      rule: () => ({
        id: newId(),
        name: t("Formular zuweisen", "Assign form records"),
        enabled: true,
        trigger: { type: "form" },
        conditions: [],
        actions: [{ type: "set", field: people[0].id, value: members[0]?.id || "@creator" }],
      }),
    });
  // A record every Monday at 09:00, from the default (or first) template.
  suggestions.push({
    label: t(`Jeden Montag ${formatClockTime("09:00")} einen Eintrag erstellen`, `Create a record every Monday at ${formatClockTime("09:00")}`),
    rule: () => ({
      id: newId(),
      name: t("Wöchentlicher Eintrag", "Weekly record"),
      enabled: true,
      trigger: scheduledTrigger(browserZone()),
      conditions: [],
      actions: [createAction(templates, fields, settings)],
    }),
  });
  const empty = (): Automation => ({ id: newId(), name: "", enabled: true, trigger: { type: "created" }, conditions: [], actions: [{ type: "notify", to: "@creator", message: "" }] });

  if (draft)
    return (
      <AutomationEditor
        rule={draft}
        fields={fields}
        settings={settings}
        members={members}
        templates={templates}
        databases={databases}
        pageId={pageId}
        busy={busy}
        onDirty={onDirty}
        onCancel={() => setDraft(null)}
        onSave={async (rule) => {
          const exists = rules.some((r) => r.id === rule.id);
          if (await store(exists ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule])) setDraft(null);
        }}
      />
    );
  return (
    <div className="automations">
      <p className="muted">
        {t(
          "Regeln erledigen wiederkehrende Handgriffe: Wenn etwas passiert und eine Bedingung zutrifft, setzt Flowplan Eigenschaften, benachrichtigt jemanden, wendet eine Eintragsvorlage an oder erstellt eine Aufgabe.",
          "Rules take care of recurring steps: when something happens and a condition holds, Flowplan sets properties, notifies someone, applies a record template or creates a task.",
        )}
      </p>
      {rules.length > 0 && (
        <ul className="automation-list">
          {rules.map((rule) => (
            <li key={rule.id} data-enabled={rule.enabled}>
              {rule.workflow ? <FlowArrow aria-hidden /> : <Lightning weight={rule.enabled ? "fill" : "regular"} aria-hidden />}
              <div>
                <strong>{rule.name || t("Regel", "Rule")}</strong>
                <span>{describe(rule, fields, members, templates, databases, t)}</span>
              </div>
              {/* Replaced by a workflow when that was activated (docs/specs/workflows.md §2): only the link. */}
              {rule.workflow ? (
                <button type="button" className="button compact" onClick={() => openPage(rule.workflow!)}>
                  <ArrowSquareOut /> {t("Erweitert als Workflow → öffnen", "Extended as a workflow → open")}
                </button>
              ) : editable && (
                <>
                  <button
                    type="button"
                    className="switch"
                    role="switch"
                    title={rule.enabled ? t("Ausschalten", "Switch off") : t("Einschalten", "Switch on")}
                    aria-label={t(`${rule.name || t("Regel", "Rule")} aktiv`, `${rule.name || t("Regel", "Rule")} active`)}
                    aria-checked={rule.enabled}
                    disabled={busy}
                    onClick={() => void store(rules.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)))}
                  >
                    <span />
                  </button>
                  <button type="button" className="icon-button" aria-label={t(`„${rule.name || t("Regel", "Rule")}“ bearbeiten`, `Edit “${rule.name || t("Regel", "Rule")}”`)} onClick={() => setDraft(rule)}>
                    <PencilSimple />
                  </button>
                  {pageId && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t(`„${rule.name || t("Regel", "Rule")}“ im Canvas öffnen und erweitern`, `Open “${rule.name || t("Regel", "Rule")}” in the canvas and extend it`)}
                      title={
                        rule.actions.some((a) => a.type === "task")
                          ? t("Regeln mit „Aufgabe erstellen“ lassen sich noch nicht im Canvas öffnen.", "Rules with “Create task” cannot be opened in the canvas yet.")
                          : t("Im Canvas öffnen", "Open in canvas")
                      }
                      disabled={busy || rule.actions.some((a) => a.type === "task")}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const r = await api<{ id: string }>("/api/command", { action: "workflow.fromRule", pageId, automationId: rule.id, timeZone: browserZone() });
                          openPage(r.id);
                        } catch (e) {
                          reportError(e);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <FlowArrow />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`„${rule.name || t("Regel", "Rule")}“ löschen`, `Delete “${rule.name || t("Regel", "Rule")}”`)}
                    disabled={busy}
                    onClick={async () => {
                      const name = rule.name || t("Regel", "Rule");
                      if (await confirmDanger(t(`Regel „${name}“ löschen? Sie läuft dann nicht mehr und lässt sich nicht wiederherstellen.`, `Delete the rule “${name}”? It no longer runs and cannot be restored.`), t("Löschen", "Delete")))
                        void store(rules.filter((r) => r.id !== rule.id));
                    }}
                  >
                    <Trash />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="automation-add">
          <p className="muted">{rules.length ? t("Weitere Regel:", "Another rule:") : t("Vorschläge:", "Suggestions:")}</p>
          {suggestions.map((s) => (
            <button key={s.label} type="button" className="button compact" onClick={() => setDraft(s.rule())}>
              <Lightning /> {s.label}
            </button>
          ))}
          <button type="button" className="button compact" onClick={() => setDraft(empty())}>
            <Plus /> {t("Eigene Regel", "Custom rule")}
          </button>
        </div>
      )}
    </div>
  );
}

// "SLA missed (first response)" – the trigger of a rule on the SLA (#1264).
function slaTriggerLabel(tr: Extract<Automation["trigger"], { type: "sla" }>, t: (de: string, en: string) => string) {
  const level = tr.level === "risk" ? t("SLA gefährdet", "SLA at risk") : t("SLA verpasst", "SLA missed");
  if (tr.target === "response") return t(`${level} (erste Antwort)`, `${level} (first response)`);
  if (tr.target === "resolution") return t(`${level} (Lösung)`, `${level} (resolution)`);
  return level;
}
// "When Status changes to Done → set Closed on = today"
function describe(rule: Automation, fields: Field[], members: Pick<User, "id" | "name">[], templates: RowTemplateRef[], databases: DatabaseRef[], t: (de: string, en: string) => string) {
  const name = (id: string) => fields.find((f) => f.id === id)?.name || "?";
  const tr = rule.trigger;
  const when =
    tr.type === "schedule"
      ? scheduleLabel(tr, t)
      : tr.type === "created"
      ? t("Neuer Eintrag", "New record")
      : tr.type === "form"
        ? t("Neuer Eintrag über ein Formular", "New record through a form")
        : tr.type === "overdue"
          ? t(`${name(tr.field)} überschritten`, `${name(tr.field)} passed`)
          : tr.type === "sla"
            ? slaTriggerLabel(tr, t)
          : tr.type === "button"
            ? t(`Knopf „${name(tr.field)}“ gedrückt`, `Button “${name(tr.field)}” pressed`)
          : tr.to
            ? `${name(tr.field)} → ${tr.to}`
            : t(`${name(tr.field)} ändert sich`, `${name(tr.field)} changes||trigger`);
  const then = rule.actions
    .map((a) =>
      a.type === "task"
        ? taskLabel(a, databases, t)
        : a.type === "create"
        ? t("Eintrag erstellen", "create a record") +
          Object.entries(a.dates)
            .map(([id, days]) => ` · ${name(id)} ${days >= 0 ? "+" : "−"}${counted(t, "days", Math.abs(days))}`)
            .join("")
        : a.type === "set"
        ? `${name(a.field)} = ${valueLabel(a.value, members, t)}`
        : a.type === "template"
          ? (() => {
              const tpl = templates.find((x) => x.id === a.template)?.name || "?";
              return a.mode === "append"
                ? t(`Vorlage „${tpl}“ anhängen`, `append template “${tpl}”`)
                : t(`Vorlage „${tpl}“ anwenden`, `apply template “${tpl}”`);
            })()
          : t(`benachrichtigen: ${whoLabel(a.to, fields, members, t)}`, `notify: ${whoLabel(a.to, fields, members, t)}`),
    )
    .join(", ");
  const only = rule.conditions.length ? t(` (Bedingungen: ${rule.conditions.length})`, ` (conditions: ${rule.conditions.length})`) : "";
  return `${when}${only} → ${then}`;
}
function valueLabel(value: unknown, members: Pick<User, "id" | "name">[], t: (de: string, en: string) => string) {
  if (value === "@today") return t("heute", "today");
  if (value === "@now") return t("jetzt", "now");
  if (value === "@actor") return t("auslösende Person", "person who triggered it");
  if (value === "@creator") return t("Ersteller", "creator");
  if (value === "@clear") return t("leer", "empty");
  if (typeof value === "boolean") return value ? "✓" : "–";
  return members.find((m) => m.id === value)?.name || String(value ?? "");
}
function whoLabel(to: string, fields: Field[], members: Pick<User, "id" | "name">[], t: (de: string, en: string) => string) {
  if (to.startsWith("field:")) return fields.find((f) => f.id === to.slice(6))?.name || "?";
  if (to === "@creator") return t("Ersteller", "creator");
  if (to === "@actor") return t("auslösende Person", "person who triggered it");
  return members.find((m) => m.id === to)?.name || "?";
}

function AutomationEditor({
  rule,
  fields,
  settings,
  members,
  templates,
  databases,
  pageId,
  busy,
  onSave,
  onDirty,
  onCancel,
}: {
  rule: Automation;
  fields: Field[];
  settings: DatabaseSettings;
  members: Pick<User, "id" | "name">[];
  templates: RowTemplateRef[];
  databases: DatabaseRef[];
  pageId?: string;
  busy: boolean;
  onSave: (rule: Automation) => void;
  onDirty?: (dirty: boolean) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [r, setR] = useState(rule);
  useReportDirty(useChanged(r) && !busy, onDirty);
  // Shown once saving was tried: what is still missing.
  const [tried, setTried] = useState(false);
  const trigger = r.trigger;
  const scheduled = trigger.type === "schedule";
  const problems = [...new Set(r.actions.flatMap((a) => (a.type === "task" ? taskProblems(a, t) : [])))];
  const removeAction = (i: number) => (r.actions.length > 1 ? () => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) }) : undefined);
  // The kind of an action ("Dann …"); scheduled rules create records or tasks.
  const actionSelect = (i: number, a: AutomationAction) => (
    <Select
      aria-label={t("Aktion", "Action")}
      value={a.type}
      onChange={(e) =>
        setAction(
          i,
          e.target.value === "task"
            ? taskAction(fields, scheduled, t)
            : e.target.value === "create"
              ? createAction(templates, fields, settings)
              : e.target.value === "set"
                ? { type: "set", field: (fields.find(settable) || fields[0]).id, value: startValue(fields.find(settable)) }
                : e.target.value === "template"
                  ? templateAction(templates)
                  : { type: "notify", to: "@creator", message: "" },
        )
      }
    >
      {scheduled ? (
        <option value="create">{t("Eintrag erstellen", "Create record")}</option>
      ) : (
        <>
          <option value="set">{t("Eigenschaft setzen", "Set property")}</option>
          <option value="notify">{t("Benachrichtigen", "Notify")}</option>
          <option value="template" disabled={!templates.length}>
            {t("Vorlage anwenden", "Apply template")}
          </option>
        </>
      )}
      <option value="task">{t("Aufgabe erstellen", "Create task")}</option>
    </Select>
  );
  const triggerField = "field" in trigger ? fields.find((f) => f.id === trigger.field) : undefined;
  const watchable = fields.filter((f) => !["created_at", "updated_at", "created_by", "updated_by", "id", "formula", "rollup", "button"].includes(f.type));
  const buttons = fields.filter(isButton);
  const setAction = (i: number, a: AutomationAction) => setR({ ...r, actions: r.actions.map((x, j) => (j === i ? a : x)) });
  // "is" on a date property keeps the browser's time zone for timestamps (#176).
  const setCondition = (i: number, c: Condition) => {
    const zoned = { ...c, timeZone: conditionTimeZone(c, fields.find((f) => f.id === c.field), browserZone()) };
    setR({ ...r, conditions: r.conditions.map((x, j) => (j === i ? zoned : x)) });
  };
  return (
    <form
      className="automation-editor"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problems.length) onSave(r);
      }}
    >
      <label>
        {t("Name", "Name")}
        <input value={r.name} maxLength={120} placeholder={t("z. B. Abschlussdatum setzen", "e.g. Set completion date")} onChange={(e) => setR({ ...r, name: e.target.value })} />
      </label>
      <fieldset>
        <legend>{t("Wenn", "When||condition")}</legend>
        <Select
          aria-label={t("Auslöser", "Trigger")}
          value={trigger.type}
          onChange={(e) => {
            const type = e.target.value as Automation["trigger"]["type"];
            const firstDate = fields.find((f) => f.type === "date")?.id || fields[0].id;
            // Scheduled rules create records or tasks (into a database); the
            // other rules create no records.
            const kept = r.actions.filter((a) => a.type === "task" && a.target === "database" && !a.assignee.startsWith("field:") && a.assignee !== "@creator");
            const actions =
              type === "schedule" && trigger.type !== "schedule"
                ? kept.length
                  ? kept.map((a) => ({ ...a, relation: "" }))
                  : [createAction(templates, fields, settings)]
                : type !== "schedule" && trigger.type === "schedule"
                  ? r.actions.filter((a) => a.type === "task").length
                    ? r.actions.filter((a) => a.type === "task")
                    : [{ type: "notify" as const, to: "@creator", message: "" }]
                  : r.actions;
            setR({
              ...r,
              actions,
              conditions: type === "schedule" ? [] : r.conditions,
              trigger:
                type === "changed"
                  ? { type, field: watchable[0]?.id || fields[0].id }
                  : type === "overdue"
                    ? { type, field: firstDate }
                    : type === "schedule"
                      ? scheduledTrigger(browserZone())
                      : type === "sla"
                        ? { type, level: "missed", target: "any" }
                        : type === "button"
                          ? { type, field: buttons[0]?.id || fields[0].id }
                        : { type },
            });
          }}
        >
          <option value="created">{t("ein Eintrag erstellt wird", "a record is created")}</option>
          <option value="form">{t("ein Eintrag über ein Formular kommt", "a record arrives through a form")}</option>
          <option value="changed">{t("sich eine Eigenschaft ändert", "a property changes")}</option>
          <option value="overdue" disabled={!fields.some((f) => f.type === "date")}>
            {t("ein Datum überschritten ist", "a date has passed")}
          </option>
          <option value="button" disabled={!buttons.length}>
            {t("ein Knopf gedrückt wird", "a button is pressed")}
          </option>
          <option value="schedule">{t("es so weit ist (Zeitplan)", "it is time (schedule)")}</option>
          {/* SLA tracking (#1264): once the database has it switched on. */}
          {(settings.sla?.enabled || trigger.type === "sla") && <option value="sla">{t("eine SLA-Frist gefährdet oder verpasst ist", "an SLA deadline is at risk or missed")}</option>}
        </Select>
        {trigger.type === "sla" && (
          <>
            <Select aria-label={t("SLA-Stufe", "SLA level")} value={trigger.level} onChange={(e) => setR({ ...r, trigger: { ...trigger, level: e.target.value === "risk" ? "risk" : "missed" } })}>
              <option value="risk">{t("gefährdet (Vorwarnung)", "at risk (warning)")}</option>
              <option value="missed">{t("verpasst", "missed")}</option>
            </Select>
            <Select
              aria-label={t("SLA-Frist", "SLA target")}
              value={trigger.target}
              onChange={(e) => setR({ ...r, trigger: { ...trigger, target: e.target.value === "response" || e.target.value === "resolution" ? e.target.value : "any" } })}
            >
              <option value="any">{t("erste Antwort oder Lösung", "first response or resolution")}</option>
              <option value="response">{t("erste Antwort", "first response")}</option>
              <option value="resolution">{t("Lösung", "resolution")}</option>
            </Select>
            <p className="muted">{t("Einmal je Eintrag und Frist.", "Once per record and target.")}</p>
          </>
        )}
        {trigger.type === "schedule" && <ScheduleFields trigger={trigger} onChange={(next) => setR({ ...r, trigger: next })} />}
        {(trigger.type === "changed" || trigger.type === "overdue" || trigger.type === "button") && (
          <Select
            aria-label={t("Eigenschaft des Auslösers", "Trigger property")}
            value={trigger.field}
            onChange={(e) => setR({ ...r, trigger: { ...trigger, field: e.target.value, ...(trigger.type === "changed" ? { to: undefined } : {}) } })}
          >
            {(trigger.type === "overdue" ? fields.filter((f) => f.type === "date") : trigger.type === "button" ? buttons : watchable).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        )}
        {trigger.type === "changed" && triggerField && (
          <label className="automation-value">
            <span>{t("auf (leer: beliebig)", "to (empty: any value)")}</span>
            <ValueInput
              label={t("auf (leer: beliebig)", "to (empty: any value)")}
              field={triggerField}
              members={members}
              value={trigger.to ?? ""}
              plain
              onChange={(v) => setR({ ...r, trigger: { ...trigger, to: v === "" || v === undefined ? undefined : String(v) } })}
            />
          </label>
        )}
        {trigger.type === "overdue" && (
          <p className="muted">{t("Einmal je Eintrag und Datum, nur solange er nicht erledigt ist.", "Once per record and date, only while it is not done.")}</p>
        )}
      </fieldset>
      {trigger.type !== "schedule" && (
      <fieldset>
        <legend>{t("Nur wenn (optional)", "Only if (optional)")}</legend>
        {r.conditions.map((c, i) => {
          const field = fields.find((f) => f.id === c.field) || fields[0];
          const comparisons = comparisonsFor(field);
          const compare = (value: string) => setCondition(i, { ...c, value });
          return (
            <div className="automation-row" key={i}>
              <Select
                aria-label={t("Eigenschaft der Bedingung", "Condition property")}
                value={c.field}
                onChange={(e) => {
                  const next = fields.find((f) => f.id === e.target.value) || fields[0];
                  setCondition(i, { ...c, field: e.target.value, op: comparisonsFor(next).includes(c.op) ? c.op : "eq", value: "" });
                }}
              >
                {withoutButtons(fields).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
              <Select aria-label={t("Vergleich", "Comparison")} value={c.op} onChange={(e) => setCondition(i, { ...c, op: e.target.value as Condition["op"], ...movedByOperator(c, e.target.value) })}>
                {/* One set through the API stays as it is. */}
                {[...(comparisons.includes(c.op) ? [] : [c.op]), ...comparisons].map((op) => (
                  <option key={op} value={op}>
                    {t(operatorNames[op])}
                  </option>
                ))}
              </Select>
              {!valuelessOperators.has(c.op) &&
                (dateTypes.includes(field.type) && comparisons.includes(c.op) ? (
                  <MovingDate label={t("Wert", "Value")} value={c.value} onChange={compare}>
                    <DateField label={t("Wert", "Value")} value={c.value} onChange={compare} />
                  </MovingDate>
                ) : (
                  <ValueInput label={t("Wert", "Value")} field={field} members={members} value={c.value} plain onChange={(v) => compare(String(v ?? ""))} />
                ))}
              <button type="button" className="icon-button" aria-label={t("Bedingung entfernen", "Remove condition")} onClick={() => setR({ ...r, conditions: r.conditions.filter((_, j) => j !== i) })}>
                <Trash />
              </button>
            </div>
          );
        })}
        {r.conditions.length < 10 && (
          <button type="button" className="text-button" onClick={() => setR({ ...r, conditions: [...r.conditions, { field: fields[0].id, op: "eq", value: "" }] })}>
            <Plus /> {t("Bedingung", "Condition")}
          </button>
        )}
      </fieldset>
      )}
      <fieldset>
        <legend>{t("Dann", "Then")}</legend>
        {r.actions.map((a, i) =>
          a.type === "task" ? (
            <TaskActionFields
              key={i}
              action={a}
              fields={fields}
              members={members}
              databases={databases}
              pageId={pageId}
              scheduled={scheduled}
              typeSelect={actionSelect(i, a)}
              onChange={(next) => setAction(i, next)}
              onRemove={removeAction(i)}
            />
          ) : a.type === "create" ? (
            <CreateActionFields
              key={i}
              action={a}
              fields={fields}
              templates={templates}
              typeSelect={actionSelect(i, a)}
              onChange={(next) => setAction(i, next)}
              onRemove={removeAction(i)}
            />
          ) : (
          <div className="automation-row" key={i}>
            {actionSelect(i, a)}
            {a.type === "template" ? (
              <>
                <Select aria-label={t("Eintragsvorlage", "Record template")} value={a.template} onChange={(e) => setAction(i, { ...a, template: e.target.value })}>
                  {!templates.some((x) => x.id === a.template) && <option value={a.template}>{t("Vorlage fehlt", "Template missing")}</option>}
                  {templates.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
                <Select aria-label={t("Vorhandener Inhalt", "Existing content")} value={a.mode} onChange={(e) => setAction(i, { ...a, mode: e.target.value === "append" ? "append" : "empty" })}>
                  <option value="empty">{t("nur wenn der Inhalt leer ist", "only if the content is empty")}</option>
                  <option value="append">{t("unten anhängen", "append below")}</option>
                </Select>
              </>
            ) : a.type === "set" ? (
              <>
                <Select aria-label={t("Eigenschaft der Aktion", "Action property")} value={a.field} onChange={(e) => setAction(i, { ...a, field: e.target.value, value: startValue(fields.find((f) => f.id === e.target.value)) })}>
                  {fields.filter(settable).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
                <ValueInput
                  label={t("Neuer Wert", "New value")}
                  field={fields.find((f) => f.id === a.field) || fields[0]}
                  members={members}
                  value={a.value}
                  onChange={(v) => setAction(i, { ...a, value: v })}
                />
              </>
            ) : (
              <>
                <Select aria-label={t("Empfänger", "Recipient")} value={a.to} onChange={(e) => setAction(i, { ...a, to: e.target.value })}>
                  {fields
                    .filter((f) => f.type === "person")
                    .map((f) => (
                      <option key={f.id} value={`field:${f.id}`}>
                        {t(`Person in „${f.name}“`, `Person in “${f.name}”`)}
                      </option>
                    ))}
                  <option value="@creator">{t("Ersteller des Eintrags", "Creator of the record")}</option>
                  <option value="@actor">{t("Auslösende Person", "Person who triggered it")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
                {/* Formatted, with mentions and formulas (#330). */}
                <NotifyTextInput label={t("Nachricht", "Message")} placeholder={t("Nachricht (optional)", "Message (optional)")} maxLength={300} members={members} value={a.message} onChange={(message) => setAction(i, { ...a, message })} />
              </>
            )}
            {r.actions.length > 1 && (
              <button type="button" className="icon-button" aria-label={t("Aktion entfernen", "Remove action")} onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })}>
                <Trash />
              </button>
            )}
          </div>
          ),
        )}
        {r.actions.some((a) => a.type === "template") && (
          <p className="muted">
            {t(
              "Eine Vorlage wird je Eintrag nur einmal angewendet. Leere Eigenschaften erhalten ihre Werte; vorhandener Text wird nie überschrieben. Platzhalter wie {{Status}} werden ausgefüllt.",
              "A template is applied only once per record. Empty properties get its values; existing text is never overwritten. Placeholders like {{Status}} are filled in.",
            )}
          </p>
        )}
        {r.actions.length < 10 && (
          <button
            type="button"
            className="text-button"
            onClick={() =>
              setR({
                ...r,
                actions: [
                  ...r.actions,
                  trigger.type === "schedule" ? createAction(templates, fields, settings) : { type: "notify", to: "@creator", message: "" },
                ],
              })
            }
          >
            <Plus /> {t("Aktion", "Action")}
          </button>
        )}
      </fieldset>
      {tried && problems.length > 0 && (
        <div className="error" role="alert">
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onCancel}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button primary" disabled={busy}>
          {busy ? t("Wird gespeichert …", "Saving …") : t("Regel speichern", "Save rule")}
        </button>
      </div>
    </form>
  );
}

// A value fitting a property; `plain` for comparisons (no "today" etc.).
function ValueInput({
  label,
  field,
  members,
  value,
  plain = false,
  onChange,
}: {
  label: string;
  field: Field;
  members: Pick<User, "id" | "name">[];
  value: unknown;
  plain?: boolean;
  onChange: (value: unknown) => void;
}) {
  const t = useT();
  const v = value === undefined || value === null ? "" : value;
  if (field.type === "select" || field.type === "multiselect")
    return (
      <Select aria-label={label} value={String(v)} onChange={(e) => onChange(field.type === "multiselect" && !plain ? (e.target.value ? [e.target.value] : []) : e.target.value)}>
        <option value="">{plain ? t("beliebig", "any") : t("leer", "empty")}</option>
        {(field.options || []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  if (field.type === "checkbox")
    return (
      <Select aria-label={label} value={String(v === true || v === "true")} onChange={(e) => onChange(plain ? e.target.value : e.target.value === "true")}>
        <option value="true">{t("abgehakt", "checked")}</option>
        <option value="false">{t("nicht abgehakt", "unchecked")}</option>
      </Select>
    );
  if (field.type === "person")
    return (
      <Select aria-label={label} value={String(v)} onChange={(e) => onChange(e.target.value)}>
        <option value="">{plain ? t("beliebig", "any") : t("niemand", "nobody")}</option>
        {!plain && <option value="@actor">{t("Auslösende Person", "Person who triggered it")}</option>}
        {!plain && <option value="@creator">{t("Ersteller", "Creator")}</option>}
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </Select>
    );
  if (field.type === "date" && !plain)
    return (
      <Select aria-label={label} value={String(v || "@today")} onChange={(e) => onChange(e.target.value)}>
        <option value="@today">{t("Heute", "Today")}</option>
        {/* A property without time (#327) takes today for "Jetzt". */}
        {(!field.noTime || v === "@now") && <option value="@now">{t("Jetzt (mit Uhrzeit)", "Now (with time)")}</option>}
        <option value="@clear">{t("Leeren", "Clear")}</option>
      </Select>
    );
  // A decimal comma counts whatever the browser's language (#1411).
  if (field.type === "number")
    return <NumberTextInput aria-label={label} value={v} onValue={(n) => onChange(plain ? (n === null ? "" : String(n)) : n)} />;
  return (
    <input
      aria-label={label}
      type={field.type === "date" ? "date" : "text"}
      value={String(v)}
      onChange={(e) => onChange(field.type === "number" && !plain ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)}
    />
  );
}
