"use client";
// Click-to-load embeds (#1095; providers with `consent` in
// modules/document-model/embed-providers.ts – Google Drive, Docs, Sheets, Slides and Forms,
// Google Maps and My Maps).
// The document stores a card with the original's link
// (div[data-consent-embed], modules/document-model/document-schema.ts); here it shows the
// provider, the link, "Load from Google", "Open in Google" and a note that
// loading contacts Google. Only a click creates the frame – or the person's
// "always load" (modules/shared/google-embeds-pref.ts), never on published pages,
// exports or print. Switched off by the administrators, the card stays a
// plain link card without the button.
import { z } from "zod";
import { createRoot, type Root } from "react-dom/client";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { ArrowSquareOut, FileDoc, GoogleDriveLogo, ListChecks, MapTrifold, PresentationChart, Table } from "@phosphor-icons/react";
import { LocaleProvider, useT } from "@/modules/i18n/ui/i18n";
import { embedOpenUrl, embedProvider } from "@/modules/document-model/embed-providers";
import { consentView, embedConsentState, markEmbedLoaded, setEmbedConsent, useEmbedConsent } from "@/modules/document-model/embed-consent";
import { useSubscription } from "@/modules/ui/ui/effects";
import { api } from "@/modules/ui/ui/ui";
import type { Locale } from "@/modules/i18n/i18n";

// The iframe's sandbox, as for every embed (modules/document-model/document-schema.ts).
const SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms";

function ProviderIcon({ name }: { name: string }) {
  const Icon = name === "Google Sheets" ? Table : name === "Google Slides" ? PresentationChart : name === "Google Forms" ? ListChecks : name === "Google Docs" ? FileDoc : name === "Google Maps" || name === "Google My Maps" ? MapTrifold : GoogleDriveLogo;
  return <Icon size={26} weight="duotone" />;
}
// The address as shown on the card: host and path, without the scheme.
const shownUrl = (url: string) => url.replace(/^https:\/\//, "");

// The person's "always load" from a card: saved for every device.
async function chooseAlways(on: boolean) {
  setEmbedConsent({ always: on });
  try {
    await api("/api/command", { action: "profile.googleEmbedsAuto", googleEmbedsAuto: on });
  } catch {
    setEmbedConsent({ always: !on });
  }
}

export function ConsentEmbed({ src, title, published = false }: { src: string; title?: string; published?: boolean }) {
  const t = useT();
  const consent = useEmbedConsent();
  const provider = embedProvider(src);
  if (!provider) return null;
  const open = embedOpenUrl(src);
  const name = title || provider.name;
  const view = consentView(provider, src, consent, published);
  const openLink = (
    <a className="consent-embed-open" href={open} target="_blank" rel="noopener noreferrer">
      <ArrowSquareOut size={14} /> {t("In Google öffnen", "Open in Google")}
    </a>
  );
  if (view === "frame")
    return (
      <div className="consent-embed-live">
        <div className="consent-embed-bar">
          <span>{name}</span>
          {openLink}
        </div>
        <iframe src={src} title={name} sandbox={SANDBOX} allow="fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" />
      </div>
    );
  return (
    <div className="consent-embed-card" data-off={view === "off" || undefined}>
      <span className="consent-embed-icon" aria-hidden>
        <ProviderIcon name={provider.name} />
      </span>
      <div className="consent-embed-text">
        <strong>{name}</strong>
        <a className="consent-embed-url" href={open} target="_blank" rel="noopener noreferrer">
          {shownUrl(open)}
        </a>
        <small className="consent-embed-note">
          {view === "off"
            ? t("Google-Einbettungen sind auf diesem Server ausgeschaltet.", "Google embeds are switched off on this server.")
            : t("Beim Laden werden Daten an Google übertragen.", "Loading this sends data to Google.")}
        </small>
      </div>
      <div className="consent-embed-actions">
        {view === "card" && (
          <button type="button" className="consent-embed-load" onClick={() => markEmbedLoaded(src)}>
            {t("Mit Google laden", "Load from Google")}
          </button>
        )}
        {openLink}
        {view === "card" && consent.account && !published && (
          <label className="checkbox-label consent-embed-always">
            <input type="checkbox" checked={consent.always} onChange={async (e) => {
              await chooseAlways(e.currentTarget.checked);
            }} />
            <span>{t("Google-Einbettungen immer laden", "Always load Google embeds")}</span>
          </label>
        )}
      </div>
    </div>
  );
}

// The block in the editor.
export function ConsentEmbedView({ node, selected }: NodeViewProps) {
  const { src, title, width } = z.object({ src: z.string().catch(""), title: z.string().catch(""), width: z.coerce.number().catch(0) }).parse(node.attrs);
  return (
    <NodeViewWrapper
      className={`consent-embed${selected ? " is-selected" : ""}`}
      data-consent-embed={src}
      style={width && width !== 100 ? { width: `${width}%` } : undefined}
      contentEditable={false}
    >
      <ConsentEmbed src={src} title={title} />
    </NodeViewWrapper>
  );
}

// Read-only documents and published pages (modules/documents/ui/read-only-document.tsx):
// each stored card becomes the interactive one. `published`: never loads on
// its own. A card mounted before is drawn again in place.
const mountedRoots = new Map<HTMLElement, Root>();
export function mountConsentEmbeds(root: ParentNode, locale: Locale, published: boolean): () => void {
  for (const element of root.querySelectorAll<HTMLElement>("div.consent-embed[data-consent-embed]")) {
    const src = element.dataset.consentEmbed || "";
    if (!embedProvider(src)?.consent) continue;
    const title = element.dataset.title || "";
    let mounted = mountedRoots.get(element);
    if (!mounted) {
      element.textContent = "";
      mounted = createRoot(element);
      mountedRoots.set(element, mounted);
    }
    mounted.render(
      <LocaleProvider locale={locale}>
        <ConsentEmbed src={src} title={title} published={published} />
      </LocaleProvider>,
    );
  }
  return () => {
    // After React finishes this commit: the cards no longer on the page.
    setTimeout(() => {
      for (const [element, mounted] of mountedRoots)
        if (!element.isConnected) {
          mountedRoots.delete(element);
          mounted.unmount();
        }
    });
  };
}

// Published pages: whether the administrators allow Google embeds (the
// workspace sets it from its bootstrap). While the page shows; leaving it
// puts back what applied before.
export function EmbedPolicy({ google }: { google: boolean }) {
  useSubscription(() => {
    const before = embedConsentState().google;
    setEmbedConsent({ google });
    return () => setEmbedConsent({ google: before });
  }, [google]);
  return null;
}
