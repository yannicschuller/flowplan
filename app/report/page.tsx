// "Inhalt melden" (lib/content-reports.ts): the form a visitor reaches from
// the link under a published or shared page or a public form. The page it
// is about comes from the address (share, page, row, form or collect) and is shown,
// not editable. Without the instance setting, or for an address that is
// not public, the page does not exist (404). No cookies, no tracking.
import { notFound } from "next/navigation";
import { serverT } from "@/lib/i18n-server";
import { reportsEnabled, resolveReportTarget } from "@/lib/content-reports";
import { instanceSettings } from "@/lib/instance-settings";
import { ReportDone, ReportForm } from "@/components/report-form";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { PublicBrand } from "@/components/public-brand";
import { brandHead } from "@/lib/publication-meta";
export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await serverT();
  return { title: t("Inhalt melden", "Report content"), robots: { index: false, follow: false }, referrer: "no-referrer" as const };
}

type Query = { share?: string; page?: string; row?: string; form?: string; collect?: string; done?: string; mailed?: string; error?: string };
const one = (value: unknown) => (typeof value === "string" ? value : undefined);

export default async function ReportPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!(await reportsEnabled())) notFound();
  const q = await searchParams;
  const t = await serverT();
  const settings = await instanceSettings();
  const instance = settings.name || "Flowplan";
  const header = <PublicBrand brand={await brandHead()} place={t("Inhalt melden", "Report content")} />;
  // After the plain form (without JavaScript): the confirmation.
  const done = one(q.done);
  if (done) {
    if (!/^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(done)) notFound();
    return (
      <>
        <main className="public-page report-page">
          {header}
          <ReportDone reference={done} mailed={q.mailed === "1"} />
        </main>
        <PublicLegalFooter />
      </>
    );
  }
  const target = { share: one(q.share), page: one(q.page), row: one(q.row), form: one(q.form), collect: one(q.collect) };
  let resolved;
  try {
    resolved = await resolveReportTarget(target);
  } catch {
    notFound();
  }
  const error =
    q.error === "limit"
      ? t("Zu viele Meldungen in kurzer Zeit. Bitte versuche es später noch einmal.", "Too many reports in a short time. Please try again later.")
      : q.error
        ? t("Die Meldung wurde nicht gesendet. Bitte prüfe deine Angaben: Grund, Beschreibung, Name und E-Mail-Adresse (außer beim Grund Missbrauchsdarstellung) und die Bestätigung.", "The report was not sent. Please check what you entered: reason, description, name and e-mail address (except for the reason abuse material) and the confirmation.")
        : "";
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
        <div className="report-target">
          <span className="muted small">{t("Gemeldete Seite", "Reported page")}</span>
          <a href={resolved.url} className="report-url">
            {resolved.url}
          </a>
        </div>
        <ReportForm target={Object.fromEntries(Object.entries(target).filter(([, v]) => v))} url={resolved.url} error={error} />
        <p className="muted small report-privacy">
          {t(
            "Deine IP-Adresse wird nicht gespeichert, es werden keine Cookies gesetzt. Name und E-Mail-Adresse werden gelöscht, sobald über die Meldung entschieden ist.",
            "Your IP address is not stored and no cookies are set. Name and e-mail address are deleted as soon as the report is decided.",
          )}
          {settings.contentReportsContact && ` ${t(`Kontakt: ${settings.contentReportsContact}`, `Contact: ${settings.contentReportsContact}`)}`}
        </p>
      </main>
      <PublicLegalFooter />
    </>
  );
}
