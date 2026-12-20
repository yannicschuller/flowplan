"use client";
// Administration → Wartung & Hinweise → "Feedback geht an" (#846,
// modules/admin-console/feedback-target.ts): where the Feedback entries of the help menu, the
// phone's "Mehr" sheet and the command palette lead – the Flowplan project
// on GitHub, a form of this instance, or nowhere.
import { isOneOf } from "@/modules/shared/is-one-of";
import { useId } from "react";
import { Warning } from "@phosphor-icons/react";
import { FEEDBACK_TARGETS, type FeedbackTarget } from "@/modules/shared/feedback-types";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { useAdminData } from "../admin-context";
import { useAdminSave, useInstanceSettings } from "./parts";

const key = (f: { pageId: string; viewId: string }) => `${f.pageId}:${f.viewId}`;

export function FeedbackSettings() {
  const t = useT();
  const { data } = useAdminData();
  const { save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const targetId = useId();
  const formId = useId();
  if (!data) return null;
  const settings = data.settings;
  const choices = data.feedbackForms ?? [];
  const state = data.feedback;
  const stored = settings.feedbackForm;
  const options = choices.map((c) => ({ value: key(c), label: `${c.workspace} – ${c.title || t("Ohne Titel", "Untitled")} · ${c.view}` }));
  // Chosen by another administrator, or gone: still shown as chosen.
  if (stored && !choices.some((c) => key(c) === key(stored)))
    options.unshift({
      value: key(stored),
      label: state?.form?.title ? `${state.form.workspace} – ${state.form.title}${state.form.view ? ` · ${state.form.view}` : ""}` : t("Nicht mehr verfügbares Formular", "Form no longer available"),
    });
  const problem = state?.problem
    ? {
        "page gone": t("Die Datenbank des gewählten Formulars gibt es nicht mehr.", "The database of the chosen form no longer exists."),
        "not a form": t("Die gewählte Ansicht gibt es nicht mehr oder sie ist kein Formular.", "The chosen view no longer exists or is not a form."),
        "form disabled": t("Das gewählte Formular ist nicht mehr aktiviert.", "The chosen form is no longer enabled."),
        "forms off": t("Formulare sind auf dieser Instanz ausgeschaltet.", "Forms are switched off on this instance."),
      }[state.problem]
    : null;
  const choose = (target: FeedbackTarget) => {
    if (target === "form" && !stored) {
      const first = choices[0];
      if (!first) return;
      return run(() => save({ feedback: "form", feedbackForm: { pageId: first.pageId, viewId: first.viewId } }));
    }
    return run(() => save({ feedback: target }));
  };
  const chooseForm = (value: string) => {
    const choice = choices.find((c) => key(c) === value);
    if (choice) return run(() => save({ feedbackForm: { pageId: choice.pageId, viewId: choice.viewId } }));
  };
  return (
    <SettingGroup
      id="feedback"
      title={t("Feedback", "Feedback")}
      description={t(
        "Das Hilfe-Menü („?“ unten in der Seitenleiste), das Blatt „Mehr“ auf dem Handy und die Schnellsuche bieten „Fehler melden“ und „Idee vorschlagen“ an. Hier legst du fest, wohin das führt.",
        "The help menu (“?” at the bottom of the sidebar), the “More” sheet on phones and the quick search offer “Report a bug” and “Suggest an idea”. Here you decide where they lead.",
      )}
    >
      {problem && (
        <div className="callout admin-update" role="status">
          <Warning size={20} aria-hidden="true" />
          <span>
            <strong>{problem}</strong>{" "}
            {t("Bis du ein anderes wählst, sind die Feedback-Einträge ausgeblendet.", "Until you choose another, the Feedback entries are hidden.")}
          </span>
        </div>
      )}
      <SettingRow
        id={targetId}
        label={t("Feedback geht an", "Feedback goes to")}
        description={t(
          "K-Note-Projekt: die Formulare auf GitHub (mit Version, Browser, System und Art der Seite – nichts Persönliches) und der Discord. Formular: ein Formular dieser Instanz, so bekommt ihr das Feedback selbst. Aus: keine Einträge; unter Einstellungen → Über K-Note bleiben die Links zum Projekt.",
          "K-Note project: the forms on GitHub (with version, browser, system and kind of page – nothing personal) and the Discord. Form: a form of this instance, so you get the feedback yourselves. Off: no entries; Settings → About K-Note keeps the links to the project.",
        )}
      >
        <SaveState status={status} />
        <Select id={targetId} className="control-md" value={settings.feedback} disabled={status.state === "saving"} onChange={(e) => {
          const target = e.target.value;
          if (isOneOf(FEEDBACK_TARGETS, target)) return choose(target);
        }}>
          <option value="github">{t("K-Note-Projekt (GitHub)", "K-Note project (GitHub)")}</option>
          <option value="form" disabled={!stored && !choices.length}>
            {t("Formular dieser Instanz", "A form of this instance")}
          </option>
          <option value="off">{t("Aus", "Off")}</option>
        </Select>
      </SettingRow>
      {(settings.feedback === "form" || !choices.length) && (
        <SettingRow
          id={formId}
          label={t("Formular", "Form")}
          description={
            choices.length
              ? t(
                  "Eine Formularansicht einer Datenbank, die du sehen kannst. Das Formular muss aktiviert sein; wer es nicht ausfüllen darf, bekommt einen Hinweis. Passende Text- oder Auswahl-Eigenschaften (Version, Browser, Betriebssystem, Bereich, Art) werden vorausgefüllt.",
                  "A form view of a database you can see. The form must be enabled; whoever may not fill it in gets a notice. Matching text or select properties (Version, Browser, OS, Area, Type) are filled in ahead.",
                )
              : t(
                  "Noch kein Formular zur Auswahl: Erstelle in einer Datenbank eine Formularansicht und aktiviere sie unter „Formular teilen“.",
                  "No form to choose yet: add a form view to a database and enable it under “Share form”.",
                )
          }
        >
          {choices.length > 0 && (
            <Select id={formId} className="control-md" value={stored ? key(stored) : ""} disabled={status.state === "saving"} onChange={(e) => chooseForm(e.target.value)}>
              {!stored && <option value="">{t("Formular wählen …", "Choose a form …")}</option>}
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </SettingRow>
      )}
    </SettingGroup>
  );
}
