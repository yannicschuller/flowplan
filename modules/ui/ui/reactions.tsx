"use client";
// Emoji reactions under a comment (or on a block): existing reactions as
// buttons, and a small picker with frequent emojis.
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { useRef, useState } from "react";
import { Smiley } from "@phosphor-icons/react";
import type { Reaction } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";

export const quickReactions = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏", "🔥"];

export function Reactions({
  reactions,
  disabled,
  onToggle,
  label,
  chips = true,
  add = true,
}: {
  reactions: Reaction[];
  disabled?: boolean;
  // Where the chips and the "add" button stand apart (the comment hub's
  // hover tools hold "add"): either can be left out.
  chips?: boolean;
  add?: boolean;
  onToggle: (emoji: string, active: boolean) => void | Promise<CommandAnswer>;
  label?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  // As the Disclosure in ai-ask.tsx: a pointer down anywhere else closes the
  // picker (#752).
  useSubscription(() => {
    if (!open) return () => {};
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(nodeOf(e.target))) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div className="reactions">
      {chips && reactions.map((r) => (
        <button
          type="button"
          key={r.emoji}
          className="reaction-button"
          aria-pressed={r.mine}
          title={r.names.join(", ")}
          aria-label={`${r.emoji} ${r.count} ${r.count === 1 ? t("Reaktion", "reaction") : t("Reaktionen", "reactions")}`}
          disabled={disabled}
          onClick={async () => { await onToggle(r.emoji, !r.mine); }}
        >
          {r.emoji} {r.count}
        </button>
      ))}
      {add && <span
        ref={wrap}
        className="reaction-add relative inline-flex"
        // data-layer: inside a record's dialog, Escape closes the picker
        // first, not the dialog (modules/ui/ui/layer-host.ts).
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
          aria-label={label ?? t("Reaktion hinzufügen", "Add reaction")}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          <Smiley size={16} />
        </button>
        {open && (
          <span className="reaction-picker flex gap-fixed-2 p-fixed-4 [background:var(--bg)] shadow-raised origin-[bottom_left]" role="group" aria-label={t("Emoji wählen", "Choose emoji")}>
            {quickReactions.map((emoji) => (
              <button
                type="button"
                key={emoji}
                aria-label={t(`Mit ${emoji} reagieren`, `React with ${emoji}`)}
                onClick={async () => {
                  setOpen(false);
                  const existing = reactions.find((r) => r.emoji === emoji);
                  await onToggle(emoji, !existing?.mine);
                }}
              >
                {emoji}
              </button>
            ))}
          </span>
        )}
      </span>}
    </div>
  );
}
