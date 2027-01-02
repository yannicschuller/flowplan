"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Star } from "@phosphor-icons/react";
import { useT, useLocale } from "./i18n";
import { Select } from "./select";
import { choiceKeys, tabStop } from "./choice-keys";
import { focusSoon, useAfterMove } from "./focus-after";
import { describedBy, FormFiles, QuestionLegend } from "./form-questions";
import { NumberTextInput } from "./number-text-input";
import { FormText } from "./inline-text";
import { DraftControls, FormThanks, PageHeading, useFocusFirstError, usePageHeading, type Draft } from "./form-flow";
import { logicPages } from "@/lib/form-logic";
import { isQuestion, questionFields, range, surveyLogic, surveyLogicItems, validateSurvey, type Survey, type SurveyItem, type SurveyQuestion } from "@/lib/survey";
import { surveyRequired } from "@/lib/form-settings";
import { isCancelled } from "@/lib/progress-fetch";
import type { Field } from "@/lib/types";

type Texts = { title: string; description: string; submitLabel: string; successTitle: string; successMessage: string };

// Shuffles once per visit (options of questions with "random order").
function shuffled<T>(list: T[], seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// A survey for the person answering it: welcome screen, pages with a
// progress bar, all question types, conditions, thank-you screen.
export function SurveyRunner({
  survey: given,
  fields,
  texts,
  onSubmit,
  after,
  preview = false,
  titled = false,
  redirect,
  stay = !!after,
  initial = null,
  draft,
  sending,
}: {
  survey: Survey;
  fields: Field[];
  texts: Texts;
  // Throws with a message when the answer could not be saved.
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
  // Above the buttons: files on their way (components/upload-lines.tsx).
  sending?: React.ReactNode;
  // Shown on the thank-you screen (e.g. the link of a customer portal).
  after?: React.ReactNode;
  preview?: boolean;
  // The page's own heading (h1) is the survey's title: on the public page,
  // where the welcome screen otherwise leaves it without one (#716).
  titled?: boolean;
  // Where the thank-you screen leads (https only, {Question} placeholders).
  redirect?: { url: string; delay: number };
  // Not by itself: the link of the customer portal is on that screen.
  stay?: boolean;
  // Save and continue later.
  initial?: Draft;
  draft?: { status: string; save: (values: Record<string, unknown>, page: number) => Promise<void> };
}) {
  const t = useT();
  const locale = useLocale();
  const [started, setStarted] = useState(!given.welcome.enabled || !!initial);
  const [values, setValues] = useState<Record<string, unknown>>(initial?.cells || {});
  // Properties required under conditions (#1953): as the answers so far have it.
  const survey = useMemo(() => surveyRequired(given, fields, values), [given, fields, values]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const seed = useMemo(() => Math.random().toString(36), []);
  const invalid = useFocusFirstError();
  // After the welcome screen the survey's title heads the questions and
  // takes the focus (#716), so the move to the first page is announced.
  const [welcomed, setWelcomed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (welcomed) heading.current?.focus();
  }, [welcomed]);
  // Pages whose break is hidden or that show nothing are skipped.
  const logic = surveyLogic(survey, values);
  const byId = new Map(survey.items.map((i) => [i.id, i]));
  const pages = logicPages(surveyLogicItems(survey), logic).map((p) => ({
    key: p.brk?.id ?? "",
    title: p.brk ? ((byId.get(p.brk.id) as { title?: string })?.title ?? "") : "",
    items: p.shown.map((i) => byId.get(i.id)!),
  }));
  const [pageKey, setPageKey] = useState(() => pages[Math.min(initial?.page ?? 0, pages.length - 1)]?.key ?? "");
  const at = Math.max(0, pages.findIndex((p) => p.key === pageKey));
  const current = pages[at];
  const last = at === pages.length - 1;
  const pageHeading = usePageHeading(pageKey);
  const set = (field: string, value: unknown) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: "" }));
  };
  // Checks the current page only (the server checks everything); the whole
  // survey is checked so conditions see the answers of earlier pages.
  const check = () => {
    const result = validateSurvey(survey, fields, values, locale);
    const here = new Set((current?.items || []).filter(isQuestion).flatMap(questionFields));
    // Files are held as File objects until sending.
    for (const item of current?.items || [])
      if (isQuestion(item) && item.type === "file" && item.required && !(Array.isArray(values[item.field]) && (values[item.field] as unknown[]).length))
        result.errors[item.field] = t("Bitte eine Datei wählen.", "Please choose a file.");
    const mine = Object.fromEntries(Object.entries(result.errors).filter(([key]) => here.has(key)));
    setErrors(mine);
    if (Object.keys(mine).length) invalid.failed();
    return !Object.keys(mine).length;
  };
  const next = async () => {
    if (!check()) return;
    if (!last) {
      setPageKey(pages[at + 1].key);
      return;
    }
    setBusy(true);
    setError("");
    try {
      // Answers of questions hidden by conditions are not sent.
      const answers = Object.fromEntries(Object.entries(values).filter(([k]) => !logic.hiddenFields.has(k)));
      await onSubmit(answers);
      setDone(answers);
    } catch (e) {
      // Stopped by the person: the answers stand here as they were.
      if (!isCancelled(e)) setError((e as Error).message);
      else focusSoon(() => invalid.root.current?.querySelector(".survey-nav .primary"), document.body);
    } finally {
      setBusy(false);
    }
  };
  const progress = pages.length > 1 ? Math.round((at / pages.length) * 100) : 0;
  return (
    <div className={`survey survey-accent-${survey.accent}`}>
      {!started ? (
        <div className="survey-welcome">
          {titled ? <h1>{survey.welcome.title || texts.title}</h1> : <h2>{survey.welcome.title || texts.title}</h2>}
          {(survey.welcome.text || texts.description) && <p className="form-description">{survey.welcome.text || <FormText value={texts.description} />}</p>}
          <button
            className="button primary survey-primary"
            onClick={() => {
              setStarted(true);
              setWelcomed(true);
            }}
          >
            {survey.welcome.button || t("Los geht's", "Start||survey")} <ArrowRight />
          </button>
        </div>
      ) : done ? (
        <FormThanks survey title={texts.successTitle} message={texts.successMessage} fields={fields} values={done} redirect={redirect} stay={stay} preview={preview}>
          {after}
        </FormThanks>
      ) : (
        <>
          {survey.welcome.enabled && (
            <SurveyTitle level={titled ? "h1" : "h2"} ref={heading}>
              {texts.title}
            </SurveyTitle>
          )}
          {survey.progress && pages.length > 1 && (
            <div className="survey-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={t("Fortschritt", "Progress")}>
              <span style={{ width: `${progress}%` }} />
            </div>
          )}
          <PageHeading ref={pageHeading} title={current?.title} at={at} count={pages.length} />
          <form
            ref={invalid.root}
            method="post"
            action="/api/auth/no-script"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void next();
            }}
          >
            {(current?.items || []).map((item) => (
              <Item key={item.id} own={titled} item={item} fields={fields} values={values} errors={errors} seed={seed} disabled={busy} onChange={set} />
            ))}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {sending}
            <div className="survey-nav">
              {at > 0 && (
                <button type="button" className="button" disabled={busy} onClick={() => setPageKey(pages[at - 1].key)}>
                  <ArrowLeft /> {t("Zurück", "Back")}
                </button>
              )}
              <button className="button primary survey-primary" disabled={busy}>
                {busy ? t("Wird gesendet …", "Sending …") : last ? texts.submitLabel : t("Weiter", "Next")}
                {!last && <ArrowRight />}
              </button>
              {draft && !preview && <DraftControls status={draft.status} disabled={busy} onSave={() => void draft.save(values, at).catch(() => {})} />}
              {pages.length > 1 && (
                <span className="muted survey-step">
                  {t(`Seite ${at + 1} von ${pages.length}`, `Page ${at + 1} of ${pages.length}`)}
                </span>
              )}
            </div>
          </form>
        </>
      )}
    </div>
  );
}

