// Legal notice and privacy policy under public pages and the sign-in page –
// only when the instance sets IMPRINT_URL or PRIVACY_URL – and, under
// published and shared pages and public forms, "Inhalt melden"
// (modules/publishing/content-reports.ts) when the instance allows reports. There, with
// the legal links, also a note that users wrote the content, not the
// operator (`userContent`, #819). `newTab`: from a page in a frame on
// another website (#1657) they open beside it.
import type { LegalLinks } from "@/modules/platform/legal-links";
import { translate, type Locale } from "@/modules/i18n/i18n";

export function LegalFooter({ links, locale, report, userContent = false, newTab = false }: { links: LegalLinks; locale: Locale; report?: string; userContent?: boolean; newTab?: boolean }) {
  if (!links.imprint && !links.privacy && !report) return null;
  const say = translate(locale);
  const legal = !!(links.imprint || links.privacy);
  const target = newTab ? "_blank" : undefined;
  return (
    <nav className="legal-footer" aria-label={say("Rechtliches", "Legal")}>
      {userContent && legal && (
        <span className="legal-footer-note basis-full text-center text-muted-foreground">{say("Inhalt von Nutzer:innen erstellt – der Betreiber ist nicht Verfasser.", "Content created by users – the operator is not its author.")}</span>
      )}
      {links.imprint && (
        <a href={links.imprint} target={target} rel="noopener" data-link-checked="">
          {say("Impressum", "Legal notice")}
        </a>
      )}
      {links.privacy && (
        <a href={links.privacy} target={target} rel="noopener" data-link-checked="">
          {say("Datenschutz", "Privacy")}
        </a>
      )}
      {report && (
        <a href={report} rel="nofollow" className="report-link" data-link-checked="">
          {say("Inhalt melden", "Report content")}
        </a>
      )}
    </nav>
  );
}
