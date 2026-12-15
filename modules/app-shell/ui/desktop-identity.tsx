"use client";
// The workspace's side of the desktop app's instance rail (modules/workspaces/desktop-
// identity.ts): its symbol and accent on load and whenever they change, and
// one's own do-not-disturb – asked from GET /api/chat/status on load, every
// few minutes (quiet hours begin and end by the clock) and right after the
// status dialog saved (OWN_STATUS_EVENT). Only inside a desktop app with
// `identity`; elsewhere nothing is asked or drawn.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { desktopIdentityAvailable, identityWorkspace, setIdentityDnd, setIdentityWorkspace, ICON_SVG_MAX, OWN_STATUS_EVENT } from "@/modules/workspaces/desktop-identity";
import { parseLibraryIcon } from "@/modules/ui/icon-library";
import { libraryIcons } from "@/modules/ui/ui/library-icons";
import { useSubscription } from "@/modules/ui/ui/effects";

const STATUS_EVERY = 5 * 60_000;

// A library symbol as a small SVG data URL (about 1–4 KB), drawn by the
// same icon set as in the sidebar (duotone) – in white: the app puts it on
// the accent like its initials (and turns it dark on a light accent), where
// the symbol's own colour could vanish. Outside React's render: a detached
// root, flushed at once and thrown away.
export function librarySymbolSvg(value: string): string | null {
  const parsed = parseLibraryIcon(value);
  const Symbol = parsed && libraryIcons[parsed.name];
  if (!Symbol || typeof document === "undefined") return null;
  const box = document.createElement("div");
  const root = createRoot(box);
  try {
    flushSync(() => root.render(createElement(Symbol, { size: 64, color: "#ffffff", weight: "duotone" })));
    const svg = box.querySelector("svg");
    if (!svg) return null;
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svg.removeAttribute("class");
    svg.removeAttribute("aria-hidden");
    const bytes = new TextEncoder().encode(svg.outerHTML);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    const url = `data:image/svg+xml;base64,${btoa(binary)}`;
    return url.length <= ICON_SVG_MAX ? url : null;
  } catch {
    return null;
  } finally {
    root.unmount();
  }
}

export function useDesktopIdentity(workspace: { id: string; name: string; icon?: string | null }, accent: string | null | undefined) {
  const { id, name, icon } = workspace;
  useSubscription(() => {
    if (!desktopIdentityAvailable()) return () => {};
    let stopped = false;
    // After the commit, so the detached root renders outside this one's work.
    const timer = window.setTimeout(() => {
      if (stopped) return;
      const svg = icon && parseLibraryIcon(icon) ? librarySymbolSvg(icon) : null;
      setIdentityWorkspace(identityWorkspace({ id, name, icon }, accent, svg));
    }, 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [id, name, icon, accent]);
  useSubscription(() => {
    if (!desktopIdentityAvailable()) return () => {};
    return followOwnDnd();
  }, []);
}

function followOwnDnd() {
  let stopped = false;
  const ask = async () => {
    try {
      const response = await fetch("/api/chat/status", { cache: "no-store" });
      if (!stopped) setIdentityDnd(response.ok && (await response.json())?.silenced === true);
    } catch {
      // Offline: the app shows that on its own; asked again later.
    }
  };
  const now = () => {
    ask().catch((cause: unknown) => console.debug("Desktop do-not-disturb check failed", cause));
  };
  now();
  const every = window.setInterval(now, STATUS_EVERY);
  window.addEventListener(OWN_STATUS_EVENT, now);
  return () => {
    stopped = true;
    window.clearInterval(every);
    window.removeEventListener(OWN_STATUS_EVENT, now);
  };
}

// The hook as a component of its own, so the workspace loads this module
// only inside a desktop app with the rail (modules/app-shell/ui/workspace-app.tsx).
export function DesktopIdentity({ workspace, accent }: { workspace: { id: string; name: string; icon?: string | null }; accent: string | null | undefined }) {
  useDesktopIdentity(workspace, accent);
  return null;
}
