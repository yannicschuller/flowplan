"use client";
// What a view shows until its content is there – the same everywhere:
//   <LoadState error={error} name={page.title} onRetry={load}><ListSkeleton /></LoadState>
// While it loads: its placeholder, and after eight seconds without an
// answer "Dauert länger als sonst" with "Erneut versuchen" over it. When
// loading failed: what is missing, why, and "Erneut versuchen"; back
// online it tries again by itself. A page that does not exist (any more)
// has its own state (components/page-missing.tsx).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowClockwise, CloudSlash, WarningCircle } from "@phosphor-icons/react";
import { loadFailure, SLOW_LOAD_MS } from "@/lib/load-failure";
import { useT } from "./i18n";
import { deviceOffline } from "./ui";
import { EmptyState } from "./ui-kit/panels";

type FailedProps = {
  error: unknown;
  // What could not be loaded, by its name ("Protokoll"), where it is known.
  name?: string;
  onRetry: () => void;
  size?: "sm" | "md";
  // Further ways on, beside "Erneut versuchen".
  children?: ReactNode;
};

// When the connection came back. A request that failed without a network can
// show here only after that moment – the event itself is then missed.
let backAt = 0;
// Requests that hung while the connection was gone fail only later still.
const JUST_BACK_MS = 20_000;
if (typeof window !== "undefined") window.addEventListener("online", () => (backAt = Date.now()));

// Tries again once the connection is back. `error`: what the last try said,
// so a view that keeps this message mounted is asked again as well.
export function useRetryBackOnline(onRetry: () => void, error?: unknown) {
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    const back = () => retry.current();
    window.addEventListener("online", back);
    // After a moment, so a server that still refuses is not asked in a loop.
    const since = Date.now() - backAt;
    const late = since < JUST_BACK_MS ? setTimeout(back, since < 3000 ? 500 : 4000) : undefined;
    return () => {
      window.removeEventListener("online", back);
      clearTimeout(late);
    };
  }, [error]);
}

export function LoadFailed({ error, name, onRetry, size, children }: FailedProps) {
  const t = useT();
  const { offline, headline, advice, again } = loadFailure(error, deviceOffline(), t);
  useRetryBackOnline(onRetry, error);
  return (
    <EmptyState
      className="load-failed"
      role="alert"
      size={size}
      icon={offline ? <CloudSlash /> : <WarningCircle />}
      title={name || headline}
      text={
        <>
          {name && headline} {advice}
        </>
      }
      action={
        (again || children) && (
          <>
            {again && (
              <button type="button" className="button primary" onClick={onRetry}>
                <ArrowClockwise size={16} aria-hidden /> {t("Erneut versuchen", "Try again")}
              </button>
            )}
            {children}
          </>
        )
      }
    />
  );
}

// Over a placeholder; takes no room, so nothing moves when it appears.
export function SlowLoad({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (slow) return;
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, [slow]);
  return (
    <div className="load-slow" role="status">
      {slow && (
        <div className="load-slow-card">
          <span>{t("Dauert länger als sonst.", "Taking longer than usual.")}</span>
          <button
            type="button"
            className="button compact"
            onClick={() => {
              setSlow(false);
              onRetry();
            }}
          >
            {t("Erneut versuchen", "Try again")}
          </button>
        </div>
      )}
    </div>
  );
}

// `error`: null while it loads.
export function LoadState({ children, ...failed }: FailedProps & { children: ReactNode }) {
  if (failed.error !== null) return <LoadFailed {...failed} />;
  return (
    <>
      <SlowLoad onRetry={failed.onRetry} />
      {children}
    </>
  );
}

// A search that failed (#735): a server error, an expired session or no
// connection – not the same as "nothing found", and it can be tried again.
export function SearchFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  const offline = deviceOffline();
  useRetryBackOnline(onRetry);
  return (
    <div className="search-failed" role="alert">
      <WarningCircle size={18} aria-hidden="true" />
      <p>
        {offline
          ? t("Die Suche hat nicht geklappt – du bist offline.", "Search failed – you're offline.")
          : t("Die Suche hat nicht geklappt.", "Search failed.")}
      </p>
      <button type="button" className="button" onClick={onRetry}>
        <ArrowClockwise size={14} aria-hidden="true" /> {t("Erneut versuchen", "Try again")}
      </button>
    </div>
  );
}
