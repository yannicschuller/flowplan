// Legal notice and privacy policy under public pages and the sign-in page –
// only when the instance sets IMPRINT_URL or PRIVACY_URL – and, under
// published and shared pages and public forms, "Inhalt melden"
// (lib/content-reports.ts) when the instance allows reports.
import type { LegalLinks } from "@/lib/legal-links";
import { translate, type Locale } from "@/lib/i18n";

export function LegalFooter({ links, locale, report }: { links: LegalLinks; locale: Locale; report?: string }) {
  if (!links.imprint && !links.privacy && !report) return null;
  const say = translate(locale);
  return (
    <nav className="legal-footer" aria-label={say("Rechtliches", "Legal")}>
      {links.imprint && (
        <a href={links.imprint} rel="noopener">
          {say("Impressum", "Legal notice")}
        </a>
      )}
      {links.privacy && (
        <a href={links.privacy} rel="noopener">
          {say("Datenschutz", "Privacy")}
        </a>
      )}
      {report && (
        <a href={report} rel="nofollow" className="report-link">
          {say("Inhalt melden", "Report content")}
        </a>
      )}
    </nav>
  );
}