// The survey's title above the questions once the welcome screen is done.
function SurveyTitle({ level, ref, children }: { level: "h1" | "h2"; ref: React.Ref<HTMLHeadingElement>; children: React.ReactNode }) {
  const Heading = level;
  return (
    <div className="form-heading survey-heading">
      <Heading ref={ref} tabIndex={-1}>
        {children}
      </Heading>
    </div>
  );
}

function Item({
  item,
  fields,
  values,
  errors,
  seed,
  disabled,
  own,
  onChange,
}: {
  // The public page: visitors answer about themselves.
  own: boolean;
  item: SurveyItem;
  fields: Field[];
  values: Record<string, unknown>;
  errors: Record<string, string>;
  seed: string;
  disabled: boolean;
  onChange: (field: string, value: unknown) => void;
}) {
  if (item.kind === "text")
    return (
      <div className="survey-text">
        {item.title && <h3>{item.title}</h3>}
        {item.body && <p>{item.body}</p>}
      </div>
    );
  if (item.kind !== "question") return null;
  const field = fields.find((f) => f.id === item.field);
  const title = item.title || field?.name || "";
  const errorIds = item.type === "matrix" ? item.rows.map((r) => r.field) : [item.field];
  const message = errorIds.map((id) => errors[id]).find(Boolean);
  const id = `q-${item.id}`;
  const limits = item.type === "multiple" && !!(item.minChoices || item.maxChoices);
  const described = describedBy(item.description && `${id}-text`, limits && `${id}-limits`, message && `${id}-error`);
  return (
    <fieldset className="survey-question" aria-describedby={described} aria-invalid={!!message}>
      <QuestionLegend title={title} required={!!item.required} />
      {item.description && <p className="question-description" id={`${id}-text`}><FormText value={item.description} /></p>}
      <Answer q={item} field={field} values={values} seed={seed} disabled={disabled} own={own} onChange={onChange} label={title} describedBy={described} limitsId={`${id}-limits`} />
      {message && (
        <p className="error field-error" id={`${id}-error`} role="alert">
          {message}
        </p>
      )}
    </fieldset>
  );
}

