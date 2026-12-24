// "Inhalt melden" (modules/publishing/content-reports.ts): the form a visitor reaches from
// the link under a published or shared page or a public form. The page it
// is about comes from the address (share, page, row, form or collect) and is shown,
// not editable. Without the instance setting, or for an address that is
// not public, the page does not exist (404). No cookies, no tracking.
import { translatorFor } from "@/modules/i18n/i18n-labels"
import { notFound } from "@tanstack/react-router"
import { requestLocale } from "@/modules/auth/i18n-server"
import { resolveReportTarget } from "@/modules/publishing/content-reports"
import { instanceSettings } from "@/modules/instance/instance-settings"
import { legalLinks } from "@/modules/platform/legal-links"
import { getRequest } from "@tanstack/react-start/server"
export async function loadReport() {
  const settings = await instanceSettings()
  if (!settings.contentReports) throw notFound()
  const search = new URL(getRequest().url).searchParams
  const single = (key: string) => (search.getAll(key).length === 1 ? search.get(key)! : undefined)
  const locale = await requestLocale()
  const t = translatorFor(locale)
  const base = { footer: { links: legalLinks(), locale }, title: t("Inhalt melden", "Report content") }
  const done = single("done")
  if (done) {
    if (!/^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(done)) throw notFound()
    return { ...base, done, mailed: single("mailed") === "1" }
  }
  const target = { share: single("share"), page: single("page"), row: single("row"), form: single("form"), collect: single("collect") }
  const q = { error: single("error") }
  let resolved
  try {
    resolved = await resolveReportTarget(target)
  } catch {
    throw notFound()
  }
  const error =
    q.error === "limit"
      ? t("Zu viele Meldungen in kurzer Zeit. Bitte versuche es später noch einmal.", "Too many reports in a short time. Please try again later.")
      : q.error
        ? t(
            "Die Meldung wurde nicht gesendet. Bitte prüfe deine Angaben: Grund, Beschreibung, Name und E-Mail-Adresse (außer beim Grund Missbrauchsdarstellung) und die Bestätigung.",
            "The report was not sent. Please check what you entered: reason, description, name and e-mail address (except for the reason abuse material) and the confirmation.",
          )
        : ""

  return { ...base, instance: settings.name || "K-Note", contact: settings.contentReportsContact, url: resolved.url, target, error }
}
