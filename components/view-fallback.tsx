"use client";
// Parts of the app load on demand (next/dynamic): the editor, database
// views, dashboards, whiteboards, notebooks … Without a connection one that
// is not in the offline copy cannot load (#47). Instead of taking the whole
// interface down, the part shows a message with "Try again", and tries
// again by itself once the connection is back.
import { createElement, useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { catchError, type ErrorInfo } from "next/error";
import { CloudSlash, WarningCircle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { CHECK_EVENT, STALE_CHUNK_EVENT } from "@/lib/stale-copy";
import { ViewerFrame } from "./viewer-state";

const online = () => typeof navigator === "undefined" || navigator.onLine !== false;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The message in place of a part that could not load (or crashed).
export function ViewUnavailable({ onRetry, busy = false }: { onRetry: () => void; busy?: boolean }) {
  const t = useT();
  const [offline, setOffline] = useState(!online());
  useEffect(() => {
    const update = () => setOffline(!online());
    // Back online: try again without a tap.
    const back = () => {
      update();
      onRetry();
    };
    window.addEventListener("online", back);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", back);
      window.removeEventListener("offline", update);
    };
  }, [onRetry]);
  return (
    <div className="empty-state small view-unavailable" role="alert" data-offline={offline || undefined}>
      {offline ? <CloudSlash size={28} aria-hidden /> : <WarningCircle size={28} aria-hidden />}
      <p>
        {offline
          ? t("Nicht offline verfügbar – versuche es wieder, wenn du online bist.", "Not available offline – try again when you're online.")
          : t("Dieser Teil der App konnte nicht geladen werden.", "This part of the app could not be loaded.")}
      </p>
      <button type="button" className="button" disabled={busy} onClick={onRetry}>
        {t("Erneut versuchen", "Try again")}
      </button>
    </div>
  );
}

function OnlineAgain({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    window.addEventListener("online", onRetry);
    return () => window.removeEventListener("online", onRetry);
  }, [onRetry]);
  return null;
}

// Retry wrapper for dynamic imports:
//   dynamic(() => loadView(() => import("./editor")), { ssr: false })
// A failed import is tried once more (a short hiccup); if it still fails,
// the part resolves to a stand-in that shows ViewUnavailable and loads the
// real component on "Try again" or when the connection is back. The loader
// itself never rejects: React.lazy keeps a rejected import for good, so a
// rejection could not be retried without reloading the page.
// { viewer: true } for the file viewers (#725), which the root layout
// mounts after the page (below the fold of the app's shell): the card
// stands in the viewer's frame over the page, with the file's name and a
// close button (the viewer's own `title` and `onClose` props).
// { quiet: true } for an extra within a view (a record's room): nothing
// stands in its place until the connection is back.
// Every part loaded on demand goes through it (tests/lazy-parts.test.ts): one
// that does not takes the whole screen it stands in down with it, and not
// even "Try again" there brings it back.
type ViewOptions = { viewer?: boolean; quiet?: boolean };
export function loadView<M extends { default: ComponentType<never> }>(load: () => Promise<M>, options?: ViewOptions): Promise<M>;
export function loadView<C extends ComponentType<never>>(load: () => Promise<C>, options?: ViewOptions): Promise<{ default: C }>;
export function loadView<C extends ComponentType<never>>(load: () => Promise<{ default: C } | C>, options: ViewOptions = {}): Promise<{ default: C }> {
  const part = async () => {
    const mod = await load();
    return "default" in mod ? { default: mod.default as C } : { default: mod as C };
  };
  return part().catch(async () => {
    const failedOffline = !online();
    if (online()) {
      await wait(500);
      try {
        return await part();
      } catch {
        // Online and still missing: perhaps the page is of an older build
        // than the server's – the page's check (lib/stale-copy.ts) loads
        // the live one then.
        window.dispatchEvent(new Event(STALE_CHUNK_EVENT));
      }
    }
    type Props = C extends ComponentType<infer P> ? P : never;
    let loaded: ComponentType<Props> | null = null;
    let pending: Promise<void> | null = null;
    // Files that were still failing when the connection came back take an
    // attempt with them: online, it tries a few more times by itself.
    const persistent = async () => {
      for (let attempt = 1; ; attempt++)
        try {
          return await part();
        } catch (error) {
          if (attempt === 4 || !online()) throw error;
          await wait(attempt * 700);
        }
    };
    const again = () =>
      (pending ??= persistent()
        .then((mod) => {
          loaded = mod.default as unknown as ComponentType<Props>;
        })
        .finally(() => {
          pending = null;
        }));
    function Unavailable(props: Props) {
      const [, setVersion] = useState(0);
      const [busy, setBusy] = useState(false);
      const retry = useCallback(() => {
        setBusy(true);
        again()
          .catch(() => {})
          .finally(() => {
            setBusy(false);
            setVersion((v) => v + 1);
          });
      }, []);
      // The connection came back before this showed: its event is missed.
      useEffect(() => {
        if (failedOffline && !loaded && online()) retry();
      }, [retry]);
      if (loaded) return createElement(loaded as ComponentType<object>, props as object);
      const card = <ViewUnavailable onRetry={retry} busy={busy} />;
      if (options.quiet) return <OnlineAgain onRetry={retry} />;
      if (!options.viewer) return card;
      const { title, onClose } = props as { title?: string; onClose?: () => void };
      return (
        <ViewerFrame title={title} onClose={onClose}>
          {card}
        </ViewerFrame>
      );
    }
    return { default: Unavailable as unknown as C };
  });
}

// Error boundary around a part of the app (catchError, next/error): an
// error while it renders shows ViewUnavailable instead of an empty screen.
// "Try again" renders the part anew (reset: nothing to fetch from the
// server, which may be out of reach).
function Fallback(_props: object, { error, reset }: ErrorInfo) {
  useEffect(() => {
    console.error(error);
    // A part of an older build than the server's may fail on newer data
    // (#182): the page's check (lib/stale-copy.ts) loads the live one then.
    window.dispatchEvent(new Event(CHECK_EVENT));
  }, [error]);
  return <ViewUnavailable onRetry={reset} />;
}
const Boundary = catchError(Fallback) as ComponentType<{ children?: ReactNode }>;
export function ViewBoundary({ children }: { children: ReactNode }) {
  return <Boundary>{children}</Boundary>;
}
