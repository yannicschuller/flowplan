import type { Metadata } from "next";
import SerialUnsubscribe from "@/components/serial-unsubscribe";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Abmelden", "Unsubscribe")),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}
// The unsubscribe link of a serial mail (#1441, lib/serial-mail.ts):
// opening the page changes nothing (mail scanners open links too) – its
// button does.
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const params = await searchParams;
  return <SerialUnsubscribe token={params.token || ""} {...await authFrame()} />;
}
