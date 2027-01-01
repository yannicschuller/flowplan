"use client";
// An ordinary form for the person answering it: questions with conditions,
// text blocks, pages with a progress bar, and – for signed-in people – a
// draft to continue later. Also the shared thank-you screen (placeholders,
// redirect) and the draft hook used by forms and surveys.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "@phosphor-icons/react";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import FormQuestions from "./form-questions";
import { focusOn, focusSoon, useFocusOnChange } from "./focus-after";
import { isCancelled, type Watch } from "@/lib/progress-fetch";
import type { SuggestSource } from "./form-suggest-input";
import { EMPTY_FORM_ANSWER, emptyFormAnswer, formItems, formLogicItems, validateFormValues, withRequiredProperties, type FormConfig, type FormItem } from "@/lib/form-settings";
import { answersByName, evaluateLogic, fillPlaceholders, logicPages, redirectTarget } from "@/lib/form-logic";
import { prefersReducedMotion } from "@/lib/motion";
import type { Field } from "@/lib/types";

// After a failed check (#716): the first invalid question is scrolled into
// view and its first control takes the focus (the group itself when it has
// none), so the message is not missed at the bottom of a long page.
export function focusFirstError(root: HTMLElement | null) {
  const group = root?.querySelector<HTMLElement>('fieldset[aria-invalid="true"]');
  if (!group) return;
  const control = group.querySelector<HTMLElement>(
    'input:not([type="hidden"]):not([hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
  );
  group.scrollIntoView?.({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  if (control) control.focus({ preventScroll: true });
  else {
    group.tabIndex = -1;
    group.focus({ preventScroll: true });
  }
}

// Runs focusFirstError once the errors of a failed check are rendered.
export function useFocusFirstError() {
  const root = useRef<HTMLFormElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (attempt) focusFirstError(root.current);
  }, [attempt]);
  return { root, failed: () => setAttempt((n) => n + 1) };
}

// "Weiter" and "Zurück": the heading of the page that came takes the focus,
// and the page is read from its top. Without a title of its own the heading
// is for screen readers only.
export function usePageHeading(pageKey: string) {
  const ref = useFocusOnChange<HTMLHeadingElement>(pageKey);
  const shown = useRef(pageKey);
  useEffect(() => {
    if (shown.current === pageKey) return;
    shown.current = pageKey;
    window.scrollTo?.({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [pageKey]);
  return ref;
}
export function PageHeading({ ref, title, at, count }: { ref: React.Ref<HTMLHeadingElement>; title?: string; at: number; count: number }) {
  const t = useT();
  if (!title && count < 2) return null;
  return (
    <h2 ref={ref} tabIndex={-1} className={title ? "survey-page-title" : "sr-only"}>
      {title || t(`Seite ${at + 1} von ${count}`, `Page ${at + 1} of ${count}`)}
    </h2>
  );
}

export type Draft = { cells: Record<string, unknown>; page: number } | null;

// Save and continue later: loads the person's draft once and saves it on
// request. `enabled` is false for anonymous forms and previews.
export function useFormDraft(token: string, enabled: boolean) {
  const t = useT();
  const [state, setState] = useState<{ loaded: boolean; draft: Draft }>({ loaded: !enabled, draft: null });
  const [status, setStatus] = useState<"" | "saving" | "saved" | "failed">("");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetch(`/api/forms/${token}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { draft: null }))
      .catch(() => ({ draft: null }))
      .then((data: { draft: Draft }) => live && setState({ loaded: true, draft: data.draft || null }));
    return () => {
      live = false;
    };
  }, [token, enabled]);
  const save = useCallback(
    async (values: Record<string, unknown>, page: number) => {
      setStatus("saving");
      // Files stay in the browser; they are chosen again on sending.
      const cells = Object.fromEntries(Object.entries(values).filter(([, v]) => !(Array.isArray(v) && v.some((x) => typeof File !== "undefined" && x instanceof File))));
      const response = await fetch(`/api/forms/${token}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ cells, page }) }).catch(() => null);
      setStatus(response?.ok ? "saved" : "failed");
      if (!response?.ok) {
        const data = await response?.json().catch(() => ({}));
        throw new Error(serverMessage(data?.error) || t("Entwurf konnte nicht gespeichert werden. Versuche es noch einmal.", "The draft could not be saved. Try again."));
      }
    },
    [token, t],
  );
  return { enabled, ...state, status, save };
}

