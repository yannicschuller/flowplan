import { useT } from "@/modules/i18n/ui/i18n"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { ReportDone, ReportForm } from "@/modules/publishing/ui/report-form"
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loadReport } from "../server/report"
const readData = createServerOnlyFn(loadReport)
export const Route = createFileRoute("/report")({
  loader: () => readData(),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }, { name: "referrer", content: "no-referrer" }] }),
  component: Page,
})

function Page() {
  const t = useT()
  const data = Route.useLoaderData()
  const { footer } = data
  const header = (
    <a href="/" className="public-brand flex items-center gap-fixed-8 [font-weight:700]">
      K-Note <span className="muted">/ {t("Inhalt melden", "Report content")}</span>
    </a>
  )

  if ("done" in data)
    return (
      <>
        <main className="public-page report-page">
          {header}
          <ReportDone reference={data.done} mailed={data.mailed} />
        </main>
        <LegalFooter {...footer} />
      </>
    )
  const { instance, contact, url, target, error } = data
  return (
    <>
      <main className="public-page report-page">
        {header}
        <h1>{t("Inhalt melden", "Report content")}</h1>
        <p>
          {t(
            `Hier meldest du Inhalte, die du für rechtswidrig hältst oder die gegen die Regeln von ${instance} verstoßen. Die Administration prüft jede Meldung und entscheidet, ob der Inhalt öffentlich bleibt.`,
            `Here you report content that you believe is illegal or breaks the rules of ${instance}. The administration reviews every report and decides whether the content stays public.`,
          )}
        </p>
        <div className="report-target [display:grid] gap-fixed-4 m-[theme(--spacing-fixed-22)_0] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [background:var(--surface)]">
          <span className="muted small">{t("Gemeldete Seite", "Reported page")}</span>
          <a href={url} className="report-url">
            {url}
          </a>
        </div>
        <ReportForm target={Object.fromEntries(Object.entries(target).filter(([, v]) => v))} url={url} error={error} />
        <p className="muted small report-privacy">
          {t(
            "Deine IP-Adresse wird nicht gespeichert, es werden keine Cookies gesetzt. Name und E-Mail-Adresse werden gelöscht, sobald über die Meldung entschieden ist.",
            "Your IP address is not stored and no cookies are set. Name and e-mail address are deleted as soon as the report is decided.",
          )}
          {contact && ` ${t(`Kontakt: ${contact}`, `Contact: ${contact}`)}`}
        </p>
      </main>
      <LegalFooter {...footer} />
    </>
  )
}
