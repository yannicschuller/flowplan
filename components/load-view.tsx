"use client";
// Parts of the app load on demand (next/dynamic): the editor, database
// views, dashboards, whiteboards, notebooks … Without a connection one that
// is not in the offline copy cannot load (#47). Instead of taking the whole
// interface down, the part shows a message with "Try again", and tries
// again by itself once the connection is back. Apart from view-fallback.tsx,
// whose error boundary only Next can load: tests and scripts draw parts
// that load others.
import { createElement, useCallback, useEffect, useState, type ComponentType } from "react";
import { CloudSlash, WarningCircle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { beginWork } from "@/lib/pending-work";
import { STALE_CHUNK_EVENT } from "@/lib/stale-copy";
import { wholeCatalog } from "@/lib/i18n-whole";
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
// { withPage: true } for a part drawn on the server with a public page: its
// texts came with the page (scripts/i18n.mjs DRAWN_WITH_PAGE). Every other
// part waits for the whole catalogue there (lib/i18n-whole.ts).
// Until it is there the line at the top edge shows when a press asked for it
// and no placeholder stands in its place (lib/pending-work.ts); never for a
// quiet one, nor for a viewer, whose frame has its own spinner.
// What it resolves to says so as well (`standIn`), for a part whose place is
// taken by something else until it is there (components/related-record.tsx).
// Every part loaded on demand goes through it (tests/lazy-parts.test.ts): one
// that does not takes the whole screen it stands in down with it, and not
// even "Try again" there brings it back.
type ViewOptions = { viewer?: boolean; quiet?: boolean; withPage?: boolean };
export function loadView<M extends { default: ComponentType<never> }>(load: () => Promise<M>, options?: ViewOptions): Promise<M & { standIn?: true }>;
export function loadView<C extends ComponentType<never>>(load: () => Promise<C>, options?: ViewOptions): Promise<{ default: C; standIn?: true }>;
export function loadView<C extends ComponentType<never>>(load: () => Promise<{ default: C } | C>, options: ViewOptions = {}): Promise<{ default: C; standIn?: true }> {
  const part = async () => {
    const [mod] = await Promise.all([load(), options.withPage ? undefined : wholeCatalog()]);
    return "default" in mod ? { default: mod.default as C } : { default: mod as C };
  };
  const done = options.quiet || options.viewer ? () => {} : beginWork();
  const loading = part().catch(async () => {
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
    return { default: Unavailable as unknown as C, standIn: true as const };
  });
  return loading.finally(done);
}
