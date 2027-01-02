"use client";
import { useT } from "./i18n";
import { choiceKeys, tabStop } from "./choice-keys";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useRef, useState } from "react";
import { serverMessage } from "@/lib/server-message";
import { CellInput } from "./cell-input";
import { FormText } from "./inline-text";
import { FormSuggestInput, type SuggestSource } from "./form-suggest-input";
import { FormRichAnswer } from "./form-rich-answer";
import { richTarget } from "@/lib/form-rich-text";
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
} from "@/lib/form-settings";
import type { Field, Row, User } from "@/lib/types";
import type { Watch } from "@/lib/progress-fetch";
// The question above its field, in forms and surveys; screen readers hear
// "required" instead of the star.
export function QuestionLegend({ title, required }: { title: string; required: boolean }) {
  const t = useT();
  return (
    <legend>
      {title}
      {required && (
        <>
          <span className="survey-required" aria-hidden> *</span>
          <span className="sr-only"> ({t("Pflichtfeld", "Required")})</span>
        </>
      )}
    </legend>
  );
}
// The explanation, limits and error of a question for aria-describedby.
export const describedBy = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;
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
  // Just this question (forms with text blocks and pages render one by one).
  only?: string;
  internal?: boolean;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  // With an upload function files are stored right away (in-app preview).
  upload?: (file: File, watch?: Watch) => Promise<string>;
  fields: Field[];
  config: FormConfig;
  values: Record<string, unknown>;
  onChange: (id: string, value: unknown) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
}) {
  const t = useT();
  const described = (id: string) => describedBy(config.descriptions[id] && `question-${id}-text`, errors[id] && `question-${id}-error`);
  return (
    <>
      {orderedFormFields(fields, config, internal).filter((f) => !only || f.id === only).map((f) => (
        // The error is tied to the question like in surveys (#716): the
        // group is marked invalid and described by its message.
        <fieldset
          className="form-question"
          key={f.id}
          aria-invalid={!!errors[f.id]}
          aria-describedby={described(f.id)}
        >
          <QuestionLegend title={f.name} required={config.requiredFields.includes(f.id)} />
          {config.descriptions[f.id] && (
            <p className="question-description" id={`question-${f.id}-text`}><FormText value={config.descriptions[f.id]} /></p>
          )}
          {richTarget(f, config) ? (
            // Formatting and pictures (#1269, lib/form-rich-text.ts).
            <FormRichAnswer
              label={f.name}
              value={typeof values[f.id] === "string" ? (values[f.id] as string) : ""}
              pictures
              upload={upload}
              disabled={disabled}
              describedBy={described(f.id)}
              onChange={(v) => onChange(f.id, v)}
            />
          ) : questionStyle(f, config) === "long" ? (
            <textarea
              aria-label={f.name}
              aria-describedby={described(f.id)}
              rows={5}
              maxLength={10000}
              disabled={disabled}
              value={
                typeof values[f.id] === "string" ? (values[f.id] as string) : ""
              }
              onChange={(e) => onChange(f.id, e.target.value)}
            />
          ) : questionStyle(f, config) === "buttons" ? (
            <div className="form-choices" role="radiogroup" aria-label={f.name}>
              {(f.options || []).map((option) => (
                <label key={option} className="form-choice">
                  <input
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
            <div className="form-scale" role="radiogroup" aria-label={f.name} onKeyDown={choiceKeys}>
              {Array.from(
                { length: SCALE_MAX - SCALE_MIN + 1 },
                (_, i) => SCALE_MIN + i,
              ).map((n, i, all) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={values[f.id] === n}
                  tabIndex={tabStop(i, all.indexOf(values[f.id] as number))}
                  aria-label={`${f.name}: ${n}`}
                  className={values[f.id] === n ? "active" : ""}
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
              describedBy={described(f.id)}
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
              describedBy={described(f.id)}
              // Visitors of a public form answer about themselves.
              autoComplete={internal ? undefined : { email: "email", phone: "tel" }[f.type as string]}
              value={values[f.id]}
              members={members as unknown as User[]}
              related={related as unknown as Record<string, Row[]>}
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
  value: unknown;
  disabled: boolean;
  onChange: (files: File[]) => void;
}) {
  const t = useT();
  const files = Array.isArray(value)
    ? value.filter((v): v is File => v instanceof File)
    : [];
  const [error, setError] = useState("");
  // The names of the files just chosen, announced to screen readers.
  const [chosen, setChosen] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="files-input" role="group" aria-label={name}>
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
            aria-label={t(`${name}: Dateien auswählen`, `${name}: choose files`)}
            onClick={() => picker.current?.click()}
          >
            {t("Dateien auswählen", "Choose files")}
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