// The note and button for drafts below a form.
export function DraftControls({ status, disabled, onSave }: { status: string; disabled: boolean; onSave: () => void }) {
  const t = useT();
  return (
    <span className="form-draft">
      <button type="button" className="button" disabled={disabled || status === "saving"} onClick={onSave}>
        {t("Speichern und später weitermachen", "Save and continue later")}
      </button>
      {status === "saved" && <span className="muted small" role="status">{t("Entwurf gespeichert – du kannst später hier weitermachen.", "Draft saved – you can continue here later.")}</span>}
      {status === "failed" && <span className="error small" role="alert">{t("Entwurf konnte nicht gespeichert werden. Versuche es noch einmal.", "The draft could not be saved. Try again.")}</span>}
    </span>
  );
}

const takeFocus = (el: HTMLElement | null) => el?.focus();
// The thank-you screen: {Question} placeholders filled from the answers,
// then the optional redirect (https only) after the configured delay.
// `stay`: a private link to the request is shown, perhaps only here – then
// nobody is taken away from it, and the address is a button.
export function FormThanks({
  title,
  message,
  fields,
  values,
  redirect,
  stay = false,
  preview = false,
  heading = "h2",
  survey = false,
  children,
}: {
  survey?: boolean;
  title: string;
  message: string;
  fields: Field[];
  values: Record<string, unknown>;
  redirect?: { url: string; delay: number };
  stay?: boolean;
  preview?: boolean;
  heading?: "h2" | "h3";
  children?: React.ReactNode;
}) {
  const t = useT();
  const answer = useMemo(() => answersByName(fields, values), [fields, values]);
  const target = redirect?.url ? redirectTarget(redirect.url, answer) : null;
  const delay = redirect?.delay ?? 3;
  // "Hier bleiben": the timer is off, the address stays as a button.
  const [stopped, setStopped] = useState(false);
  const held = stay || stopped;
  useEffect(() => {
    if (!target || preview || held) return;
    const timer = setTimeout(() => location.assign(target), delay * 1000);
    return () => clearTimeout(timer);
  }, [target, delay, preview, held]);
  const Heading = heading;
  // Takes the place of the form with the button that sent it.
  const done = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (done.current) focusOn(done.current);
  }, []);
  const messageId = useId();
  return (
    <div className={survey ? "survey-done" : "success"}>
      {survey ? (
        <span className="survey-done-check">
          <Check weight="bold" />
        </span>
      ) : (
        <Check />
      )}
      <Heading ref={done} tabIndex={-1} aria-describedby={message ? messageId : undefined}>
        {fillPlaceholders(title, answer)}
      </Heading>
      {message && <p id={messageId} className="form-thanks-text">{fillPlaceholders(message, answer)}</p>}
      {children}
      {target && held && (
        <a className="button" href={target} rel="noreferrer" ref={stopped ? takeFocus : undefined}>
          {t(`Weiter zu ${new URL(target).hostname}`, `Continue to ${new URL(target).hostname}`)}
        </a>
      )}
      {target && !held && (
        <p className="muted small">
          {preview
            ? t(`Nach dem Absenden geht es in ${delay} s weiter zu:`, `After sending, people go on in ${delay} s to:`)
            : t("Du wirst gleich weitergeleitet:", "You will be redirected shortly:")}{" "}
          <a href={target} rel="noreferrer">
            {target}
          </a>
        </p>
      )}
      {target && !held && !preview && (
        <button type="button" className="button" onClick={() => setStopped(true)}>
          {t("Hier bleiben", "Stay here")}
        </button>
      )}
    </div>
  );
}

// Pages of an ordinary form for these answers.
export function useFormPages(fields: Field[], config: FormConfig, values: Record<string, unknown>, internal: boolean) {
  const items = useMemo(() => formItems(fields, config, internal), [fields, config, internal]);
  const logic = evaluateLogic(formLogicItems(items), values);
  const pages = logicPages(items, logic).map((p) => ({ key: p.brk?.id ?? "", title: p.brk?.kind === "page" ? p.brk.title : "", items: p.shown }));
  return { items, logic, pages };
}

