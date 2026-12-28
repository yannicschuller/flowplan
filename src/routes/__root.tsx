import "@/modules/ui/ui/tailwind.css"
import "@/app/globals.css"
import "@/app/scrollbars.css"
import "@/app/expand-viewer.css"
import "@/app/mobile-ux.css"
import "@/app/whiteboard-diagrams.css"
import "@/app/whiteboard-board.css"
import "@/app/whiteboard-facilitation.css"
import "@/app/whiteboard-racks.css"
import "@/app/whiteboard-draw.css"
import "@/app/whiteboard-title-card.css"
import "@/app/contacts.css"
import "@/app/issue-links.css"
import "@/app/page-properties.css"
import "@/app/record-sections.css"
import "@/modules/ui/ui/option-colors.css"
import "@/app/vocabulary.css"
import "@/app/tile-look.css"
import "@/app/timeline.css"
import "@/app/collections.css"
import "@/app/library.css"
import "@/app/subspaces.css"
import "@/app/document-list.css"
import "@/app/instance-move.css"
import "@/app/ai-results.css"
import "@/app/backup-restore.css"
import "@/app/admin-monitoring.css"
import "@/app/admin-users.css"
import "@/app/new-page-dialog.css"
import "@/app/move-target-picker.css"
import "@/app/inbox-sort.css"
import "katex/dist/katex.min.css"
import "@/app/share-dialog.css"
import "@/app/notebook-panels.css"
import "@/app/notebook-text-style.css"
import "@/app/notebook-tape.css"
import "@/app/workspace-look.css"
import "@/app/link-rules.css"
import "@/app/print-options.css"
import "@/app/page-icon-inline.css"
import "@/app/tabs-block.css"
import "@/app/columns-block.css"
import "@/app/query-block.css"
import "@/app/page-blocks.css"
import "@/app/page-embed.css"
import "@/app/emergency-access.css"
import "@/app/dead-man-switch.css"
import "@/app/protected-pages.css"
import "@/app/brand-mark.css"
import "@/app/onboarding-migrate.css"
import "@/app/study.css"
import "@/app/ai-quota.css"
import "@/app/settings-usage.css"
import "@/app/settings-sharing.css"
import "@/app/settings-screen.css"
import "@/app/feature-cards.css"
import "@/app/feature-assistant.css"
import "@/app/step-dialog.css"
import "@/app/workspace-wizard.css"
import "@/app/setup-wizards.css"
import "@/app/import-wizard.css"
import "@/app/comment-margin.css"
import "@/app/comment-content.css"
import "@/app/side-panel.css"
import "@/app/confirm-dialog.css"
import "@/app/content-reports.css"
import "@/app/content-manager.css"
import "@/app/group-access.css"
import "@/app/settings-dialog.css"
import "@/app/database-phone.css"
import "@/app/block-display.css"
import "@/app/home-tasks-widget.css"
import "@/app/postpone-options.css"
import "@/app/consent-embed.css"
import "@/app/checklist-view.css"
import "@/app/record-activity.css"
import "@/app/desktop-chrome.css"
import "@/app/branding.css"
import "@/app/sla.css"
import "@/app/flowlets.css"
import "@/app/flowlet-snapshots.css"
import "@/modules/settings/ui/displays.css"
import "@/app/form-rich-text.css"
import "@/app/page-loading.css"
import "@/app/ui-kit.css"
import "@/app/confirm-button.css"
import "@/app/public-site.css"
import { translate } from "@/modules/i18n/i18n"
import { LocaleProvider } from "@/modules/i18n/ui/i18n"
import { PdfViewerHost } from "@/modules/pdf/ui/pdf-viewer"
import { FileImageHost } from "@/modules/databases/ui/file-image-viewer"
import { ExpandHost } from "@/modules/editor-kit/ui/expand-host"
import { ModelViewerHost } from "@/modules/viewers/ui/model-viewer"
import { HtmlViewerHost } from "@/modules/viewers/ui/html-viewer"
import { SheetViewerHost } from "@/modules/viewers/ui/sheet-viewer"
import { OfficeViewerHost } from "@/modules/viewers/ui/office-viewer"
import { ClipboardFallback } from "@/modules/ui/ui/clipboard-fallback"
import { ConfirmHost } from "@/modules/ui/ui/confirm-dialog"
import { THEME_SCRIPT } from "@/modules/appearance/theme"
import { ROUTE_PENDING_SCRIPT } from "@/modules/app-shell/route-pending"
import { UUID_POLYFILL_SCRIPT } from "@/modules/shared/uuid-polyfill"
import { ZOD_CONFIG_SCRIPT } from "@/modules/shared/zod-config"
import { KeepHtmlAttributes } from "@/modules/appearance/ui/html-attributes"
import { NativeAppZoomLock } from "@/modules/mobile/ui/native-app-zoom-lock"
import { TouchFeedback } from "@/modules/ui/ui/touch-feedback"
import { APP_BARS_SCRIPT } from "@/modules/mobile/app-safe-areas"
import { APP_TEXT_SCALE_SCRIPT } from "@/modules/shared/app-text-scale"
import { BUILD_META, selfHealScript } from "@/modules/platform/stale-copy"
import { contentLabelsCss } from "@/modules/documents/content-labels"
import { PUBLICATION_META } from "@/modules/publishing/custom-domain-routing"
import { PUBLIC_PAGES_META } from "@/modules/publishing/public-pages"
import { createRootRouteWithContext, HeadContent, Outlet, Scripts, useRouter } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import type { QueryClient } from "@tanstack/react-query"
import { loadDocument } from "../server/document"
import AppError from "@/app/error"
import { BrandMark } from "@/modules/ui/ui/brand-mark"
import { BrandProvider } from "@/modules/ui/ui/brand-logo"
import { HistoryBackLink } from "@/modules/app-shell/ui/history-back-link"
const readDocument = createServerOnlyFn(loadDocument)
const DEFAULT_CLIENT_BRAND = { name: "", logo: null, appName: "K-Note" }
export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: () => readDocument(),
  staleTime: Infinity,
  head: ({ loaderData: data, matches }) => {
    const missing = matches.some((match) => match.status === "notFound" || match._notFound)
    return {
      meta: [
        { charSet: "utf-8" },
        { title: missing ? translate(data?.locale ?? "en")("Seite nicht gefunden · K-Note", "Page not found · K-Note") : data?.title },
        { name: "robots", content: missing ? "noindex" : "noindex, nofollow" },
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },

        { name: "description", content: data?.description },

        { name: "application-name", content: data?.appName },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-title", content: data?.appName },
        { name: "apple-mobile-web-app-status-bar-style", content: "default" },
        { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#ffffff" },
        { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#202020" },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: data?.siteName },
        { property: "og:title", content: data?.title },
        { property: "og:description", content: data?.description },
        { property: "og:locale", content: data?.langTag },
        // With an own icon (#1127) the preview shows it instead of K-Note's picture.
        ...(data?.icons
          ? [
              { property: "og:image", content: data.origin + data.icons.png512 },
              { property: "og:image:width", content: "512" },
              { property: "og:image:height", content: "512" },
              { property: "og:image:alt", content: data.appName },
              { name: "twitter:card", content: "summary" },
              { name: "twitter:image", content: data.origin + data.icons.png512 },
            ]
          : [
              { property: "og:image", content: data?.origin + "/opengraph-image" },
              { name: "twitter:card", content: "summary_large_image" },
              { name: "twitter:image", content: data?.origin + "/opengraph-image" },
            ]),
        { name: "twitter:title", content: data?.title },
        { name: "twitter:description", content: data?.description },
      ],
      links: [
        { rel: "manifest", href: "/manifest.webmanifest" },
        // The host's or the instance's own icon (#1127), else K-Note's.
        ...(data?.icons
          ? [
              ...(data.icons.svg ? [{ rel: "icon", type: "image/svg+xml", href: data.icons.svg }] : []),
              { rel: "icon", type: "image/png", sizes: "32x32", href: data.icons.png32 },
              { rel: "icon", type: "image/png", sizes: "192x192", href: data.icons.png192 },
              { rel: "apple-touch-icon", href: data.icons.png180 },
            ]
          : [
              { rel: "icon", type: "image/svg+xml", href: "/icon.svg" },
              { rel: "icon", type: "image/png", sizes: "192x192", href: "/icons/icon-192.png" },
              { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
            ]),
      ],
    }
  },
  component: Outlet,
  shellComponent: Document,
  notFoundComponent: NotFound,
  errorComponent: ({ error, reset }) => <AppError error={error} retry={() => location.reload()} reset={reset} />,
})
function NotFound() {
  const data = Route.useLoaderData()
  const user = data?.signedIn
  const t = translate(data?.locale ?? "en")
  return (
    <main className="not-found">
      <a className="not-found-brand inline-flex items-center gap-fixed-8 self-start [font-weight:650] [text-decoration:none]" href="/">
        <BrandMark size={22} /> K-Note
      </a>
      <section className="not-found-body w-[min(theme(--spacing-fixed-560),_100%)] m-auto pt-fixed-40" aria-labelledby="not-found-title">
        <p
          className="not-found-code m-[0_0_theme(--spacing-fixed-6)] [font-family:var(--font-display)] text-[clamp(theme(--spacing-fixed-88),_22vw,_theme(--spacing-fixed-148))] [line-height:0.9] [letter-spacing:-0.02em] text-foreground"
          aria-hidden="true"
        >
          404<span>.</span>
        </p>
        <h1 id="not-found-title">{t("Diese Seite gibt es hier nicht.", "This page doesn't exist here.")}</h1>
        <p className="not-found-lead m-[0_0_theme(--spacing-fixed-14)] text-secondary-text">
          {t("Der Link führt ins Leere. Meist hat einer dieser Gründe:", "The link leads nowhere. Usually for one of these reasons:")}
        </p>
        <ul className="not-found-reasons [display:grid] gap-fixed-10 m-[0_0_theme(--spacing-fixed-20)] p-[0] [list-style:none]">
          <li>
            <strong>{t("Nicht mehr öffentlich.", "No longer public.")}</strong>{" "}
            {t("Die Seite wurde nicht mehr geteilt oder der Link zurückgezogen.", "The page is no longer shared or the link was withdrawn.")}
          </li>
          <li>
            <strong>{t("Gelöscht oder verschoben.", "Deleted or moved.")}</strong>{" "}
            {t("Die Seite liegt im Papierkorb oder hat eine neue Adresse.", "The page is in the trash or has a new address.")}
          </li>
          <li>
            <strong>{t("Tippfehler.", "Typo.")}</strong>{" "}
            {t("Die Adresse ist unvollständig oder falsch kopiert.", "The address is incomplete or copied wrongly.")}
          </li>
        </ul>
        {user ? (
          <>
            <p className="not-found-hint m-[0_0_theme(--spacing-fixed-22)] [font-size:var(--text-base)] text-muted-foreground">
              {t(
                "Gehört die Seite zu deinem Arbeitsbereich? Über die Suche findest du sie – sofern du sie sehen darfst.",
                "Does the page belong to your workspace? Find it with the search – if you may see it.",
              )}
            </p>
            <div className="not-found-actions flex flex-wrap gap-fixed-10">
              <a className="button primary" href="/">
                {t("Zur Startseite", "Go to the start page")}
              </a>
              <HistoryBackLink className="button">{t("Zurück", "Back")}</HistoryBackLink>
              {/* The app opens its search for #search (modules/app-shell/ui/workspace-app.tsx). */}
              <a className="button" href="/#search">
                {t("Suchen", "Search")}
              </a>
            </div>
          </>
        ) : (
          <>
            <p className="not-found-hint m-[0_0_theme(--spacing-fixed-22)] [font-size:var(--text-base)] text-muted-foreground">
              {t(
                "Gehört die Seite zu deinem Arbeitsbereich? Nach der Anmeldung findest du sie über die Suche – sofern du sie sehen darfst.",
                "Does the page belong to your workspace? After signing in, find it with the search – if you may see it.",
              )}
            </p>
            <div className="not-found-actions flex flex-wrap gap-fixed-10">
              <a className="button primary" href="/">
                {t("Zur Startseite", "Go to the start page")}
              </a>
              <a className="button" href="/login">
                {t("Anmelden", "Sign in")}
              </a>
            </div>
          </>
        )}
      </section>
    </main>
  )
}

