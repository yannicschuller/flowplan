"use client";
// Parts of the lock screens of a journal with a PIN
// (modules/journal/ui/journal-parts.tsx) and of protected pages
// (modules/page-locks/ui/protected-lock.tsx): the icon on top and the PIN field.
//
// The PIN of a journal's lock screen: one
// real input, drawn as a row of boxes like a phone's lock screen. Screen
// readers meet a single PIN field with one label; the boxes beside it are
// only the picture. Typing, pasting the whole PIN and Backspace work as in
// any input; once the PIN's length is reached it is sent (`onComplete`).
// A wrong PIN shakes the boxes (`shake` counts up, reduced motion: none).
import { useEffect, useRef, useState } from "react";
import { LockKey } from "@phosphor-icons/react";
import { PageIcon } from "@/modules/ui/ui/ui";

// The page's own emoji or library icon with a small lock on it, else a
// large lock. (An uploaded image stays out: its file is locked too.)
export function LockScreenIcon({ icon }: { icon?: string }) {
  const own = !!icon && !/^\/api\//.test(icon) && (icon.startsWith("icon:") || /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}/u.test(icon));
  return (
    <div className={`lock-screen-icon${own ? " own" : ""}`} aria-hidden="true">
      {own ? (
        <>
          <PageIcon name={icon} size={36} />
          <span className="lock-screen-badge">
            <LockKey size={14} weight="fill" />
          </span>
        </>
      ) : (
        <LockKey size={32} weight="duotone" />
      )}
    </div>
  );
}

export const PIN_MAX = 8;
// PINs have six to eight digits (modules/journal/journal-extras.ts pinSchema); older
// ones may be shorter. Without the length: six boxes, one more as the
// sixth and seventh are typed.
export const pinBoxes = (length: number | null | undefined, typed: number) =>
  length ? length : Math.min(PIN_MAX, Math.max(6, typed + (typed >= 6 ? 1 : 0)));

export function PinField({
  value,
  onChange,
  onComplete,
  length,
  label,
  busy = false,
  shake = 0,
  describedBy,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  // Called with the whole PIN once `length` digits (or the maximum) are in.
  onComplete: (pin: string) => void;
  length?: number | null;
  label: string;
  busy?: boolean;
  shake?: number;
  describedBy?: string;
  autoFocus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [shaking, setShaking] = useState(false);
  const full = length || PIN_MAX;
  const boxes = pinBoxes(length, value.length);
  // A wrong PIN: shake, and the field is ready for the next try.
  useEffect(() => {
    if (!shake) return;
    setShaking(true);
    input.current?.focus();
    const timer = window.setTimeout(() => setShaking(false), 450);
    return () => window.clearTimeout(timer);
  }, [shake]);
  // The caret stays after the last digit: Backspace takes that one.
  const toEnd = () => {
    const el = input.current;
    if (el && el.selectionStart !== el.value.length) el.setSelectionRange(el.value.length, el.value.length);
  };
  return (
    <div className={`pin-field${shaking ? " shaking" : ""}${focused ? " focused" : ""}`}>
      <input
        ref={input}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-label={label}
        aria-describedby={describedBy}
        maxLength={PIN_MAX}
        readOnly={busy}
        value={value}
        onFocus={() => {
          setFocused(true);
          toEnd();
        }}
        onBlur={() => setFocused(false)}
        onClick={toEnd}
        onSelect={toEnd}
        onChange={(e) => {
          const pin = e.target.value.replace(/\D/g, "").slice(0, full);
          onChange(pin);
          if (pin.length === full && !busy) onComplete(pin);
        }}
      />
      <div className="pin-boxes" aria-hidden="true">
        {Array.from({ length: boxes }, (_, i) => (
          <span key={i} className={`pin-box${i < value.length ? " filled" : ""}${focused && i === Math.min(value.length, boxes - 1) ? " current" : ""}`} />
        ))}
      </div>
    </div>
  );
}
