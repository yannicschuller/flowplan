import type { Metadata } from "next";
import { serverT, requestLocale } from "@/lib/i18n-server";
import { HttpError } from "@/lib/auth";
import { withContentLocale } from "@/lib/content-locale";
import { customerTicket, ticketWorkspace } from "@/lib/service-desk";
import { brandHead } from "@/lib/publication-meta";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { PublicBrand } from "@/components/public-brand";
import TicketClient from "@/components/ticket-client";
export const dynamic = "force-dynamic";
// The link is private: no indexing, no referrer to other sites.
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Deine Anfrage", "Your request"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function TicketPage({ params }: { params: Promise<{ token: string }> }) {
  const t = await serverT();
  const locale = await requestLocale();
  const { token } = await params;
  try {
    const ticket = await withContentLocale(locale, async () => await customerTicket(token));
    return (
      <>
        <TicketClient token={token} initial={ticket} brand={await brandHead(await ticketWorkspace(token))} />
        <PublicLegalFooter />
      </>
    );
  } catch (e) {
    return (
      <>
      <main className="public-page">
        <PublicBrand brand={await brandHead()} />
        <h1>{t("Anfrage", "Request")}</h1>
        <p>
          {e instanceof HttpError && e.status === 404
            ? t(
                "Diese Anfrage gibt es nicht oder nicht mehr. Prüfe den Link aus deiner E-Mail.",
                "This request does not exist or no longer exists. Check the link from your e-mail.",
              )
            : t("Die Anfrage konnte nicht geladen werden. Lade die Seite neu.", "The request could not be loaded. Reload the page.")}
        </p>
      </main>
      <PublicLegalFooter />
      </>
    );
  }
}
