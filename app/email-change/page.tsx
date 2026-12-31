import type { Metadata } from "next";
import EmailChangeLink from "@/components/email-change-link";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("E-Mail-Adresse ändern", "Change e-mail address")),
    referrer: "no-referrer",
  };
}
// The links of a change of the e-mail address (#405, lib/email-change.ts):
// opening the page changes nothing (mail scanners open links too) – its
// button does.
export default async function EmailChangePage({ searchParams }: { searchParams: Promise<{ token?: string; cancel?: string }> }) {
  const params = await searchParams;
  return <EmailChangeLink token={params.token || ""} cancel={!!params.cancel} {...await authFrame()} />;
}