export function FormFlow({
  fields,
  config: given,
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
  sending,
}: {
  suggest?: SuggestSource;
  // Above the buttons: files on their way (components/upload-lines.tsx).
  sending?: React.ReactNode;
  fields: Field[];
  config: FormConfig;
  internal?: boolean;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  upload?: (file: File, watch?: Watch) => Promise<string>;
  disabled?: boolean;
  submitLabel: string;
  // Gets the answers of shown questions; throws with a message on failure.
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
  initial?: Draft;
  draft?: { status: string; save: (values: Record<string, unknown>, page: number) => Promise<void> };
}) {
  const t = useT();
  const [values, setValues] = useState<Record<string, unknown>>(initial?.cells || {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Properties required under conditions (#1953): as the answers so far have it.
  const config = useMemo(() => withRequiredProperties(fields, given, values, internal), [fields, given, values, internal]);
  const { logic, pages } = useFormPages(fields, given, values, internal);
  const invalid = useFocusFirstError();
  const [pageKey, setPageKey] = useState(() => pages[Math.min(initial?.page ?? 0, pages.length - 1)]?.key ?? "");
  const at = Math.max(0, pages.findIndex((p) => p.key === pageKey));
  const page = pages[at];
  const last = at === pages.length - 1;
  // Checks the questions of this page (the server checks everything).
  const check = () => {
    const result = validateFormValues(fields, config, values, internal);
    const here = new Set(page.items.filter((i) => i.kind === "question").map((i) => i.id));
    const mine = Object.fromEntries(Object.entries(result.errors).filter(([key]) => here.has(key)));
    setErrors(mine);
    if (Object.keys(mine).length) invalid.failed();
    return !Object.keys(mine).length;
  };
  const heading = usePageHeading(pageKey);
  const go = (index: number) => setPageKey(pages[index].key);
  const progress = pages.length > 1 ? Math.round((at / pages.length) * 100) : 0;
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
          disabled={disabled || busy}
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
        <div key={item.id} className="survey-text form-text-block">
          {item.title && <h3>{item.title}</h3>}
          {item.body && <p>{item.body}</p>}
        </div>
      ) : null,
    );
  return (
    // The questions are checked by check() with inline errors only (#716);
    // the browser's own bubbles are off (noValidate).
    <form
      ref={invalid.root}
      // Without the page's script the answers go nowhere, not into the address.
      method="post"
      action="/api/auth/no-script"
      noValidate
      className="form-flow"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        // A field whose draft cannot be read – a time the clock change skips
        // (components/date-input.tsx) – marks itself with a custom validity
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
          // Answers of questions hidden by conditions are not sent.
          await onSubmit(Object.fromEntries(Object.entries(values).filter(([key]) => !logic.hiddenFields.has(key))));
        } catch (err) {
          // Stopped by the person: the answers stand here as they were.
          if (!isCancelled(err)) setError((err as Error).message);
          else focusSoon(() => invalid.root.current?.querySelector(".survey-nav .primary"), document.body);
        } finally {
          setBusy(false);
        }
      }}
    >
      {config.progress && pages.length > 1 && (
        <div className="survey-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={t("Fortschritt", "Progress")}>
          <span style={{ width: `${progress}%` }} />
        </div>
      )}
      <PageHeading ref={heading} title={page?.title} at={at} count={pages.length} />
      {questions(page?.items || [])}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {sending}
      <div className="survey-nav">
        {at > 0 && (
          <button type="button" className="button" disabled={busy} onClick={() => go(at - 1)}>
            <ArrowLeft /> {t("Zurück", "Back")}
          </button>
        )}
        <button className="button primary" disabled={disabled || busy}>
          {busy ? t("Wird gesendet …", "Sending …") : last ? submitLabel : t("Weiter", "Next")}
          {!last && <ArrowRight />}
        </button>
        {draft && <DraftControls status={draft.status} disabled={disabled || busy} onSave={() => void draft.save(values, at).catch(() => {})} />}
        {pages.length > 1 && <span className="muted survey-step">{t(`Seite ${at + 1} von ${pages.length}`, `Page ${at + 1} of ${pages.length}`)}</span>}
      </div>
    </form>
  );
}
