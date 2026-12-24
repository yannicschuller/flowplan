// The legal links for server-rendered public pages; with `report` (the
// page or form shown) also "Inhalt melden" (modules/publishing/content-reports.ts), on a
// custom domain to the instance's address for public pages; with
// `userContent` (published and shared pages, public forms) the note that
// users wrote the content (#819).
import { legalLinks } from "@/modules/platform/legal-links";
import { requestLocale } from "@/modules/auth/i18n-server";
import { reportHref, reportsEnabled, type ReportTargetInput } from "@/modules/publishing/content-reports";
import { LegalFooter } from "@/modules/ui/ui/legal-footer";

export async function PublicLegalFooter({ report, customHost, userContent = false, newTab = false }: { report?: ReportTargetInput; customHost?: string | null; userContent?: boolean; newTab?: boolean } = {}) {
  const href = report && (await reportsEnabled()) ? reportHref(report, !!customHost) : undefined;
  return <LegalFooter links={legalLinks()} locale={await requestLocale()} report={href} userContent={userContent} newTab={newTab} />;
}
