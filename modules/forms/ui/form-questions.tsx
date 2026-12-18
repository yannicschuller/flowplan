"use client";
import { isCellText } from "@/modules/database-model/empty-value";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useRef, useState } from "react";
import { useHydrated } from "@tanstack/react-router";
import { serverMessage } from "@/modules/i18n/server-message";
import { CellInput } from "@/modules/databases/ui/cell-input";
import { FormText } from "@/modules/ui/ui/inline-text";
import { FormSuggestInput, type SuggestSource } from "./form-suggest-input";
import { FormRichAnswer } from "./form-rich-answer";
import { richTarget } from "@/modules/database-model/form-rich-text";
import {
  FORM_FILE_BYTES,
  FORM_FILES_PER_QUESTION,
  orderedFormFields,
  type FormConfig,
  questionStyle,
  SCALE_MAX,
  SCALE_MIN,
  suggestionList,
  suggestionScope,
} from "@/modules/database-model/form-settings";
import type { Field, Row } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { FORM_CHOICE, FORM_CHOICE_INPUT, FORM_QUESTION, FORM_QUESTION_LEGEND, FORM_REQUIRED, QUESTION_DESCRIPTION } from "./survey-parts";
const textAnswer = (value: Row["cells"][string]) => isCellText(value) ? value : "";

