"use client";
// "Link öffnen: example.com?" – the question before a link leaves for
// another site: from a PDF (#813, modules/ui/ui/pdf-links.tsx) and on public
// pages (#819, modules/publishing/ui/external-link-guard.tsx). Over everything (also
// the viewer); Escape and a click beside it cancel, the focus starts on
// "Abbrechen" and stays inside, and returns where it was. The link opens
// in a new tab without the opener or referrer.
import { htmlElementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut } from "@phosphor-icons/react";
import "@/modules/ui/ui/link-question.css";
import { useT } from "@/modules/i18n/ui/i18n";
import { linkLabel } from "@/modules/shared/pdf-links";

export function LinkQuestion({ url, onClose }: { url: string; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  useSubscription(() => {
    returnTo.current = htmlElementOf(document.activeElement);
    cancel.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      // Tab stays between "Abbrechen" and "Öffnen".
      if (event.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>("button, a[href]")];
      if (!items.length) return;
      const at = items.findIndex((item) => item === document.activeElement);
      const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at === items.length - 1 ? 0 : at + 1;
      event.preventDefault();
      items[next].focus();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
    };
  }, [onClose]);
  const label = linkLabel(url);
  const mail = url.startsWith("mailto:");
  return createPortal(
    <div className="link-question-scrim position-fixed inset-[0] z-[calc(var(--z-viewer)+10)] flex items-center justify-center p-fixed-16 [background:theme(--color-link-confirm-backdrop)]" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={box} className="link-question" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-text`} aria-describedby={`${id}-url`}>
        <p id={`${id}-text`} className="link-question-text m-[0_0_theme(--spacing-fixed-6)] [font-weight:600] wrap-anywhere">
          {mail ? t(`E-Mail schreiben an ${label}?`, `Write an e-mail to ${label}?`) : t(`Link öffnen: ${label}?`, `Open link: ${label}?`)}
        </p>
        <p id={`${id}-url`} className="link-question-url m-[0_0_theme(--spacing-fixed-16)] text-muted-foreground [font-size:var(--text-md)] wrap-anywhere">
          {url}
        </p>
        <div className="modal-actions">
          <button ref={cancel} type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <a className="button primary" href={url} target={mail ? undefined : "_blank"} rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" data-link-checked="" onClick={() => setTimeout(onClose)}>
            <ArrowSquareOut size={16} aria-hidden="true" />
            {t("Öffnen", "Open")}
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
