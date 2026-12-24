import { notFound } from "@tanstack/react-router"
import { translatorFor } from "@/modules/i18n/i18n-labels"
import { requestLocale } from "@/modules/auth/i18n-server"
import { cookies } from "@/modules/platform/http-context"
import { legalLinks } from "@/modules/platform/legal-links"
import { collectPage } from "@/modules/collect/collect-visits"
import { reportHref, reportsEnabled } from "@/modules/publishing/content-reports"
import { SHARE_COOKIE } from "@/modules/publishing/share-access"

// Sending files through a link (#1661, modules/collect/collect-visits.ts),
// without an account. A link that takes nothing – ended, paused, full, its
// folder gone, or never there – is the same 404, whatever the reason
// (CollectNotFound). The title is shown only once a password is given.
export async function loadCollect(token: string) {
  const [view, locale] = [await collectPage(token, (await cookies()).get(SHARE_COOKIE)?.value), await requestLocale()]
  const footer = { links: legalLinks(), locale }
  if (view.state === "closed") throw notFound({ data: { links: footer.links } })
  if (view.state === "password") {
    const t = translatorFor(locale)
    return { state: view.state, title: t("Dieser Link ist geschützt", "This link is protected"), footer }
  }
  const report = (await reportsEnabled()) ? reportHref({ collect: token }) : undefined
  return { state: view.state, title: view.page.title, page: view.page, footer: { ...footer, report, userContent: true } }
}
