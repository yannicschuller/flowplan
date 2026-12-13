"use client";
// The scroll position of a published database view (#393): kept in
// sessionStorage (this tab only, no cookie) when a record is opened from
// it, then restored only on return via the back link.
// Clear stale positions before writes. Blocked storage leaves native links usable.
import { useSubscription } from "@/modules/ui/ui/effects";
import { RETURN_KEY } from "@/modules/publishing/public-nav";

// Containers of a view that scroll sideways (wide tables, boards, timelines).
const SIDEWAYS = ".data-table-scroll, .board, .public-timeline, .public-calendar";

type Saved = { y: number; x: number[] };

function rememberPosition(key: string, value: string) {
  try {
    sessionStorage.removeItem(key);
    sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function restoreScroll(storageKey: string) {
  try {
    if (sessionStorage.getItem(RETURN_KEY) === storageKey) {
      sessionStorage.removeItem(RETURN_KEY);
      const raw = sessionStorage.getItem(storageKey);
      sessionStorage.removeItem(storageKey);
      const saved: Saved | null = JSON.parse(raw || "null");
      if (saved) {
        document.querySelectorAll<HTMLElement>(SIDEWAYS).forEach((el, i) => {
          if (saved.x[i]) el.scrollLeft = saved.x[i];
        });
        window.scrollTo(0, saved.y);
      }
    }
  } catch {
    window.scrollTo(0, 0);
  }
}

export function PublicViewMemory({ storageKey }: { storageKey: string }) {
  useSubscription(() => {
    restoreScroll(storageKey);
    const remember = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (!link || !/[?&]row=/.test(link.getAttribute("href") || "")) return;
      const x = [...document.querySelectorAll<HTMLElement>(SIDEWAYS)].map((el) => Math.round(el.scrollLeft));
      if (!rememberPosition(storageKey, JSON.stringify({ y: Math.round(window.scrollY), x } satisfies Saved)))
        document.removeEventListener("click", remember, true);
    };
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, [storageKey]);
  return null;
}

// "← Back to <view>": a plain link (works without JavaScript); a click marks
// the view so it restores its scroll position.
export function PublicBackLink({ href, storageKey, children }: { href: string; storageKey: string; children: React.ReactNode }) {
  return (
    <a
      className="public-back"
      href={href}
      onClick={() => rememberPosition(RETURN_KEY, storageKey)}
    >
      {children}
    </a>
  );
}
