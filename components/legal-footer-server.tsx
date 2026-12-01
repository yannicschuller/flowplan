// The legal links for server-rendered public pages; with `report` (the
// page or form shown) also "Inhalt melden" (lib/content-reports.ts), on a
// custom domain to the instance's own address.
import { legalLinks } from "@/lib/legal-links";
import { requestLocale } from "@/lib/i18n-server";
import { reportHref, reportsEnabled, type ReportTargetInput } from "@/lib/content-reports";
import { LegalFooter } from "./legal-footer";

export async function PublicLegalFooter({ report, customHost }: { report?: ReportTargetInput; customHost?: string | null } = {}) {
  const href = report && (await reportsEnabled()) ? reportHref(report, !!customHost) : undefined;
  return <LegalFooter links={legalLinks()} locale={await requestLocale()} report={href} />;
}
