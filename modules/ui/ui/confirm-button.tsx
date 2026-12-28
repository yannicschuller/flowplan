"use client";
// Buttons that confirm their click (#1844): once the work succeeded, a green
// area runs through the button from the left, its icon becomes a drawn check
// mark and its label the finished action ("Kopiert", "Gesendet") for two
// seconds. The width stays the same the whole time: the label holds the
// place of both texts. When the work failed there is no check mark, and the
// error is said where it always was. Styles in app/confirm-button.css.
//
//   <ConfirmButton className="button" icon={<PaperPlaneTilt />} done={t("Gesendet", "Sent")} onClick={async () => { … return true; }}>
//   <CopyButton className="button" value={token} />
//   const save = useConfirm();   // a form's own submit button
//   <form onSubmit={() => void save.run(async () => …)}> <ConfirmButton type="submit" state={save.state} …>
//
// Not for menu entries, buttons that close their dialog, and switches.
import { useEffectEvent, useRef, useState } from "react";
import type { ButtonHTMLAttributes, MouseEvent, ReactElement } from "react";
import { CircleNotch, Copy } from "@phosphor-icons/react";
import { createConfirmation, type ConfirmState } from "@/modules/ui/confirmation";
import { announce } from "@/modules/ui/announce";
import { copyRefusedText, copyToClipboard } from "./clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "./effects";
import { showToast } from "./toast";

export type { ConfirmState };

export function useConfirm() {
  const [state, setState] = useState<ConfirmState>("idle");
  const [confirmation] = useState(() => createConfirmation(setState));
  useSubscription(() => {
    confirmation.mount();
    return () => confirmation.unmount();
  }, [confirmation]);
  return { state, run: confirmation.run };
}

function CheckMark({ size }: { size: number | string }) {
  return (
    <svg className="confirm-check" width={size} height={size} viewBox="0 0 17 17" aria-hidden="true">
      <path d="M3 9l4 4 7.5-8" pathLength={1} />
    </svg>
  );
}

type Click = MouseEvent<HTMLButtonElement>;
type Shown = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children"> & {
  icon?: ReactElement<{ size?: number | string }>;
  // What the finished action is called ("Kopiert").
  done: string;
  // An icon button: its name and tooltip, instead of children.
  label?: string;
  // Plain text: the finished label keeps its width with it.
  children?: string;
};
export type ConfirmButtonProps = Shown &
  // The button runs the work itself, and `true` says that it worked – or it
  // shows the state of work that runs elsewhere (useConfirm, a form).
  ({ state?: undefined; onClick: (e: Click) => boolean | Promise<boolean> } | { state: ConfirmState; onClick?: (e: Click) => void });

export function ConfirmButton({ state: given, onClick, icon, done, label, children, className, title, type = "button", ...rest }: ConfirmButtonProps) {
  const own = useConfirm();
  const state = given ?? own.state;
  const ref = useRef<HTMLButtonElement>(null);
  const isDone = state === "done";
  // Said once per confirmation.
  const say = useEffectEvent((button: HTMLButtonElement | null) => announce(done, button));
  useLayoutSync(() => {
    if (isDone) say(ref.current);
  }, [isDone]);
  const iconOnly = children === undefined;
  const size = icon?.props.size ?? "1em";
  const check = <CheckMark size={size} />;
  const spinner = <CircleNotch size={size} className="spin" aria-hidden />;
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={["confirm-button", iconOnly && "confirm-icon-only", !icon && "confirm-plain", className].filter(Boolean).join(" ")}
      data-confirm={state}
      aria-busy={state === "busy" || undefined}
      aria-label={rest["aria-label"] ?? label}
      title={isDone && (title || label) ? done : (title ?? label)}
      onClick={async (e) => {
        if (given !== undefined) onClick?.(e);
        else await own.run(() => onClick?.(e));
      }}
    >
      {icon && (isDone ? check : state === "busy" ? spinner : icon)}
      {!iconOnly && (
        // The other text keeps its place (generated content, so it is never
        // read or found as text).
        <span className="confirm-label" data-other={isDone ? children : done}>
          {!icon && state === "busy" && spinner}
          <span className="confirm-text">
            {!icon && isDone && check}
            {isDone ? done : children}
          </span>
        </span>
      )}
    </button>
  );
}

// Selects the copied text on the page to copy it by hand: the field or code
// next to the button that shows it.
function selectShown(button: HTMLElement, text: string) {
  let around: HTMLElement | null = button.parentElement;
  for (let i = 0; around && i < 4; i++, around = around.parentElement) {
    for (const field of around.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"))
      if (field.value === text) {
        field.focus();
        field.select();
        return true;
      }
    for (const shown of around.querySelectorAll("code, pre, output"))
      if (shown.textContent === text) {
        document.getSelection()?.selectAllChildren(shown);
        return true;
      }
  }
  return false;
}

export type CopyButtonProps = Omit<Shown, "done" | "value"> & {
  // The text, or what makes it; null when that failed and was already said.
  value: string | (() => string | null | Promise<string | null>);
  done?: string;
  // Where to say that the browser refused; an error toast without it.
  onRefused?: (message: string) => void;
};
export function CopyButton({ value, done, onRefused, icon = <Copy />, label, children, ...rest }: CopyButtonProps) {
  const t = useT();
  return (
    <ConfirmButton
      {...rest}
      icon={icon}
      label={label}
      done={done ?? t("Kopiert", "Copied")}
      onClick={async (e) => {
        const button = e.currentTarget;
        const text = value instanceof Function ? await value() : value;
        if (text === null) return false;
        if (await copyToClipboard(text)) return true;
        const message = selectShown(button, text)
          ? copyRefusedText(t)
          : t("Kopieren ging nicht. Bitte erlaube den Zugriff auf die Zwischenablage.", "Copying did not work. Please allow access to the clipboard.");
        if (onRefused) onRefused(message);
        else showToast({ text: message, tone: "error" });
        return false;
      }}
    >
      {children ?? (label === undefined ? t("Kopieren", "Copy") : undefined)}
    </ConfirmButton>
  );
}