function Answer({
  q,
  field,
  values,
  seed,
  disabled,
  own,
  label,
  describedBy: described,
  limitsId,
  onChange,
}: {
  own: boolean;
  describedBy?: string;
  limitsId: string;
  q: SurveyQuestion;
  field?: Field;
  values: Record<string, unknown>;
  seed: string;
  disabled: boolean;
  label: string;
  onChange: (field: string, value: unknown) => void;
}) {
  const t = useT();
  const moved = useAfterMove();
  const value = values[q.field];
  const set = (v: unknown) => onChange(q.field, v);
  const options = q.randomize ? shuffled(field?.options || [], `${seed}${q.id}`) : field?.options || [];
  const otherValue = typeof value === "string" && value && !options.includes(value) ? value : "";
  const [otherOn, setOtherOn] = useState(!!otherValue);
  const r = range(q);
  switch (q.type) {
    case "long":
      return <textarea aria-label={label} aria-describedby={described} rows={5} maxLength={10000} placeholder={q.placeholder} disabled={disabled} value={typeof value === "string" ? value : ""} onChange={(e) => set(e.target.value)} />;
    case "short":
    case "email":
    case "phone":
    case "url":
    case "date":
    case "time":
      return (
        <input
          aria-label={label}
          aria-describedby={described}
          autoComplete={own ? { email: "email", phone: "tel" }[q.type as string] : undefined}
          type={{ short: "text", email: "email", phone: "tel", url: "url", date: "date", time: "time" }[q.type]}
          placeholder={q.placeholder || (q.type === "url" ? "https://" : "")}
          disabled={disabled}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => set(e.target.value)}
        />
      );
    // Typed as text, as in the app: a number field dropped or misread
    // "1.234,56" without a word (lib/number-input.ts).
    case "number":
      return <NumberTextInput aria-label={label} aria-describedby={described} placeholder={q.placeholder || undefined} disabled={disabled} value={value} onValue={set} onUnreadable={set} />;
    case "single":
    case "yesno":
      return (
        <div className={`survey-choices${q.type === "yesno" ? " survey-yesno" : ""}`} role="radiogroup" aria-label={label}>
          {options.map((o) => (
            <label key={o} className={`survey-choice${value === o ? " active" : ""}`}>
              <input type="radio" name={q.id} disabled={disabled} checked={value === o && !otherOn} onChange={() => (setOtherOn(false), set(o))} />
              <span>{o}</span>
            </label>
          ))}
          {q.other && q.type === "single" && (
            <label className={`survey-choice survey-other${otherOn ? " active" : ""}`}>
              <input type="radio" name={q.id} disabled={disabled} checked={otherOn} onChange={() => (setOtherOn(true), set(otherValue))} />
              <span>{t("Andere:", "Other:")}</span>
              <input aria-label={t(`${label}: andere Antwort`, `${label}: other answer`)} maxLength={300} disabled={disabled || !otherOn} value={otherValue} onChange={(e) => set(e.target.value)} />
            </label>
          )}
        </div>
      );
    case "dropdown":
      return (
        <div className="survey-dropdown">
          <Select aria-label={label} aria-describedby={described} disabled={disabled} value={otherOn ? "@other" : typeof value === "string" ? value : ""} onChange={(e) => (e.target.value === "@other" ? (setOtherOn(true), set("")) : (setOtherOn(false), set(e.target.value)))}>
            <option value="">{t("Bitte wählen …", "Please choose …")}</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
            {q.other && <option value="@other">{t("Andere …", "Other …")}</option>}
          </Select>
          {otherOn && <input aria-label={t(`${label}: andere Antwort`, `${label}: other answer`)} maxLength={300} disabled={disabled} value={otherValue} onChange={(e) => set(e.target.value)} />}
        </div>
      );
    case "multiple": {
      const list = Array.isArray(value) ? (value as string[]) : [];
      const extra = list.find((v) => !options.includes(v)) ?? (otherOn ? "" : undefined);
      const toggle = (o: string, on: boolean) => set(on ? [...list.filter((v) => options.includes(v) || v !== o), o] : list.filter((v) => v !== o));
      return (
        <div className="survey-choices" role="group" aria-label={label}>
          {options.map((o) => (
            <label key={o} className={`survey-choice${list.includes(o) ? " active" : ""}`}>
              <input type="checkbox" disabled={disabled} checked={list.includes(o)} onChange={(e) => toggle(o, e.target.checked)} />
              <span>{o}</span>
            </label>
          ))}
          {q.other && (
            <label className={`survey-choice survey-other${otherOn ? " active" : ""}`}>
              <input
                type="checkbox"
                disabled={disabled}
                checked={otherOn}
                onChange={(e) => {
                  setOtherOn(e.target.checked);
                  if (!e.target.checked) set(list.filter((v) => options.includes(v)));
                }}
              />
              <span>{t("Andere:", "Other:")}</span>
              <input
                aria-label={t(`${label}: andere Antwort`, `${label}: other answer`)}
                maxLength={300}
                disabled={disabled || !otherOn}
                value={extra ?? ""}
                onChange={(e) => set([...list.filter((v) => options.includes(v)), ...(e.target.value ? [e.target.value] : [])])}
              />
            </label>
          )}
          {(q.minChoices || q.maxChoices) && (
            <small className="muted" id={limitsId}>
              {q.minChoices && q.maxChoices
                ? t(`${q.minChoices} bis ${q.maxChoices} auswählen`, `Choose ${q.minChoices} to ${q.maxChoices}`)
                : q.maxChoices
                  ? t(`Höchstens ${q.maxChoices} auswählen`, `Choose at most ${q.maxChoices}`)
                  : t(`Mindestens ${q.minChoices} auswählen`, `Choose at least ${q.minChoices}`)}
            </small>
          )}
        </div>
      );
    }
    case "rating":
      return (
        <div className="survey-stars" role="radiogroup" aria-label={label} onKeyDown={choiceKeys}>
          {Array.from({ length: r.max! }, (_, i) => i + 1).map((n, i, all) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              tabIndex={tabStop(i, all.indexOf(value as number))}
              aria-label={t(`${n} von ${r.max} Sternen`, `${n} of ${r.max} stars`)}
              className={typeof value === "number" && n <= value ? "on" : ""}
              disabled={disabled}
              onClick={() => set(value === n ? null : n)}
            >
              <Star weight={typeof value === "number" && n <= value ? "fill" : "regular"} />
            </button>
          ))}
        </div>
      );
    case "nps":
    case "scale": {
      const numbers = Array.from({ length: r.max! - r.min! + 1 }, (_, i) => r.min! + i);
      return (
        <div className="survey-scale-wrap">
          <div className={`survey-scale${q.type === "nps" ? " nps" : ""}`} role="radiogroup" aria-label={label} style={{ "--scale-count": numbers.length, "--scale-half": numbers.length > 7 ? Math.ceil(numbers.length / 2) : numbers.length } as React.CSSProperties} onKeyDown={choiceKeys}>
            {numbers.map((n, i) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={value === n}
                tabIndex={tabStop(i, numbers.indexOf(value as number))}
                aria-label={`${label}: ${n}`}
                data-band={q.type === "nps" ? (n <= 6 ? "low" : n <= 8 ? "mid" : "high") : undefined}
                className={value === n ? "active" : ""}
                disabled={disabled}
                onClick={() => set(value === n ? null : n)}
              >
                {n}
              </button>
            ))}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div className="survey-scale-labels">
              <span>{q.minLabel}</span>
              <span>{q.maxLabel}</span>
            </div>
          )}
        </div>
      );
    }
    case "slider": {
      const current = typeof value === "number" ? value : null;
      return (
        <div className="survey-slider">
          <input
            type="range"
            aria-label={label}
            aria-describedby={described}
            // Not answered yet: the thumb in the middle is paler, and a click
            // on it, Enter or Space takes the value it stands on (a range
            // input reports only changes).
            aria-valuetext={current === null ? t("noch keine Antwort", "no answer yet") : undefined}
            data-empty={current === null || undefined}
            onClick={(e) => current === null && set(Number(e.currentTarget.value))}
            onKeyDown={(e) => {
              if (current !== null || (e.key !== "Enter" && e.key !== " ")) return;
              e.preventDefault();
              set(Number(e.currentTarget.value));
            }}
            min={r.min}
            max={r.max}
            step={r.step}
            disabled={disabled}
            value={current ?? ((r.min ?? 0) + (r.max ?? 100)) / 2}
            onChange={(e) => set(Number(e.target.value))}
          />
          <output>{current ?? "–"}</output>
          {(q.minLabel || q.maxLabel) && (
            <div className="survey-scale-labels">
              <span>{q.minLabel || r.min}</span>
              <span>{q.maxLabel || r.max}</span>
            </div>
          )}
        </div>
      );
    }
    case "ranking": {
      const order = Array.isArray(value) && (value as string[]).length === options.length ? (value as string[]) : options;
      const move = (i: number, d: -1 | 1, pressed: Element) => {
        const next = [...order];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        set(next);
        moved(pressed, order[i], i + d, order.length);
      };
      return (
        <ol className="survey-ranking" aria-label={label}>
          {order.map((o, i) => (
            <li key={o}>
              <span className="survey-rank">{i + 1}</span>
              <span>{o}</span>
              <button type="button" className="icon-button" aria-label={t(`${o} nach oben`, `${o} up`)} disabled={disabled || i === 0} onClick={(e) => move(i, -1, e.currentTarget)}>
                <ArrowUp />
              </button>
              <button type="button" className="icon-button" aria-label={t(`${o} nach unten`, `${o} down`)} disabled={disabled || i === order.length - 1} onClick={(e) => move(i, 1, e.currentTarget)}>
                <ArrowDown />
              </button>
            </li>
          ))}
          {!Array.isArray(value) && (
            <li className="survey-ranking-hint">
              <button type="button" className="text-button" disabled={disabled} onClick={() => set(order)}>
                {t("Reihenfolge so übernehmen", "Keep this order")}
              </button>
            </li>
          )}
        </ol>
      );
    }
    case "matrix":
      return (
        <div className="survey-matrix-wrap">
          <table className="survey-matrix">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">{t("Zeile", "Row")}</span>
                </th>
                {q.columns.map((c) => (
                  <th scope="col" key={c}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.rows.map((row) => (
                <tr key={row.field} role="radiogroup" aria-label={row.label}>
                  <th scope="row">{row.label}</th>
                  {q.columns.map((c) => (
                    <td key={c} data-label={c}>
                      <input type="radio" name={`${q.id}-${row.field}`} aria-label={`${row.label}: ${c}`} disabled={disabled} checked={values[row.field] === c} onChange={() => onChange(row.field, c)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "file":
      return <FormFiles name={label} value={value} disabled={disabled} onChange={(files) => set(files)} />;
  }
}
