"use client";
// Embeds on the board (modules/whiteboards/whiteboard-embeds.ts): videos and pages of the
// allowlist and PDFs. A player shows a preview card first – nothing of the
// provider loads until someone clicks "Laden" – and then a sandboxed frame
// below a grip bar (the bar moves the element; the frame takes the
// pointer). PDFs show one page drawn with pdf.js, sharp at any zoom and
// with their annotations (pdf-board-page.tsx, #455), with page buttons; a
// double click opens the viewer.
import { useSyncExternalStore } from "react";
import { ArrowSquareOut, Play, X } from "@phosphor-icons/react";
import { embedOpenUrl, embedProvider } from "@/modules/document-model/embed-providers";
import { consentView, useEmbedConsent } from "@/modules/document-model/embed-consent";
import { useT } from "@/modules/i18n/ui/i18n";
import { EMBED_BAR, EMBED_BAR_BUTTON, PdfBoardPage } from "./pdf-board-page";
import { EMBED_ALLOW, EMBED_SANDBOX, boardEmbed, linkPreviewSchema } from "@/modules/whiteboards/whiteboard-embeds";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { LinkCardShape } from "./link-card";

// Which players are loaded, on this device only (a click is consent for
// this view, not for everyone on the board).
const loaded = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((l) => l());
};
export function setEmbedLoaded(id: string, on: boolean) {
  if (on === loaded.has(id)) return;
  if (on) loaded.add(id);
  else loaded.delete(id);
  notify();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function useLoaded(id: string) {
  return useSyncExternalStore(
    subscribe,
    () => loaded.has(id),
    () => false,
  );
}
// Pages of the PDFs shown on the board (for the page buttons).
export { pdfPageCount } from "./pdf-board-page";

export function EmbedShape({ item, transform, interactive = true }: { item: WhiteboardItem; transform: string; interactive?: boolean }) {
  const t = useT();
  const embed = boardEmbed(item);
  const clicked = useLoaded(item.id);
  const consent = useEmbedConsent();
  if (!embed)
    return (
      <g transform={transform}>
        {/* Standalone SVG exports use these presentation attributes. */}
        {/* oxlint-disable-next-line shadcn/no-raw-colors */}
        <rect width={item.w} height={item.h} rx={10} fill="#f1f3f5" stroke="#dee2e6" />
      </g>
    );
  // Web pages: a link card (#455).
  if (embed.kind === "link") return <LinkCardShape item={item} transform={transform} />;
  const w = Math.max(1, item.w),
    h = Math.max(1, item.h);
  if (embed.kind === "pdf")
    return (
      <g transform={transform}>
        {/* oxlint-disable-next-line shadcn/no-raw-colors */}
        <rect width={w} height={h} rx={8} fill="#ffffff" stroke="#dee2e6" filter="url(#wb-shadow)" />
        <foreignObject width={w} height={h}>
          <PdfBoardPage item={item} src={embed.src} interactive={interactive} />
        </foreignObject>
      </g>
    );
  // The exports show a player's still picture where it has one (#455), a
  // file of the board (modules/whiteboards/link-pictures.ts).
  const still = linkPreviewSchema.safeParse(item.preview);
  // Click-to-load providers (#1095, Google): their own card, loaded right
  // away only with the person's "always load"; switched off by the
  // administrators only the link. Exports (not interactive) never load.
  const provider = embedProvider(embed.src);
  const view = provider?.consent ? consentView(provider, embed.src, consent, !interactive) : null;
  const on = view === "off" ? false : clicked || view === "frame";
  const google = !!provider?.consent;
  return (
    <g transform={transform} data-export-thumb={still.success ? still.data.image : undefined}>
      {/* oxlint-disable-next-line shadcn/no-raw-colors */}
      <rect width={w} height={h} rx={10} fill="#1f2937" filter="url(#wb-shadow)" />
      <foreignObject width={w} height={h}>
        {on && interactive ? (
          <div className="wb-embed">
            <div className={`${EMBED_BAR} bg-wb-embed-bar bg-position-[initial]`}>
              <span className="min-w-0 flex-1 truncate">{embed.provider}</span>
              <button type="button" className={`${EMBED_BAR_BUTTON} hover-any:enabled:bg-wb-embed-bar-hover hover-any:enabled:bg-position-[initial]`} data-wb-embed="unload" aria-label={t("Einbettung schließen", "Close embed")} title={t("Schließen", "Close")}>
                <X size={13} />
              </button>
            </div>
            <iframe
              className="w-full flex-1 border-0 border-none border-current bg-black bg-position-[initial]"
              src={embed.src}
              title={item.text || embed.provider}
              sandbox={EMBED_SANDBOX}
              allow={EMBED_ALLOW}
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
            />
          </div>
        ) : (
          <div className="wb-embed wb-embed-preview items-center justify-center gap-2 bg-wb-embed-preview p-3.5 text-center">
            <small className="text-xs tracking-[0.06em] text-wb-embed-provider uppercase">{embed.provider}</small>
            <strong className="max-w-full truncate text-lg">{item.text || embed.provider}</strong>
            {interactive && view !== "off" && (
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-control bg-white bg-position-[initial] px-3.5 py-1.75 font-semibold text-wb-embed-ink hover-any:bg-wb-embed-hover"
                data-wb-embed="load"
                aria-label={t(`${embed.provider} laden`, `Load ${embed.provider}`)}
              >
                <Play size={16} weight="fill" /> {google ? t("Mit Google laden", "Load from Google") : t("Laden", "Load")}
              </button>
            )}
            {google && interactive && (
              <a className="inline-flex items-center gap-1 text-fixed-xs text-wb-embed-link no-underline hover-any:underline" href={embedOpenUrl(embed.src)} data-wb-href={embedOpenUrl(embed.src)} target="_blank" rel="noopener noreferrer">
                <ArrowSquareOut size={13} /> {t("In Google öffnen", "Open in Google")}
              </a>
            )}
            <span className="wb-embed-note max-w-80 text-xs text-wb-embed-note">
              {view === "off"
                ? t("Google-Einbettungen sind auf diesem Server ausgeschaltet.", "Google embeds are switched off on this server.")
                : google
                  ? t("Beim Laden werden Daten an Google übertragen.", "Loading this sends data to Google.")
                  : t(`Erst ein Klick lädt Inhalte von ${new URL(embed.src).hostname}.`, `Content from ${new URL(embed.src).hostname} loads only after a click.`)}
            </span>
          </div>
        )}
      </foreignObject>
    </g>
  );
}