function Document({ children }: { children: React.ReactNode }) {
  const data = Route.useLoaderData()
  const nonce = useRouter().options.ssr?.nonce
  const { locale = "en", catalog, build = "", publicPages } = data ?? {}
  return (
    <html data-flowplan-runtime="tanstack" lang={locale} suppressHydrationWarning>
      <head>
        {/* The build this page belongs to, and what the page does when its
            files are gone – an outdated stored copy (modules/platform/stale-copy.ts, #61). */}
        <meta name={BUILD_META} content={build} />
        {data?.publication && <meta name={PUBLICATION_META} content={data.publication} />}
        {publicPages && <meta name={PUBLIC_PAGES_META} content={publicPages} />}

        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: selfHealScript(build) }} />
        {/* Light or dark before the first paint (modules/appearance/theme.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* A reload on another place than the start page (#page=…,
              #settings/…): a placeholder instead of the server's start page
              until the app shows that place (modules/app-shell/route-pending.ts). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: ROUTE_PENDING_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: UUID_POLYFILL_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: ZOD_CONFIG_SCRIPT }} />
        {/* The Android app's own bars instead of the page's safe areas
              (modules/mobile/app-safe-areas.ts, #61). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: APP_BARS_SCRIPT }} />
        {/* The system's text size in the apps (modules/shared/app-text-scale.ts, #1570). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: APP_TEXT_SCALE_SCRIPT }} />
        {/* The catalogue of a language beyond German and English, before the
              app (modules/i18n/i18n-catalogs.ts) – only on such pages: the parts
              of this route, and where the code finds the parts it loads later
              (modules/i18n/catalog-parts-server.ts). */}
        {catalog && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: catalog.config }} />}
        {catalog?.scripts.map((src) => (
          <script key={src} nonce={nonce} src={src} />
        ))}
        {/* Keep the stylesheet after the scripts so it cannot block their execution. */}
        <link rel="stylesheet" href="/fonts.css" />
        <HeadContent />
        <link rel="preload" href="/fonts/instrument-sans-latin-standard-normal.woff2" as="font" type="font/woff2" crossOrigin="" />
        {/* The labels the style sheets draw (page break, callouts) in the
            page's language, from the translations (modules/documents/content-labels.ts). */}
        <style data-content-labels="" dangerouslySetInnerHTML={{ __html: contentLabelsCss(translate(locale)) }} />
        {data?.brandCss && <style data-branding="" dangerouslySetInnerHTML={{ __html: data.brandCss }} />}
      </head>
      <body
        ref={(element) => {
          if (element) element.ownerDocument.documentElement.dataset.flowplanReady = "1"
        }}
      >
        <LocaleProvider locale={locale}>
          <BrandProvider brand={data?.clientBrand ?? DEFAULT_CLIENT_BRAND}>
          {/* What the scripts above and the apps set on <html>, kept when React
              builds the page anew (#1543). */}
          <KeepHtmlAttributes />
          <NativeAppZoomLock />
          {/* Press feedback under a finger and ticks in the app (#777). */}
          <TouchFeedback />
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
        <Scripts />
      </body>
    </html>
  )
}
