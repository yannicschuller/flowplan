import { requestLocale } from "@/modules/auth/i18n-server"
import { currentUser } from "@/modules/auth/auth"
import { catalogHead } from "@/modules/i18n/catalog-parts-server"
import { headers } from "@/modules/platform/http-context"
import { PATH_HEADER } from "@/modules/i18n/catalog-parts-client"
import { runningBuild } from "@/modules/offline/offline-assets-server"
import { publicationToken } from "@/modules/publishing/custom-domain-routing"
import { publicPagesOrigin } from "@/modules/publishing/public-pages"
import { siteUrl } from "@/modules/publishing/seo"
import { translate, localeTag } from "@/modules/i18n/i18n"
import { DEFAULT_APP_NAME, requestBrand } from "@/modules/publishing/branding"
import { signInCss } from "@/modules/publishing/branding-css"

export async function loadDocument() {
  const head = await headers()
  const locale = await requestLocale()
  const t = translate(locale)
  // The host's branding (#1127): its app name, icons and logo for the head
  // and the client, the sign-in pages' accent and background.
  const brand = await requestBrand()
  const appName = brand?.appName || DEFAULT_APP_NAME
  return {
    locale,
    langTag: localeTag(locale).replace(/-(?:[A-Za-z]{4}-)?/, "_"),
    catalog: await catalogHead(locale, head.get(PATH_HEADER)),
    publication: publicationToken(head, head.get(PATH_HEADER)),
    build: runningBuild(),
    publicPages: publicPagesOrigin(),
    origin: siteUrl(),
    signedIn: await currentUser().then(Boolean, () => false),
    // An own app name (#1127) is the title; K-Note's keeps its line.
    title: appName !== DEFAULT_APP_NAME ? appName : t("K-Note — Dein Raum für Ideen", "K-Note — Room for your ideas"),
    appName,
    siteName: brand?.name || appName,
    icons: brand?.icons ?? null,
    brandCss: brand ? signInCss(brand) : "",
    clientBrand: { name: brand?.name || "", logo: brand?.logo || null, appName },
    description: t(
      "K-Note: Dokumente, Datenbanken, Whiteboards und Journal in einem Arbeitsbereich. Open Source, ohne Tracking.",
      "K-Note: documents, databases, whiteboards and a journal in one workspace. Open source, without tracking.",
    ),
  }
}
