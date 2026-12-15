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

export async function loadDocument() {
  const head = await headers()
  const locale = await requestLocale()
  const t = translate(locale)
  return {
    locale,
    langTag: localeTag(locale).replace(/-(?:[A-Za-z]{4}-)?/, "_"),
    catalog: await catalogHead(locale, head.get(PATH_HEADER)),
    publication: publicationToken(head, head.get(PATH_HEADER)),
    build: runningBuild(),
    publicPages: publicPagesOrigin(),
    origin: siteUrl(),
    signedIn: await currentUser().then(Boolean, () => false),
    title: t("K-Note — Dein Raum für Ideen", "K-Note — Room for your ideas"),
    description: t(
      "K-Note: Dokumente, Datenbanken, Whiteboards und Journal in einem Arbeitsbereich. Open Source, ohne Tracking.",
      "K-Note: documents, databases, whiteboards and a journal in one workspace. Open source, without tracking.",
    ),
  }
}
