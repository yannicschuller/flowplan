import type { Metadata, Viewport } from "next";
// The app's typefaces, in the bundled styles: no request of their own before
// the first paint. The file also stands alone (exports, lib/export-pdf.ts).
import "../public/fonts.css";
import "./palette.css";
import "./globals.css";
import "./expand-viewer.css";
import "./mobile-ux.css";
import "./whiteboard-diagrams.css";
import "./whiteboard-board.css";
import "./whiteboard-facilitation.css";
import "./whiteboard-racks.css";
import "./whiteboard-draw.css";
import "./whiteboard-title-card.css";
import "./contacts.css";
import "./issue-links.css";
import "./page-properties.css";
import "./journal-overview.css";
import "./record-value.css";
import "./record-sections.css";
import "./option-colors.css";
import "./vocabulary.css";
import "./tile-look.css";
import "./timeline.css";
import "./collections.css";
import "./library.css";
import "./subspaces.css";
import "./document-list.css";
import "./instance-move.css";
import "./ai-results.css";
import "./backup-restore.css";
import "./admin-users.css";
import "./new-page-dialog.css";
import "./move-target-picker.css";
import "./inbox-sort.css";
import "./share-dialog.css";
import "./notebook-panels.css";
import "./notebook-text-style.css";
import "./notebook-tape.css";
import "./workspace-look.css";
import "./link-rules.css";
import "./print-options.css";
import "./page-icon-inline.css";
import "./tabs-block.css";
import "./columns-block.css";
import "./query-block.css";
import "./page-blocks.css";
import "./page-embed.css";
import "./whats-new.css";
import "./emergency-access.css";
import "./dead-man-switch.css";
import "./protected-pages.css";
import "./start-capture.css";
import "./capture-entry.css";
import "./capture-properties.css";
import "./brand-mark.css";
import "./onboarding-migrate.css";
import "./study.css";
import "./ai-quota.css";
import "./settings-usage.css";
import "./settings-sharing.css";
import "./settings-screen.css";
import "./feature-cards.css";
import "./feature-assistant.css";
import "./step-dialog.css";
import "./workspace-wizard.css";
import "./setup-wizards.css";
import "./comment-margin.css";
import "./comment-content.css";
import "./side-panel.css";
import "./inbox.css";
import "./confirm-dialog.css";
import "./content-reports.css";
import "./content-manager.css";
import "./group-access.css";
import "./settings-dialog.css";
import "./displays.css";
import "./database-phone.css";
import "./block-display.css";
import "./consent-embed.css";
import "./home-tasks-widget.css";
import "./home-recent.css";
import "./postpone-options.css";
import "./checklist-view.css";
import "./record-activity.css";
import "./desktop-chrome.css";
import "./branding.css";
import "./sla.css";
import "./flowlets.css";
import "./flowlet-snapshots.css";
import "./form-rich-text.css";
import "./page-loading.css";
import "./viewer-state.css";
import "./progress-line.css";
import "./ui-kit.css";
import "./confirm-button.css";
import "./sidebar.css";
import "./ui-theme.css";
import "./command-palette.css";
import "./public-site.css";
import "./moving-date.css";
import "./record-template-menu.css";
import "./forced-colors.css";
import { requestLocale } from "@/lib/i18n-server";
import { localeTag, translate } from "@/lib/i18n";
import { siteUrl } from "@/lib/seo";
import { LocaleProvider } from "@/components/i18n";
import { catalogScript } from "@/lib/i18n-catalogs-server";
import { PUBLIC_TEXTS_HEADER } from "@/lib/public-texts";
import { PdfViewerHost } from "@/components/pdf-viewer";
import { FileImageHost } from "@/components/file-image-viewer";
import { ExpandHost } from "@/components/expand-host";
import { ModelViewerHost } from "@/components/model-viewer";
import { HtmlViewerHost } from "@/components/html-viewer";
import { SheetViewerHost } from "@/components/sheet-viewer";
import { OfficeViewerHost } from "@/components/office-viewer";
import { ClipboardFallback } from "@/components/clipboard-fallback";
import { ConfirmHost } from "@/components/confirm-dialog";
import { headers } from "next/headers";
import { THEME_SCRIPT } from "@/lib/theme";
import { ROUTE_PENDING_SCRIPT } from "@/lib/route-pending";
import { EARLY_TAP_SCRIPT } from "@/lib/early-tap";
import { EARLY_ADDRESS_SCRIPT } from "@/lib/early-address";
import { UUID_POLYFILL_SCRIPT } from "@/lib/uuid-polyfill";
import { KeepHtmlAttributes } from "@/components/html-attributes";
import { NativeAppZoomLock } from "@/components/native-app-zoom-lock";
import { ComposingEnter } from "@/components/composing-enter";
import { KeepFocus } from "@/components/keep-focus";
import { TouchFeedback } from "@/components/touch-feedback";
import { APP_BARS_SCRIPT } from "@/lib/app-safe-areas";
import { APP_TEXT_SCALE_SCRIPT } from "@/lib/app-text-scale";
import { runningBuild } from "@/lib/offline-assets-server";
import { BUILD_META, selfHealScript } from "@/lib/stale-copy";
import { contentLabelsCss } from "@/lib/content-labels";
import { PUBLIC_PAGES_META, publicPagesOrigin } from "@/lib/public-pages";
import { DEFAULT_APP_NAME, requestBrand } from "@/lib/branding";
import { signInCss } from "@/lib/branding-css";
import { BrandProvider } from "@/components/brand-logo";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  const say = translate(locale);
  const brand = await requestBrand();
  const appName = brand?.appName || DEFAULT_APP_NAME;
  // The app's name alone (an own one, #1127, or Flowplan's): no tagline in the window's title (#1374).
  const title = appName;
  const description = say("Flowplan: Dokumente, Datenbanken, Whiteboards und Journal in einem Arbeitsbereich. Open Source, ohne Tracking.", "Flowplan: documents, databases, whiteboards and a journal in one workspace. Open source, without tracking.");
  return {
  metadataBase: new URL(siteUrl()),
  title,
  description,
  applicationName: appName,
  // Workspaces are private; the public pages switch indexing on.
  robots: { index: false, follow: false },
  openGraph: {
    type: "website",
    siteName: brand?.name || appName,
    title,
    description,
    // Open Graph wants language_REGION: "zh-Hant-TW" → "zh_TW".
    locale: localeTag(locale).replace(/-(?:[A-Za-z]{4}-)?/, "_"),
    // With an own icon (#1127) the preview shows it instead of Flowplan's picture.
    images: brand?.icons ? [{ url: brand.icons.png512, width: 512, height: 512, alt: appName }] : [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Flowplan" }],
  },
  twitter: brand?.icons ? { card: "summary", title, description, images: [brand.icons.png512] } : { card: "summary_large_image", title, description, images: ["/opengraph-image"] },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
  other: { "apple-mobile-web-app-capable": "yes" },
  // The host's or the instance's own icon (#1127), else Flowplan's.
  icons: brand?.icons
    ? {
        icon: [
          ...(brand.icons.svg ? [{ url: brand.icons.svg, type: "image/svg+xml" }] : []),
          { url: brand.icons.png32, type: "image/png", sizes: "32x32" },
          { url: brand.icons.png192, type: "image/png", sizes: "192x192" },
        ],
        apple: brand.icons.png180,
      }
    : {
        icon: [
          { url: "/icon.svg", type: "image/svg+xml" },
          { url: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
        ],
        apple: "/icons/apple-touch-icon.png",
      },
};
}
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Edge to edge on phones: the page keeps clear of the system bars itself
  // (safe areas in globals.css), the iOS app shows it full screen.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcfbf8" },
    { media: "(prefers-color-scheme: dark)", color: "#16151b" },
  ],
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await requestLocale();
  // The page's own scripts carry the nonce of the Content Security Policy (proxy.ts).
  const head = await headers();
  const nonce = head.get("x-nonce") || undefined;
  const catalog = await catalogScript(locale, head.has(PUBLIC_TEXTS_HEADER));
  const build = runningBuild();
  // The address for public pages (PUBLIC_PAGES_URL, #819): share dialogs
  // build their links with it (lib/public-pages.ts clientPublicBase).
  const publicPages = publicPagesOrigin();
  // The host's branding (#1127): its logo and name for the client, the
  // sign-in pages' accent and background.
  const brand = await requestBrand();
  const brandCss = brand ? signInCss(brand) : "";
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* The build this page belongs to, and what the page does when its
            files are gone – an outdated stored copy (lib/stale-copy.ts, #61). */}
        <meta name={BUILD_META} content={build} />
        {publicPages && <meta name={PUBLIC_PAGES_META} content={publicPages} />}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: selfHealScript(build) }} />
        {/* Light or dark before the first paint (lib/theme.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* A reload on another place than the start page (#page=…,
            #settings/…): a placeholder instead of the server's start page
            until the app shows that place (lib/route-pending.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: ROUTE_PENDING_SCRIPT }} />
        {/* A tap before the app answers is carried out once it does (lib/early-tap.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
        {/* A link tapped before the app is ready (lib/early-address.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: EARLY_ADDRESS_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: UUID_POLYFILL_SCRIPT }} />
        {/* The Android app's own bars instead of the page's safe areas
            (lib/app-safe-areas.ts, #61). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: APP_BARS_SCRIPT }} />
        {/* The system's text size in the apps (lib/app-text-scale.ts, #1570). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: APP_TEXT_SCALE_SCRIPT }} />
        {/* The catalogue of a language beyond German and English, before the
            app (lib/i18n-catalogs.ts) – only on such pages; on a public one
            the texts of public pages (lib/public-texts.ts). */}
        {catalog && <script nonce={nonce} src={catalog.src} />}
        <link
          rel="preload"
          href="/fonts/instrument-sans-latin-standard-normal.woff2"
          as="font"
          type="font/woff2"
          crossOrigin=""
        />
        {/* The labels the style sheets draw (page break, callouts) in the
            page's language, from the translations (lib/content-labels.ts). */}
        <style data-content-labels="" dangerouslySetInnerHTML={{ __html: contentLabelsCss(translate(locale)) }} />
        {brandCss && <style data-branding="" dangerouslySetInnerHTML={{ __html: brandCss }} />}
      </head>
      <body>
        <LocaleProvider locale={locale}>
          <BrandProvider brand={{ name: brand?.name || "", logo: brand?.logo || null, appName: brand?.appName || DEFAULT_APP_NAME }}>
          {/* What the scripts above and the apps set on <html>, kept when React
              builds the page anew (#1543). */}
          <KeepHtmlAttributes />
          <NativeAppZoomLock />
          {/* Press feedback under a finger and ticks in the app (#777). */}
          <TouchFeedback />
          {/* Enter while an input method composes is no Enter (#1919). */}
          <ComposingEnter />
          {/* A control keeps the focus while it is disabled for saving (#2025). */}
          <KeepFocus />
          {children}
          <PdfViewerHost />
          {/* Images of a Files property (#928). */}
          <FileImageHost />
          {/* Images and diagrams of documents, enlarged (#1046). */}
          <ExpandHost />
          <ModelViewerHost />
          <HtmlViewerHost />
          <SheetViewerHost />
          <OfficeViewerHost />
          {/* Copy buttons on a plain-http instance (#62). */}
          <ClipboardFallback />
          <ConfirmHost />
          </BrandProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
