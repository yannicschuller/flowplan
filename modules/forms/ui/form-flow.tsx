"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { errorMessage } from "@/modules/platform/error-message";
import { serverMessage } from "@/modules/i18n/server-message";
// An ordinary form for the person answering it: questions with conditions,
// text blocks, pages with a progress bar, and – for signed-in people – a
// draft to continue later (form-draft.tsx). Also the parts surveys share:
// the thank-you screen (placeholders, redirect), the page flow and the
// buttons under a page.
import { useRef, useState, useMemo } from "react";
import { useHydrated } from "@tanstack/react-router";
import { DraftControls, type Draft } from "./form-draft";
import { ArrowLeft, ArrowRight, Check } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import FormQuestions from "./form-questions";
import type { SuggestSource } from "./form-suggest-input";
import { EMPTY_FORM_ANSWER, emptyFormAnswer, formItems, formLogicItems, validateFormValues, type FormConfig, type FormItem } from "@/modules/database-model/form-settings";
import { answersByName, evaluateLogic, fillPlaceholders, logicPages, redirectTarget } from "@/modules/database-model/form-logic";
import type { Field, Row } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { DONE_CHECK, NAV, PROGRESS, PROGRESS_BAR, STEP, SURVEY_TEXT, SURVEY_TEXT_BODY, WELCOME, WELCOME_TITLE } from "./survey-parts";

// After a failed check (#716): the first invalid question is scrolled into
// view and its first control takes the focus (the group itself when it has
// none), so the message is not missed at the bottom of a long page.
function focusFirstError(root: HTMLElement | null) {
  const group = root?.querySelector<HTMLElement>('fieldset[aria-invalid="true"]');
  if (!group) return;
  const control = group.querySelector<HTMLElement>(
    'input:not([type="hidden"]):not([hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
  );
  group.scrollIntoView?.({ block: "center", behavior: "smooth" });
  if (control) control.focus({ preventScroll: true });
  else {
    group.tabIndex = -1;
    group.focus({ preventScroll: true });
  }
}

export function useFocusFirstError() {
  const root = useRef<HTMLFormElement>(null);
  const [attempt, setAttempt] = useState(0);
  useLayoutSync(() => {
    if (attempt) focusFirstError(root.current);
  }, [attempt]);
  return { root, failed: () => setAttempt((n) => n + 1) };
}

// The thank-you screen: {Question} placeholders filled from the answers,
// then the optional redirect (https only) after the configured delay.
export function FormThanks({
  title,
  message,
  fields,
  values,
  redirect,
  preview = false,
  heading = "h2",
  survey = false,
  children,
}: {
  survey?: boolean;
  title: string;
  message: string;
  fields: Field[];
  values: Row["cells"];
  redirect?: { url: string; delay: number };
  preview?: boolean;
  heading?: "h2" | "h3";
  children?: React.ReactNode;
}) {
  const t = useT();
  const answer = useMemo(() => answersByName(fields, values), [fields, values]);
  const target = redirect?.url ? redirectTarget(redirect.url, answer) : null;
  const delay = redirect?.delay ?? 3;
  useSubscription(() => {
    const timer = target && !preview ? setTimeout(() => location.assign(target), delay * 1000) : undefined;
    return () => clearTimeout(timer);
  }, [target, delay, preview]);
  const Heading = heading;
  return (
    <div className={survey ? WELCOME : "flex flex-col items-center gap-3.75 px-1.25 py-7.5 text-success"} role="status">
      {survey ? (
        <span className={DONE_CHECK}>
          <Check weight="bold" />
        </span>
      ) : (
        <Check className="size-10" />
      )}
      <Heading className={survey && heading === "h2" ? WELCOME_TITLE : undefined}>{fillPlaceholders(title, answer)}</Heading>
      {message && <p className="whitespace-pre-wrap">{fillPlaceholders(message, answer)}</p>}
      {children}
      {target && (
        <p className={cn("muted small", !survey && "whitespace-pre-wrap")}>
          {preview
            ? t(`Nach dem Absenden geht es in ${delay} s weiter zu:`, `After sending, people go on in ${delay} s to:`)
            : t("Du wirst gleich weitergeleitet:", "You will be redirected shortly:")}{" "}
          <a href={target} rel="noreferrer">
            {target}
          </a>
        </p>
      )}
    </div>
  );
}

// The page shown of a form or survey with several pages, held by its key so
// that a condition adding or removing an earlier page does not move the
// person to another one.
export function usePageFlow(pages: { key: string }[], initialPage = 0) {
  const [pageKey, setPageKey] = useState(() => pages[Math.min(initialPage, pages.length - 1)]?.key ?? "");
  const at = Math.max(0, pages.findIndex((p) => p.key === pageKey));
  const go = (index: number) => {
    setPageKey(pages[index].key);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };
  return { at, last: at === pages.length - 1, progress: pages.length > 1 ? Math.round((at / pages.length) * 100) : 0, go };
}

