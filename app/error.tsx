"use client";
// The last resort inside the root layout: an error no part of the app
// caught (modules/ui/ui/view-fallback.tsx) shows this instead of an empty
// page (#47). Without a connection "Try again" only renders anew – there
// is no server to ask; online it fetches the page again as well.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useState } from "react";
import { CloudSlash, WarningCircle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { CHECK_EVENT, STALE_CHUNK_EVENT } from "@/modules/platform/stale-copy";
import { forgetTabLayouts } from "@/modules/shared/tab-store";

export default function AppError({ error, retry, reset }: { error: unknown; retry: () => void; reset: () => void }) {
  const t = useT();
  const [offline, setOffline] = useState(false);
  useLayoutSync(() => {
    console.error(error);
    // A script of the page that is gone from the server: the page may be of
    // an older build (modules/platform/stale-copy.ts loads the live one then, #61). Any
    // other error may come from an older build as well (#182): the page asks
    // the server and loads the live one once when it runs a newer build.
    const chunk = error instanceof Object && "name" in error && error.name === "ChunkLoadError";
    window.dispatchEvent(new Event(chunk ? STALE_CHUNK_EVENT : CHECK_EVENT));
  }, [error]);
  useSubscription(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    const back = () => {
      update();
      retry();
    };
    window.addEventListener("online", back);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", back);
      window.removeEventListener("offline", update);
    };
  }, [retry]);
  return (
    <main className="empty-state text-center items-center app-error" role="alert">
      {offline ? <CloudSlash size={32} aria-hidden /> : <WarningCircle size={32} aria-hidden />}
      <h3>
        {offline
          ? t("Nicht offline verfügbar – versuche es wieder, wenn du online bist.", "Not available offline – try again when you're online.")
          : t("Etwas ist schiefgelaufen.", "Something went wrong.")}
      </h3>
      <div className="app-error-actions flex flex-wrap justify-center gap-fixed-8">
        <button type="button" className="button primary" onClick={() => (navigator.onLine ? retry() : reset())}>
          {t("Erneut versuchen", "Try again")}
        </button>
        {/* The way out when the same place fails again (#950): the start page,
            without the kept tabs that would reopen it. */}
        <button
          type="button"
          className="button"
          onClick={() => {
            forgetTabLayouts();
            location.hash = "home";
            location.reload();
          }}
        >
          {t("Zur Startseite", "Go to the start page")}
        </button>
      </div>
    </main>
  );
}
