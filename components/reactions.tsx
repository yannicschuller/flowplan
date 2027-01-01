"use client";
// Emoji reactions under a comment (or on a block): existing reactions as
// buttons, and a small picker with frequent emojis.
import { useT } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { Smiley } from "@phosphor-icons/react";
import type { Reaction } from "@/lib/types";
import { useBackLayer } from "./use-back-layer";
import { usingKeyboard } from "./input-modality";

// Opened at the edge of a list, the emojis would be cut off.
const scrollIntoSight = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest", inline: "nearest" });

const quickReactions = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏", "🔥"];

export function Reactions({
  reactions,
  disabled,
  onToggle,
  label,
}: {
  reactions: Reaction[];
  disabled?: boolean;
  onToggle: (emoji: string, active: boolean) => void | Promise<unknown>;
  label?: string;
}) {
  const t = useT();
  return (
    <div className="reactions">
      {reactions.map((r) => (
        <button
          type="button"
          key={r.emoji}
          className="reaction-button"
          aria-pressed={r.mine}
          title={r.names.join(", ")}
          aria-label={`${r.emoji} ${r.count} ${r.count === 1 ? t("Reaktion", "reaction") : t("Reaktionen", "reactions")}`}
          disabled={disabled}
          onClick={() => void onToggle(r.emoji, !r.mine)}
        >
          {r.emoji} {r.count}
        </button>
      ))}
      <ReactionPicker reactions={reactions} disabled={disabled} onToggle={onToggle} label={label ?? t("Reaktion hinzufügen", "Add reaction")} />
    </div>
  );
}

// The smiley and its emojis; also in the tools of a chat message
// (components/chat/chat-message.tsx).
export function ReactionPicker({
  reactions,
  disabled,
  onToggle,
  label,
  title,
  className = "reaction-add",
  pickerClassName = "",
}: {
  reactions: readonly Pick<Reaction, "emoji" | "mine">[];
  disabled?: boolean;
  onToggle: (emoji: string, active: boolean) => void | Promise<unknown>;
  label: string;
  title?: string;
  className?: string;
  pickerClassName?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  // As the Disclosure in ai-ask.tsx: a pointer down anywhere else closes the
  // picker (#752).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useBackLayer(open, () => setOpen(false));
  return (
    <span
      ref={wrap}
      className={className}
      // Left by keyboard: closed as well.
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      // data-layer: inside a record's dialog, Escape closes the picker
      // first, not the dialog (components/layer-host.ts).
      data-layer={open ? "" : undefined}
      onKeyDown={(e) => {
        // Escape closes the picker and returns to the smiley, without
        // closing the comment panel or dialog around it.
        if (e.key !== "Escape" || !open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={label}
        title={title}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Smiley size={16} />
      </button>
      {open && (
        <span ref={scrollIntoSight} className={`reaction-picker ${pickerClassName}`.trim()} role="group" aria-label={t("Emoji wählen", "Choose emoji")}>
          {quickReactions.map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-label={t(`Mit ${emoji} reagieren`, `React with ${emoji}`)}
              onClick={() => {
                setOpen(false);
                // The emoji goes away with the focus on it.
                if (usingKeyboard()) button.current?.focus();
                const existing = reactions.find((r) => r.emoji === emoji);
                void onToggle(emoji, !existing?.mine);
              }}
            >
              {emoji}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
