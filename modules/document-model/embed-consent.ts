import { useSyncExternalStore } from "react";
import { setEmbedPolicy, type EmbedProvider } from "./embed-providers";

// Click-to-load embeds (#1095, providers with `consent`, modules/document-model/embed-
// providers.ts) in the browser: whether the administrators allow Google
// embeds (from the workspace's bootstrap or a published page), whether this
// person chose "always load" (only in the app, signed in) and which players
// were loaded by a click in this tab.
export type EmbedConsentState = {
  // Settings → Instance "Google-Einbettungen erlauben".
  google: boolean;
  // The person's "Google-Einbettungen immer laden" (modules/shared/google-embeds-pref.ts).
  always: boolean;
  // Signed in with the app's bootstrap: the choice can be saved.
  account: boolean;
};
let state: EmbedConsentState = { google: true, always: false, account: false };
const loaded = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
export function embedConsentState() {
  return state;
}
export function setEmbedConsent(next: Partial<EmbedConsentState>) {
  const merged = { ...state, ...next };
  if (merged.google === state.google && merged.always === state.always && merged.account === state.account) return;
  state = merged;
  setEmbedPolicy({ google: state.google });
  notify();
}
// A click on "Load from Google": this player, in this tab, until reload.
export function markEmbedLoaded(src: string) {
  if (loaded.has(src)) return;
  loaded.add(src);
  state = { ...state };
  notify();
}
// What a consent player shows: "off" (switched off by the administrators: a
// link card), "card" (the card with the load button) or "frame".
// `published`: a published page, export or print – never loads on its own.
export function consentView(provider: Pick<EmbedProvider, "consent" | "group">, src: string, s: EmbedConsentState = state, published = false): "off" | "card" | "frame" {
  if (provider.group === "google" && !s.google) return "off";
  if (!provider.consent) return "frame";
  if (loaded.has(src)) return "frame";
  return s.always && s.account && !published ? "frame" : "card";
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const serverState: EmbedConsentState = { google: true, always: false, account: false };
export function useEmbedConsent(): EmbedConsentState {
  return useSyncExternalStore(subscribe, embedConsentState, () => serverState);
}
