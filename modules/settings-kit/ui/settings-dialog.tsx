"use client";
// The settings dialog layout (first made for the channel settings, #951)
// as building blocks for every dialog that edits settings. Styles in
// app/settings-dialog.css (classes sd-*).
//
//   <SettingsDialog title subtitle onClose sections section onSection
//                   onSubmit? footer? className?>
//     A wide dialog of fixed height (it does not jump between sections):
//     the sections on the left as a vertical tab list (icon + label, the
//     chosen one filled), on phones a bottom sheet with pill tabs on top.
//     Arrow keys, Home and End move between the tabs. `section` and
//     `onSection` are controlled (useState in the caller). Without
//     `sections` it is a plain dialog (a confirmation step of the same
//     dialog keeps its Modal mounted). `onSubmit` wraps everything in one
//     <form>; `footer` sits sticky at the dialog's foot (SettingsFooter).
//   <SettingsSection title hint? status?>  one section: a heading with a
//     one-line description (and the saving state, SaveState) above groups.
//   <SettingsGroup title? danger? onSubmit? labelled? className?>  a
//     bordered group with a small uppercase label; `danger`: the red danger
//     zone (use className "sd-danger-button" on its buttons); `onSubmit`: a
//     <form>; `labelled`: role="group" named by the title (only where a
//     group's name is wanted – it also answers getByLabel(title)).
//   <SettingsRow label hint? htmlFor? wide? inline?>  label and a muted
//     hint left, the control (children) right; `wide`: the control below
//     (text fields, lists); `inline`: a small control stays beside the
//     text on phones too. Without children: a row of text only.
//   <SettingsToggle label hint? checked onChange disabled?>  a row with a
//     switch on the right – a native checkbox (getByLabel, check()).
//   <SettingsBlock>  free content inside a group, padded like a row.
//   <ChoiceCards name label value options onPick disabled?>  a single
//     choice as bordered cards (title + one line); the chosen one tinted.
//     An option's `preview`: a small sketch beside its text (decorative).
//     `onPick` may return a promise (saved at once): the card shows the
//     choice until it settles.
//   <Segmented …>  the same for two or three short options.
//   <SettingsNote>  a quiet note (why something is read-only).
//   <DialogFooter text?>  the same footer sticky at the foot of a plain
//     <Modal> (what SettingsDialog's `footer` does).
//   <SettingsDisclosure label defaultOpen?>  more on demand: a quiet button
//     with a turning caret (aria-expanded) instead of a native <details>.
//   <SettingsFooter text?>  "Ungespeicherte Änderungen" + Abbrechen /
//     Speichern (children): at a group's foot or as the dialog's `footer`;
//     render it only while something changed, or always for a form that
//     saves as a whole.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { CaretRight, type Icon } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
import { SaveState, type SaveStatus } from "@/modules/ui/ui/form-primitives";
import { useT } from "@/modules/i18n/ui/i18n";

export type SettingsSectionItem<K extends string> = {
  id: K;
  label: string;
  icon: Icon;
  // Something small after the label (a lock for a locked journal).
  badge?: ReactNode;
};

