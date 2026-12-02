"use client";
// Public pages (#819: published and shared pages, records, whiteboards,
// public forms): a click on a link to another site shows where it leads
// before it opens (components/link-question.tsx). Links on this origin,
// mailto: and tel: open as before; so do links marked
// data-link-checked (the operator's legal links, the question's own
// "Öffnen"). Mounted once per page.
import { useCallback, useEffect, useState } from "react";
import { ASK_LINK_EVENT, externalTarget, setLinkGuard } from "@/lib/external-links";
import { LinkQuestion } from "./link-question";

export function ExternalLinkGuard() {
  const [asking, setAsking] = useState<string | null>(null);
  const close = useCallback(() => setAsking(null), []);
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || (event.type === "click" ? event.button !== 0 : event.button !== 1)) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("data-link-checked") || link.hasAttribute("download")) return;
      const target = externalTarget(link.getAttribute("href") || "", location.href);
      if (!target) return;
      event.preventDefault();
      setAsking(target);
    };
    const ask = (event: Event) => {
      const target = (event as CustomEvent<string>).detail;
      if (typeof target === "string") setAsking(target);
    };
    document.addEventListener("click", click);
    // The middle button opens a tab without a click event.
    document.addEventListener("auxclick", click);
    window.addEventListener(ASK_LINK_EVENT, ask);
    setLinkGuard(true);
    return () => {
      document.removeEventListener("click", click);
      document.removeEventListener("auxclick", click);
      window.removeEventListener(ASK_LINK_EVENT, ask);
      setLinkGuard(false);
    };
  }, []);
  return asking ? <LinkQuestion url={asking} onClose={close} /> : null;
}
