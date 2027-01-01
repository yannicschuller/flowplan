import type { Metadata } from "next";
import MailOAuthReturn from "@/components/mail/oauth-return";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Mail-Anmeldung", "Mail sign-in")),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}
// Where Google or Microsoft send the browser back after "Mit … anmelden"
// for a mail account (docs/specs/mail.md, components/mail/oauth-popup.ts).
// The page itself reads nothing on the server: the browser hands code and
// state to the mail client's tab and closes the window. The code alone is
// useless – exchanging it needs the PKCE verifier only that tab has.
export default function MailOAuthPage() {
  return <MailOAuthReturn />;
}
