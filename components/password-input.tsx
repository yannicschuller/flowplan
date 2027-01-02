"use client";
// A password field with an eye button that shows or hides what was typed
// (#372). It takes the props of an <input> except `type`; a control-size
// class (components/settings-ui.tsx CONTROL) sizes the whole field, the
// eye included. The button comes right after the field in the tab order and
// says what it does and whether the text shows (aria-pressed).
import { useId, useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Eye, EyeSlash } from "@phosphor-icons/react";
import { useT } from "./i18n";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { ref?: Ref<HTMLInputElement> };

export function PasswordInput({ className = "", ref, ...props }: Props) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const classes = className.split(/\s+/).filter(Boolean);
  const size = classes.filter((c) => c.startsWith("control-"));
  const own = classes.filter((c) => !c.startsWith("control-"));
  return (
    <span className={["password-field", ...size].join(" ")}>
      <input {...props} ref={ref} className={own.join(" ") || undefined} type={shown ? "text" : "password"} />
      <button
        type="button"
        className="password-toggle"
        aria-label={shown ? t("Zeichen verbergen", "Hide characters") : t("Zeichen anzeigen", "Show characters")}
        aria-pressed={shown}
        title={shown ? t("Zeichen verbergen", "Hide characters") : t("Zeichen anzeigen", "Show characters")}
        // Keeps the caret in the field on a mouse click.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((s) => !s)}
      >
        {shown ? <EyeSlash size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </span>
  );
}

// The field with its label and a hint. The label stands beside the field, not
// around it: around it the eye's name and the hint would be part of the
// field's name ("Passwort Zeichen anzeigen Mindestens 10 Zeichen.").
export function PasswordField({ label, hint, groupClass = "", ...props }: Props & { label: ReactNode; hint?: ReactNode; groupClass?: string }) {
  const id = useId();
  return (
    <div className={`field-group password-group${groupClass ? ` ${groupClass}` : ""}`}>
      <label htmlFor={id}>{label}</label>
      <PasswordInput {...props} id={id} aria-describedby={[props["aria-describedby"], hint && `${id}-hint`].filter(Boolean).join(" ") || undefined} />
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}
