"use client";
// "In der App öffnen" (#972, modules/mobile/open-in-app.ts): above the workspace in a
// browser, where the person uses the iPhone/Android app or the desktop app,
// a quiet banner offers to open this page there; "Immer in der App öffnen"
// makes the next page loads go there on their own, after a short notice
// that "Im Browser bleiben" stops. The link is the apps' own
// flowplan://open?url=…, set from script (window.location) – no inline
// script, no cookie; what is remembered stays in this browser.
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { AppWindow, X } from "@phosphor-icons/react";
import { currentOS } from "@/modules/shared/device-os";
import { flowplanAppHost } from "@/modules/ui/native-app";
import {
  appKindFor,
  nextPref,
  OPEN_IN_APP_KEY,
  OPEN_IN_APP_TAB_KEY,
  openInAppLink,
  openInAppOffer,
  parsePref,
  REDIRECT_DELAY_MS,
  type AppKind,
  type AppUsage,
  type OpenInAppPref,
} from "@/modules/mobile/open-in-app";
import { useT } from "@/modules/i18n/ui/i18n";

function readPref(): OpenInAppPref | null {
  try {
    return parsePref(localStorage.getItem(OPEN_IN_APP_KEY));
  } catch {
    // No storage (blocked, private mode): nothing is offered.
    return null;
  }
}
function savePref(pref: OpenInAppPref) {
  try {
    localStorage.setItem(OPEN_IN_APP_KEY, JSON.stringify(pref));
  } catch {}
}
function tabDone() {
  try {
    return sessionStorage.getItem(OPEN_IN_APP_TAB_KEY) === "1";
  } catch {
    return false;
  }
}
function markTabDone() {
  try {
    sessionStorage.setItem(OPEN_IN_APP_TAB_KEY, "1");
  } catch {}
}
// The page as it is now (the workspace keeps the page in the hash).
const go = () => {
  const link = openInAppLink(window.location.href);
  if (link) window.location.href = link;
};

type State = { offer: "banner" | "redirect"; kind: AppKind; pref: OpenInAppPref } | null;

async function readUsage(): Promise<AppUsage | null> {
  try {
    const response = await fetch("/api/app-usage", { cache: "no-store" });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function subscribeOffer(paused: boolean, show: (state: State) => void) {
  if (paused) return () => {};
  const kind = appKindFor(currentOS());
  const pref = readPref();
  if (!kind || !pref || flowplanAppHost()) return () => {};
  const input = { inApp: false, kind, href: window.location.href, pref, tabDone: tabDone(), now: Date.now() };
  const first = openInAppOffer({ ...input, usage: null });
  if (first !== "none") {
    show({ offer: first, kind, pref });
    return () => {};
  }
  // Nothing remembered here: the instance knows whether the account
  // signed in with the app – asked only when its answer could matter.
  if (openInAppOffer({ ...input, usage: { mobile: true, desktop: true } }) === "none") return () => {};
  let gone = false;
  readUsage().then((usage) => {
    if (gone || !usage) return;
    const offer = openInAppOffer({ ...input, usage });
    if (offer !== "none") show({ offer, kind, pref });
  }).catch(console.error);
  return () => {
    gone = true;
  };
}

export function OpenInApp({ paused }: { paused: boolean }) {
  const t = useT();
  const [state, setState] = useState<State>(null);
  const [cancelled, setCancelled] = useState(false);

  useSubscription(() => subscribeOffer(paused, setState), [paused]);

  // "Always": after the notice, to the app – once per tab.
  useSubscription(() => {
    if (state?.offer !== "redirect" || cancelled) return () => {};
    const timer = window.setTimeout(() => {
      markTabDone();
      go();
      setState(null);
    }, REDIRECT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state, cancelled]);

  if (!state) return null;
  const desktop = state.kind === "desktop";
  const choose = (choice: "open" | "always" | "close" | "not-always") => {
    const pref = nextPref(state.pref, choice, Date.now());
    savePref(pref);
    if (choice === "open" || choice === "always") {
      markTabDone();
      go();
    }
    setState(null);
  };

  if (state.offer === "redirect") {
    if (cancelled)
      return (
        <div className="instance-banners open-in-app">
          <div className="instance-banner" role="note">
            <AppWindow size={16} aria-hidden />
            <span className="instance-banner-text">{t("Diese Seite bleibt im Browser.", "This page stays in the browser.")}</span>
            <button type="button" className="instance-banner-link" onClick={() => choose("not-always")}>
              {t("Nicht mehr automatisch öffnen", "Stop opening automatically")}
            </button>
            <button type="button" className="instance-banner-close" aria-label={t("Hinweis schließen", "Close notice")} onClick={() => setState(null)}>
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>
      );
    return (
      <div className="instance-banners open-in-app">
        <div className="instance-banner tone-promo" role="status">
          <AppWindow size={16} aria-hidden />
          <span className="instance-banner-text">
            {desktop ? t("Wird in der Desktop-App geöffnet …", "Opening in the desktop app …") : t("Wird in der App geöffnet …", "Opening in the app …")}
          </span>
          <button
            type="button"
            className="instance-banner-link"
            onClick={() => {
              markTabDone();
              setCancelled(true);
            }}
          >
            {t("Im Browser bleiben", "Stay in the browser")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="instance-banners open-in-app">
      <div className="instance-banner tone-promo" role="note">
        <AppWindow size={16} aria-hidden />
        <span className="instance-banner-text">
          {desktop
            ? t("Du nutzt die Desktop-App – diese Seite dort öffnen?", "You use the desktop app – open this page there?")
            : t("Du nutzt die K-Note-App – diese Seite dort öffnen?", "You use the K-Note app – open this page there?")}
        </span>
        <button type="button" className="instance-banner-link" onClick={() => choose("open")}>
          {t("In der App öffnen", "Open in the app")}
        </button>
        <button type="button" className="instance-banner-link open-in-app-always" onClick={() => choose("always")}>
          {t("Immer in der App öffnen", "Always open in the app")}
        </button>
        <button
          type="button"
          className="instance-banner-close"
          aria-label={t("Hinweis schließen", "Close notice")}
          title={t("Schließen – erscheint eine Weile nicht", "Close – won't appear for a while")}
          onClick={() => choose("close")}
        >
          <X size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
