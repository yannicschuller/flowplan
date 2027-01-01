import type { Metadata } from "next";
import AccountLink from "@/components/account-link";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Konto reaktivieren", "Reactivate account")),
    referrer: "no-referrer",
  };
}
// The links of the e-mails about a dormant account (lib/dormant-accounts.ts):
// the reactivation link after a sign-in, and "Konto behalten" (keep=1)
// before a deletion. Opening the page changes nothing (mail scanners open
// links too) – its button does.
export default async function ReactivatePage({ searchParams }: { searchParams: Promise<{ token?: string; keep?: string }> }) {
  const params = await searchParams;
  return <AccountLink token={params.token || ""} keep={!!params.keep} {...await authFrame()} />;
}
