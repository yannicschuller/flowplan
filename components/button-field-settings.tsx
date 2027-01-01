"use client";
// A button's settings in the property dialog (#2087): its text, which
// automations and workflows it starts (only those this person may see) and
// the way to a new one. Loads with the first button opened.
import { FlowArrow, Lightning, Plus } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { BUTTON_LABEL_MAX } from "@/lib/record-button";
import type { Automation } from "@/lib/database-settings-schema";
import type { Field } from "@/lib/types";

export function ButtonFieldSettings({
  draft,
  saved,
  automations,
  workflows,
  disabled,
  onChange,
  onSetUp,
}: {
  draft: Field;
  // The property exists: rules can name it.
  saved: boolean;
  automations: Automation[];
  workflows: { id: string; title: string }[];
  disabled: boolean;
  onChange: (label: string) => void;
  // Missing where this person may not change the database's automations.
  onSetUp?: () => void;
}) {
  const t = useT();
  const rules = automations.filter((a) => a.trigger.type === "button" && a.trigger.field === draft.id && !a.workflow);
  return (
    <>
      <label>
        {t("Beschriftung", "Label")}
        <input maxLength={BUTTON_LABEL_MAX} value={draft.buttonLabel || ""} placeholder={draft.name || t("Name der Eigenschaft", "Name of the property")} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      </label>
      <div className="button-field-uses">
        <strong>{t("Startet", "Starts||button")}</strong>
        {rules.length + workflows.length > 0 ? (
          <ul>
            {rules.map((rule) => (
              <li key={rule.id}>
                <Lightning size={14} aria-hidden />
                <span>{rule.name || t("Regel", "Rule")}</span>
                {!rule.enabled && <span className="muted">{t("ausgeschaltet", "switched off")}</span>}
              </li>
            ))}
            {workflows.map((w) => (
              <li key={w.id}>
                <FlowArrow size={14} aria-hidden />
                <a href={`#page=${w.id}`}>{w.title || t("Ohne Titel", "Untitled")}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            {saved
              ? t("Noch keine Automation. Der Knopf tut erst etwas, wenn eine ihn als Auslöser hat.", "No automation yet. The button only does something once one has it as its trigger.")
              : t("Speichere den Knopf zuerst. Danach legst du fest, welche Automation er startet.", "Save the button first. Then you choose which automation it starts.")}
          </p>
        )}
        {saved && onSetUp && (
          <button type="button" className="button compact" disabled={disabled} onClick={onSetUp}>
            <Plus /> {t("Automation einrichten", "Set up automation")}
          </button>
        )}
      </div>
    </>
  );
}
