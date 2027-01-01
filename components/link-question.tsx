"use client";
// "Link öffnen: example.com?" – the question before a link leaves for
// another site: from a PDF (#813, components/pdf-links.tsx) and on public
// pages (#819, components/external-link-guard.tsx). Over everything (also
// the viewer); Escape and a click beside it cancel, the focus starts on
// "Abbrechen" and stays inside, and returns where it was. The link opens
// in a new tab without the opener or referrer. On phones it is the one
// bottom sheet of dialogs, the question its title.
import { useEffect, useId, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut } from "@phosphor-icons/react";
import "@/app/link-question.css";
import { useT } from "./i18n";
import { openModal } from "./layer-host";
import { Modal, SHEET_MEDIA } from "./ui";
import { useMedia } from "./use-media";
import { linkLabel } from "@/lib/pdf-links";

type Asked = { url: string; onClose: () => void };

export function LinkQuestion(props: Asked) {
  const t = useT();
  const label = linkLabel(props.url);
  const text = props.url.startsWith("mailto:") ? t(`E-Mail schreiben an ${label}?`, `Write an e-mail to ${label}?`) : t(`Link öffnen: ${label}?`, `Open link: ${label}?`);
  return useMedia(SHEET_MEDIA) ? <LinkSheet {...props} text={text} /> : <LinkCard {...props} text={text} />;
}

function LinkSheet({ url, text, onClose }: Asked & { text: string }) {
  const id = useId();
  return (
    <Modal open title={text} question={id} className="link-question-sheet" onClose={onClose}>
      <p id={id} className="link-question-url">
        {url}
      </p>
      <LinkActions url={url} onClose={onClose} />
    </Modal>
  );
}

function LinkActions({ url, onClose, cancel }: Asked & { cancel?: Ref<HTMLButtonElement> }) {
  const t = useT();
  return (
    <div className="modal-actions">
      <button ref={cancel} type="button" className="button" onClick={onClose}>
        {t("Abbrechen", "Cancel")}
      </button>
      <a className="button primary" href={url} target={url.startsWith("mailto:") ? undefined : "_blank"} rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" data-link-checked="" onClick={() => setTimeout(onClose)}>
        <ArrowSquareOut size={16} aria-hidden="true" />
        {t("Öffnen", "Open")}
      </a>
    </div>
  );
}

function LinkCard({ url, text, onClose }: Asked & { text: string }) {
  const id = useId();
  // In an open dialog (a record): beside it the question took no clicks.
  const [host] = useState(() => openModal() ?? document.body);
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    returnTo.current = document.activeElement as HTMLElement | null;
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
      const at = items.indexOf(document.activeElement as HTMLElement);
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
  return createPortal(
    <div className="link-question-scrim" data-layer="" data-sheet-no-drag="" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={box} className="link-question" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-text`} aria-describedby={`${id}-url`}>
        <p id={`${id}-text`} className="link-question-text">
          {text}
        </p>
        <p id={`${id}-url`} className="link-question-url">
          {url}
        </p>
        <LinkActions url={url} onClose={onClose} cancel={cancel} />
      </div>
    </div>,
    host,
  );
}