export function FlowProgress({ progress, className }: { progress: number; className?: string }) {
  const t = useT();
  return (
    <div className={cn(PROGRESS, className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={t("Fortschritt", "Progress")}>
      <span className={PROGRESS_BAR} style={{ width: `${progress}%` }} />
    </div>
  );
}

// Back, Next or Send, the draft button and "Page x of y" below the questions.
export function FlowNav({
  at,
  pageCount,
  last,
  busy,
  disabled = false,
  submitLabel,
  primaryClassName,
  onBack,
  draft,
  onSaveDraft,
}: {
  at: number;
  pageCount: number;
  last: boolean;
  busy: boolean;
  disabled?: boolean;
  submitLabel: string;
  primaryClassName?: string;
  onBack: () => void;
  draft?: { status: string };
  onSaveDraft: () => void;
}) {
  const t = useT();
  return (
    <div className={NAV}>
      {at > 0 && (
        <button type="button" className="button" disabled={busy} onClick={onBack}>
          <ArrowLeft /> {t("Zurück", "Back")}
        </button>
      )}
      <button className={cn("button primary", primaryClassName)} disabled={disabled || busy}>
        {busy ? t("Wird gesendet …", "Sending …") : last ? submitLabel : t("Weiter", "Next")}
        {!last && <ArrowRight />}
      </button>
      {draft && <DraftControls status={draft.status} disabled={disabled || busy} onSave={onSaveDraft} />}
      {pageCount > 1 && <span className={cn("muted", STEP)}>{t(`Seite ${at + 1} von ${pageCount}`, `Page ${at + 1} of ${pageCount}`)}</span>}
    </div>
  );
}

function formPages(fields: Field[], config: FormConfig, values: Row["cells"], internal: boolean) {
  const items = formItems(fields, config, internal);
  const logic = evaluateLogic(formLogicItems(items), values);
  const pages = logicPages(items, logic).map((p) => ({ key: p.brk?.id ?? "", title: p.brk?.kind === "page" ? p.brk.title : "", items: p.shown }));
  return { logic, pages };
}

export function FormFlow({
  fields,
  config,
  internal = false,
  members = [],
  related = {},
  upload,
  disabled = false,
  submitLabel,
  onSubmit,
  initial = null,
  draft,
  suggest,
}: {
  suggest?: SuggestSource;
  fields: Field[];
  config: FormConfig;
  internal?: boolean;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  upload?: (file: File) => Promise<string>;
  disabled?: boolean;
  submitLabel: string;
  // Gets the answers of shown questions; throws with a message on failure.
  onSubmit: (values: Row["cells"]) => Promise<void>;
  initial?: Draft;
  draft?: { status: string; save: (values: Row["cells"], page: number) => Promise<void> };
}) {
  // Only React can collect files and date drafts. Disable editing until it
  // takes over. The dialog method also prevents a native GET on requestSubmit().
  const hydrated = useHydrated();
  const [values, setValues] = useState<Row["cells"]>(initial?.cells || {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { logic, pages } = formPages(fields, config, values, internal);
  const invalid = useFocusFirstError();
  const { at, last, progress, go } = usePageFlow(pages, initial?.page);
  const page = pages[at];
  // Checks the questions of this page (the server checks everything).
  const check = () => {
    const result = validateFormValues(fields, config, values, internal);
    const here = new Set(page.items.filter((i) => i.kind === "question").map((i) => i.id));
    const mine = Object.fromEntries(Object.entries(result.errors).filter(([key]) => here.has(key)));
    setErrors(mine);
    if (Object.keys(mine).length) invalid.failed();
    return !Object.keys(mine).length;
  };
  const questions = (list: FormItem[]) =>
    list.map((item) =>
      item.kind === "question" ? (
        <FormQuestions
          key={item.id}
          only={item.id}
          fields={fields}
          config={config}
          values={values}
          errors={errors}
          disabled={!hydrated || disabled || busy}
          internal={internal}
          members={members}
          related={related}
          upload={upload}
          suggest={suggest}
          onChange={(id, value) => {
            setValues((previous) => ({ ...previous, [id]: value }));
            setErrors((previous) => ({ ...previous, [id]: "" }));
          }}
        />
      ) : item.kind === "text" ? (
        <div key={item.id} className="mx-0 mt-0 mb-5">
          {item.title && <h3 className={SURVEY_TEXT}>{item.title}</h3>}
          {item.body && <p className={SURVEY_TEXT_BODY}>{item.body}</p>}
        </div>
      ) : null,
    );
  return (
    // The questions are checked by check() with inline errors only (#716);
    // the browser's own bubbles are off (noValidate).
    <form
      ref={invalid.root}
      method={hydrated ? undefined : "dialog"}
      aria-busy={!hydrated || busy}
      noValidate
      className="survey-accent-blue display-grid gap-1"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!hydrated || disabled || busy) return;
        setError("");
        // A field whose draft cannot be read – a time the clock change skips
        // (modules/ui/ui/date-input.tsx) – marks itself with a custom validity
        // and shows its own message, while `values` still holds its last
        // valid answer. That stale answer must not go out: with noValidate
        // the browser no longer stops the submit, so this does.
        const unreadable = [...e.currentTarget.elements].find(
          (el): el is HTMLInputElement => el instanceof HTMLInputElement && el.validity.customError,
        );
        if (unreadable) {
          unreadable.focus();
          return;
        }
        if (!check()) return;
        if (!last) return go(at + 1);
        // Nothing filled in at all (#1564): the server refuses it too.
        if (emptyFormAnswer(fields, config, values, internal)) return setError(serverMessage(EMPTY_FORM_ANSWER));
        setBusy(true);
        try {
          await onSubmit(Object.fromEntries(Object.entries(values).filter(([key]) => !logic.hiddenFields.has(key))));
        } catch (err) {
          setError(errorMessage(err) ?? "");
        } finally {
          setBusy(false);
        }
      }}
    >
      {config.progress && pages.length > 1 && <FlowProgress progress={progress} className="mb-4" />}
      {page?.title && <h2 className="mx-0 mt-0 mb-3 text-[1.1875rem]">{page.title}</h2>}
      {questions(page?.items || [])}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <FlowNav
        at={at}
        pageCount={pages.length}
        last={last}
        busy={busy}
        disabled={!hydrated || disabled}
        submitLabel={submitLabel}
        onBack={() => go(at - 1)}
        draft={draft}
        onSaveDraft={() => draft?.save(values, at).catch(() => console.error("The form draft could not be saved"))}
      />
    </form>
  );
}
