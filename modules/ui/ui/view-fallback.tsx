"use client";
// Parts of the app load on demand (lazyView): the editor, database
// views, dashboards, whiteboards, notebooks … Without a connection one that
// is not in the offline copy cannot load (#47). Instead of taking the whole
// interface down, the part shows a message with "Try again", and tries
// again by itself once the connection is back.
import { createElement, useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Component } from "react";
import { CloudSlash, WarningCircle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { CHECK_EVENT, STALE_CHUNK_EVENT } from "@/modules/platform/stale-copy";
import { ViewerFrame } from "@/modules/ui/ui/viewer-state";
import "@/modules/ui/ui/view-fallback.css";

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
    <div className="empty-state text-center items-center small view-unavailable" role="alert" data-offline={offline || undefined}>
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

// Retry wrapper for dynamic imports:
//   dynamic(() => loadView(() => import("@/modules/screens/ui/editor")), { ssr: false })
// A failed import is tried once more (a short hiccup); if it still fails,
// the part resolves to a stand-in that shows ViewUnavailable and loads the
// real component on "Try again" or when the connection is back. The loader
// itself never rejects: React.lazy keeps a rejected import for good, so a
// rejection could not be retried without reloading the page.
// { viewer: true } for the file viewers (#725), which the root layout
// mounts after the page (below the fold of the app's shell): the card
// stands in the viewer's frame over the page, with the file's name and a
// close button (the viewer's own `title` and `onClose` props).
export function loadView<M extends { default: ComponentType<never> }>(load: () => Promise<M>, options: { viewer?: boolean } = {}): Promise<M> {
  return load().catch(async () => {
    if (online()) {
      await wait(500);
      try {
        return await load();
      } catch {
        // Online and still missing: perhaps the page is of an older build
        // than the server's – the page's check (modules/platform/stale-copy.ts) loads
        // the live one then.
        window.dispatchEvent(new Event(STALE_CHUNK_EVENT));
      }
    }
    type Props = M["default"] extends ComponentType<infer P> ? P : never;
    let loaded: ComponentType<Props> | null = null;
    let pending: Promise<void> | null = null;
    const again = () =>
      (pending ??= load()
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
        // A reconnect may arrive while the offline request is still settling.
        // If that request fails, give the restored connection its own attempt.
        const attempt = pending && online() ? pending.catch(again) : again();
        attempt
          .catch(() => {})
          .finally(() => {
            setBusy(false);
            setVersion((v) => v + 1);
          });
      }, []);
      if (loaded) return createElement(loaded as ComponentType<object>, props as object);
      const card = <ViewUnavailable onRetry={retry} busy={busy} />;
      if (!options.viewer) return card;
      const { title, onClose } = props as { title?: string; onClose?: () => void };
      return (
        <ViewerFrame title={title} onClose={onClose}>
          {card}
        </ViewerFrame>
      );
    }
    return { default: Unavailable } as unknown as M;
  });
}

export class ViewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error(error);
    window.dispatchEvent(new Event(CHECK_EVENT));
  }
  render() {
    return this.state.failed ? <ViewUnavailable onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
