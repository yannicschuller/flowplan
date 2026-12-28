"use client";
// Parts of the app load on demand (lazyView): the editor, database
// views, dashboards, whiteboards, notebooks … Without a connection one that
// is not in the offline copy cannot load (#47). Instead of taking the whole
// interface down, the part shows a message with "Try again", and tries
// again by itself once the connection is back.
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { createElement, useState, type ComponentType, type ReactNode, Component } from "react";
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
  const update = () => setOffline(!online());
  // Back online: try again without a tap.
  useWindowListener("online", () => {
    update();
    onRetry();
  });
  useWindowListener("offline", update);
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

// Quiet: tries again once the connection is back.
function OnlineAgain({ onRetry }: { onRetry: () => void }) {
  useWindowListener("online", onRetry);
  return null;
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
// { quiet: true } for an extra within a view (a record's room): nothing
// stands in its place until the connection is back.
export function loadView<M extends { default: ComponentType<never> }>(
  load: () => Promise<M>,
  options?: { viewer?: boolean; quiet?: boolean },
): Promise<{ default: ComponentType<M["default"] extends ComponentType<infer Props> ? Props & object : never> }>;
export function loadView<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  options: { viewer?: boolean; quiet?: boolean } = {},
): Promise<{ default: ComponentType<Props> }> {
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
    let loaded: ComponentType<Props> | null = null;
    let pending: Promise<void> | null = null;
    // Files that were still failing when the connection came back take an
    // attempt with them: online, it tries a few more times by itself.
    const persistent = async () => {
      for (let attempt = 1; ; attempt++)
        try {
          return await load();
        } catch (error) {
          if (attempt === 4 || !online()) throw error;
          await wait(attempt * 700);
        }
    };
    const again = () =>
      (pending ??= persistent()
        .then((mod) => {
          loaded = mod.default;
        })
        .finally(() => {
          pending = null;
        }));
    function Unavailable(props: Props) {
      const [, setVersion] = useState(0);
      const [busy, setBusy] = useState(false);
      const retry = () => {
        setBusy(true);
        const finish = () => {
          setBusy(false);
          setVersion((v) => v + 1);
        };
        // A reconnect may arrive while the offline request is still settling.
        // If that request fails, give the restored connection its own attempt.
        const attempt = pending && online() ? pending.catch(again) : again();
        attempt.then(finish, finish);
      };
      if (loaded) return createElement(loaded, props);
      if (options.quiet) return <OnlineAgain onRetry={retry} />;
      const card = <ViewUnavailable onRetry={retry} busy={busy} />;
      if (!options.viewer) return card;
      const { title, onClose }: Props & { title?: string; onClose?: () => void } = props;
      return (
        <ViewerFrame title={title} onClose={onClose}>
          {card}
        </ViewerFrame>
      );
    }
    return { default: Unavailable };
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