export function SettingsDialog<K extends string>({
  title,
  subtitle,
  onClose,
  sections,
  section,
  onSection,
  navLabel,
  onSubmit,
  footer,
  className = "",
  onCloseAutoFocus,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  // Where focus goes on closing (as in Modal).
  onCloseAutoFocus?: (event: Event) => void;
  sections?: readonly SettingsSectionItem<K>[];
  section?: K;
  onSection?: (section: K) => void;
  // The tab list's name (default "Bereiche der Einstellungen").
  navLabel?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const layout = !!sections?.length;
  // A section starts at its top.
  useLayoutSync(() => {
    if (section === undefined) return;
    const scroller = tabs.current?.closest(".modal");
    if (scroller) scroller.scrollTop = 0;
  }, [section]);
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!sections) return;
    const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const index = sections.findIndex((s) => s.id === section);
    const next = e.key === "Home" ? 0 : e.key === "End" ? sections.length - 1 : (index + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1) + sections.length) % sections.length;
    onSection?.(sections[next].id);
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  };
  const body = layout ? (
    <div className="sd-layout display-grid [align-items:start]">
      <div className="sd-nav top-fixed-48" role="tablist" aria-orientation="vertical" aria-label={navLabel ?? t("Bereiche der Einstellungen", "Settings sections")} ref={tabs} onKeyDown={onTabKey}>
        {sections!.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              id={`${id}-tab-${s.id}`}
              aria-selected={section === s.id}
              aria-controls={`${id}-panel`}
              tabIndex={section === s.id ? 0 : -1}
              className="sd-tab flex items-center min-h-fixed-32 text-left justify-start"
              onClick={() => onSection?.(s.id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{s.label}</span>
              {s.badge}
            </button>
          );
        })}
      </div>
      <div className="sd-panel min-w-[0]" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${section}`}>
        {children}
      </div>
    </div>
  ) : (
    children
  );
  const content = (
    <>
      {body}
      {footer && <div className="sd-dialog-footer">{footer}</div>}
    </>
  );
  return (
    <Modal open onClose={onClose} onCloseAutoFocus={onCloseAutoFocus} title={title} subtitle={subtitle} sheet wide={layout} className={`${layout ? "sd-dialog" : ""} ${className}`.trim()}>
      {onSubmit ? (
        <form className="sd-form contents" onSubmit={onSubmit}>
          {content}
        </form>
      ) : (
        content
      )}
    </Modal>
  );
}

// One section: its heading with an explanation and the saving state.
export function SettingsSection({ title, hint, status, children, className = "" }: { title: string; hint?: ReactNode; status?: SaveStatus; children: ReactNode; className?: string }) {
  return (
    <section className={`sd-section ${className}`.trim()}>
      <header className="sd-head flex items-start justify-between gap-fixed-16">
        <div>
          <h3>{title}</h3>
          {hint && <p>{hint}</p>}
        </div>
        {status && <SaveState status={status} />}
      </header>
      {children}
    </section>
  );
}

// A bordered group of rows with a small uppercase label.
export function SettingsGroup({
  title,
  danger = false,
  labelled = false,
  className = "",
  onSubmit,
  children,
  id,
}: {
  title?: ReactNode;
  danger?: boolean;
  labelled?: boolean;
  className?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  id?: string;
}) {
  const titleId = useId();
  const classes = `sd-group${danger ? " sd-danger" : ""}${className ? ` ${className}` : ""}`;
  const named = labelled && !!title;
  const inner = (
    <>
      {title && (
        <h4 className="sd-group-title" id={titleId}>
          {title}
        </h4>
      )}
      {children}
    </>
  );
  return onSubmit ? (
    <form className={classes} id={id} onSubmit={onSubmit} aria-labelledby={named ? titleId : undefined}>
      {inner}
    </form>
  ) : (
    <div className={classes} id={id} role={named ? "group" : undefined} aria-labelledby={named ? titleId : undefined}>
      {inner}
    </div>
  );
}

// One row: label and explanation left, the control right (stacked on phones).
// `inline`: a small control (a switch, a button) stays beside the text on phones.
export function SettingsRow({
  label,
  hint,
  children,
  wide = false,
  inline = false,
  htmlFor,
  hintId,
  className = "",
}: {
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  wide?: boolean;
  inline?: boolean;
  htmlFor?: string;
  // The hint's id, for aria-describedby on the control.
  hintId?: string;
  className?: string;
}) {
  return (
    <div className={`sd-row${wide ? " wide" : ""}${inline ? " inline" : ""}${className ? ` ${className}` : ""}`}>
      <div className="sd-row-text display-grid gap-fixed-2 min-w-[0]">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="sd-row-label">{label}</span>}
        {hint && <small id={hintId}>{hint}</small>}
      </div>
      {children !== undefined && <div className="sd-row-control">{children}</div>}
    </div>
  );
}

// A row with a switch: a native checkbox drawn as a switch, its label the
// row's label.
export function SettingsToggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
  role,
  describedBy,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  // "switch" where the checkbox was announced as one before.
  role?: "switch";
  describedBy?: string;
}) {
  const id = useId();
  return (
    <SettingsRow label={label} hint={hint} htmlFor={id} hintId={hint ? `${id}-hint` : undefined} inline>
      <input
        id={id}
        type="checkbox"
        role={role}
        className="sd-switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={[hint ? `${id}-hint` : "", describedBy ?? ""].filter(Boolean).join(" ") || undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
    </SettingsRow>
  );
}

// Free content in a group, padded like a row.
export function SettingsBlock({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`sd-block grid-cols-[minmax(0,1fr)]${className ? ` ${className}` : ""}`}>{children}</div>;
}

// The choice shown at once, before the server answered (and back to the
// stored one if it refused).
function usePending<V, R>(value: V, onPick: (value: V) => R): [V, (value: V) => void] {
  const [pending, setPending] = useState<{ value: V } | null>(null);
  const pick = (next: V) => {
    setPending({ value: next });
    Promise.resolve(onPick(next))
      .finally(() => setPending(null))
      .catch((error) => {
        throw error;
      });
  };
  return [pending ? pending.value : value, pick];
}

// A choice as cards: a radio with its title and one line of explanation.
export function ChoiceCards<V extends string, R = void>({
  name,
  label,
  value,
  options,
  onPick,
  disabled,
  compact = false,
}: {
  name: string;
  // The radio group's name; or `labelledBy`.
  label: string;
  value: V;
  options: { value: V; title: ReactNode; hint?: ReactNode; disabled?: boolean; preview?: ReactNode }[];
  onPick: (value: V) => R;
  disabled?: boolean;
  // Two columns on wide screens (short hints).
  compact?: boolean;
}) {
  const [shown, pick] = usePending(value, onPick);
  return (
    <div className={`sd-choices display-grid gap-fixed-8${compact ? " compact" : ""}`} role="radiogroup" aria-label={label} data-disabled={disabled || undefined}>
      {options.map((o) => (
        <label key={o.value} className="sd-choice relative flex flex-row items-start gap-fixed-12 m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-weight:inherit]" data-active={shown === o.value}>
          <input type="radio" name={name} value={o.value} checked={shown === o.value} disabled={disabled || o.disabled} onChange={() => pick(o.value)} />
          <span className="sd-choice-mark flex-none w-fixed-16 h-fixed-16 mt-fixed-2 [background:var(--bg)]" aria-hidden="true" />
          <span className="sd-choice-text display-grid gap-fixed-2 min-w-[0]">
            <strong>{o.title}</strong>
            {o.hint && <small>{o.hint}</small>}
          </span>
          {o.preview && (
            <span className="sd-choice-preview" aria-hidden="true">
              {o.preview}
            </span>
          )}
        </label>
      ))}
    </div>
  );
}

// A segmented choice (the settings' look, app/globals.css .segmented).
export function Segmented<V extends string, R = void>({
  name,
  label,
  value,
  options,
  onPick,
  disabled,
}: {
  name: string;
  label: string;
  value: V;
  options: { value: V; title: string }[];
  onPick: (value: V) => R;
  disabled?: boolean;
}) {
  const [shown, pick] = usePending(value, onPick);
  return (
    <span className="segmented sd-segmented max-w-full flex-wrap" role="radiogroup" aria-label={label} data-disabled={disabled || undefined}>
      {options.map((o) => (
        <label key={o.value} data-active={shown === o.value}>
          <input type="radio" name={name} value={o.value} checked={shown === o.value} disabled={disabled} onChange={() => pick(o.value)} />
          {o.title}
        </label>
      ))}
    </span>
  );
}

// A quiet note above a section's rows: why something is read-only.
export const SettingsNote = ({ children }: { children: ReactNode }) => (
  <p className="sd-note m-[0] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--hover)] text-secondary-text [font-size:var(--text-sm-plus)]" role="note">
    {children}
  </p>
);

// "Ungespeicherte Änderungen" with the buttons (children) on the right.
export function SettingsFooter({ text, children }: { text?: ReactNode; children: ReactNode }) {
  return (
    <div className="sd-footer">
      {text !== undefined && <span className="sd-footer-text mr-auto text-muted-foreground [font-size:var(--text-sm-plus)]">{text}</span>}
      {children}
    </div>
  );
}

// SettingsDialog's footer for a plain <Modal>: sticky at its foot, over the
// content while it scrolls.
export function DialogFooter({ text, children, className = "" }: { text?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`sd-dialog-footer${className ? ` ${className}` : ""}`}>
      <SettingsFooter text={text}>{children}</SettingsFooter>
    </div>
  );
}

// More on demand (calculation details, rarely used options): a quiet
// button with a caret that turns, the content below it while open.
export function SettingsDisclosure({ label, defaultOpen = false, children, className = "" }: { label: ReactNode; defaultOpen?: boolean; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={`sd-disclosure${className ? ` ${className}` : ""}`} data-open={open || undefined}>
      <button type="button" className="sd-disclosure-toggle inline-flex items-center gap-fixed-6 w-fit min-h-fixed-32 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)] -ml-fixed-8 [font-weight:500]" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <CaretRight size={12} weight="bold" aria-hidden="true" />
        {label}
      </button>
      {/* Kept in the DOM while closed: a control may name it as its
          description (aria-describedby). */}
      <div id={id} className="sd-disclosure-body min-w-[0]" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