export default function FormQuestions({
  fields,
  config,
  values,
  onChange,
  errors = {},
  disabled = false,
  internal = false,
  members = [],
  related = {},
  upload,
  only,
  suggest,
}: {
  // Earlier answers for text questions that have them switched on (#374).
  suggest?: SuggestSource;
  // The question shown (forms with text blocks and pages render one by one).
  only: string;
  internal?: boolean;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  // With an upload function files are stored right away (in-app preview).
  upload?: (file: File) => Promise<string>;
  fields: Field[];
  config: FormConfig;
  values: Row["cells"];
  onChange: (id: string, value: Row["cells"][string]) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <>
      {orderedFormFields(fields, config, internal).filter((f) => f.id === only).map((f) => (
        // The error is tied to the question like in surveys (#716): the
        // group is marked invalid and described by its message.
        <fieldset
          className={FORM_QUESTION}
          key={f.id}
          aria-invalid={!!errors[f.id]}
          aria-describedby={errors[f.id] ? `question-${f.id}-error` : undefined}
        >
          <legend className={FORM_QUESTION_LEGEND}>
            {f.name}
            {config.requiredFields.includes(f.id) && (
              <>
                <span className={FORM_REQUIRED} aria-hidden> *</span>
                <span className="sr-only text-danger"> ({t("Pflichtfeld", "Required")})</span>
              </>
            )}
          </legend>
          {config.descriptions[f.id] && (
            <p className={QUESTION_DESCRIPTION}><FormText value={config.descriptions[f.id]} /></p>
          )}
          {richTarget(f, config) ? (
            // Formatting and pictures (#1269, modules/database-model/form-rich-text.ts).
            <FormRichAnswer
              label={f.name}
              value={textAnswer(values[f.id])}
              pictures
              upload={upload}
              disabled={disabled}
              describedBy={errors[f.id] ? `question-${f.id}-error` : undefined}
              onChange={(v) => onChange(f.id, v)}
            />
          ) : questionStyle(f, config) === "long" ? (
            <textarea
              aria-label={f.name}
              rows={5}
              maxLength={10000}
              disabled={disabled}
              value={textAnswer(values[f.id])}
              onChange={(e) => onChange(f.id, e.target.value)}
            />
          ) : questionStyle(f, config) === "buttons" ? (
            <div className="display-grid gap-1.5" role="radiogroup" aria-label={f.name}>
              {(f.options || []).map((option) => (
                <label key={option} className={FORM_CHOICE}>
                  <input
                    className={FORM_CHOICE_INPUT}
                    type="radio"
                    name={`question-${f.id}`}
                    disabled={disabled}
                    checked={values[f.id] === option}
                    onChange={() => onChange(f.id, option)}
                  />
                  {option}
                </label>
              ))}
            </div>
          ) : questionStyle(f, config) === "scale" ? (
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={f.name}>
              {Array.from(
                { length: SCALE_MAX - SCALE_MIN + 1 },
                (_, i) => SCALE_MIN + i,
              ).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={values[f.id] === n}
                  aria-label={`${f.name}: ${n}`}
                  className={cn("h-9 min-w-9 rounded-control border border-border [background:var(--bg)]", values[f.id] === n && "border-primary [background:var(--blue)] text-primary-foreground")}
                  disabled={disabled}
                  onClick={() => onChange(f.id, values[f.id] === n ? null : n)}
                >
                  {n}
                </button>
              ))}
            </div>
          ) : f.type === "text" ? (
            <FormSuggestInput
              field={f}
              value={values[f.id]}
              disabled={disabled}
              placeholder={t("Hier eingeben …", "Type here …")}
              suggest={suggest && suggestionScope(f, config) ? suggest : undefined}
              options={suggestionList(f, config)}
              onChange={(v) => onChange(f.id, v)}
            />
          ) : f.type === "files" && !upload ? (
            <FormFiles
              name={f.name}
              value={values[f.id]}
              disabled={disabled}
              onChange={(v) => onChange(f.id, v)}
            />
          ) : (
            <CellInput
              field={f}
              value={values[f.id]}
              members={members}
              related={related}
              disabled={disabled}
              commit="change"
              upload={upload}
              placeholder={t("Hier eingeben …", "Type here …")}
              onChange={(v) => onChange(f.id, v)}
            />
          )}
          {errors[f.id] && (
            <p className="error field-error" id={`question-${f.id}-error`} role="alert">
              {serverMessage(errors[f.id])}
            </p>
          )}
        </fieldset>
      ))}
    </>
  );
}
const fileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(LOCALE_TAG)} KB`
    : `${(bytes / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB`;
// Files stay in the browser until the answer is submitted.
export function FormFiles({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: Row["cells"][string];
  disabled: boolean;
  onChange: (files: File[]) => void;
}) {
  const t = useT();
  const hydrated = useHydrated();
  const files = Array.isArray(value)
    ? value.filter((v): v is File => v instanceof File)
    : [];
  const [error, setError] = useState("");
  // The names of the files just chosen, announced to screen readers.
  const [chosen, setChosen] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="files-input display-grid gap-fixed-8 min-w-0" role="group" aria-label={name}>
      {files.length > 0 && (
        <ul>
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`}>
              <span>{file.name}</span>
              <small className="muted">{fileSize(file.size)}</small>
              {!disabled && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${file.name} entfernen`, `Remove ${file.name}`)}
                  onClick={() => onChange(files.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {files.length < FORM_FILES_PER_QUESTION && (
        // A real button opens the picker (#712): the file input itself is
        // hidden, and a hidden input takes no focus.
        <>
          <button
            type="button"
            className="button compact files-input-choose"
            disabled={disabled}
            aria-label={hydrated ? t(`${name}: Dateien auswählen`, `${name}: choose files`) : undefined}
            onClick={() => picker.current?.click()}
          >
            {hydrated ? t("Dateien auswählen", "Choose files") : t("Wird geladen …", "Loading …")}
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            disabled={disabled}
            onChange={(event) => {
              const chosen = [...(event.target.files || [])];
              event.target.value = "";
              const tooLarge = chosen.find((f) => f.size > FORM_FILE_BYTES);
              setError(
                tooLarge ? t(`${tooLarge.name}: maximal 10 MB pro Datei.`, `${tooLarge.name}: at most 10 MB per file.`) : "",
              );
              const added = chosen.filter((f) => f.size <= FORM_FILE_BYTES).slice(0, FORM_FILES_PER_QUESTION - files.length);
              setChosen(added.map((f) => f.name).join(", "));
              onChange([...files, ...added]);
            }}
          />
        </>
      )}
      <span className="sr-only" role="status">
        {chosen && t(`Ausgewählt: ${chosen}`, `Chosen: ${chosen}`)}
      </span>
      <small className="muted">
        {t("Bis zu", "Up to")}{" "}{FORM_FILES_PER_QUESTION} {t("Dateien, je maximal 10 MB.", "files, at most 10 MB each.")}
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
