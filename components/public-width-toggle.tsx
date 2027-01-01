"use client";
// Normal or full width for readers of published and shared pages (#2084,
// lib/public-width.ts), beside the light/dark button. Without space for the
// full width to change anything (phones, narrow windows) the button is not
// shown (app/globals.css); the page looks the same in both there.
import { useLayoutEffect, useState } from "react";
import { ArrowsInLineHorizontal, ArrowsOutLineHorizontal } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { PUBLIC_WIDE_CLASS, keptWidth, publicWidthKey, publicWidthOf } from "@/lib/public-width";

const show = (wide: boolean) => document.querySelector("main.public-page")?.classList.toggle(PUBLIC_WIDE_CLASS, wide);

export function PublicWidthToggle({ id, own }: { id: string; own: boolean }) {
  const t = useT();
  // The owner's width until hydrated: the server does not know the choice.
  const [wide, setWide] = useState(own);
  useLayoutEffect(() => {
    const read = () => {
      let kept = null;
      try {
        kept = publicWidthOf(localStorage.getItem(publicWidthKey(id)));
      } catch {}
      const next = kept ? kept === "wide" : own;
      setWide(next);
      // Already so from the script in the page, unless React built it anew.
      show(next);
    };
    read();
    // Chosen in another tab.
    const storage = (e: StorageEvent) => {
      if (e.key === publicWidthKey(id) || e.key === null) read();
    };
    window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, [id, own]);
  const label = wide ? t("Normale Breite", "Normal width") : t("Volle Breite", "Full width");
  const Icon = wide ? ArrowsInLineHorizontal : ArrowsOutLineHorizontal;
  return (
    <button
      type="button"
      className="icon-button public-width-toggle"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = !wide;
        setWide(next);
        show(next);
        try {
          const kept = keptWidth(next, own);
          if (kept) localStorage.setItem(publicWidthKey(id), kept);
          else localStorage.removeItem(publicWidthKey(id));
        } catch {}
      }}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
