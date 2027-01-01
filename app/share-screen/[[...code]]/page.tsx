import type { Metadata } from "next";
import { ShareScreen } from "@/components/displays/share-screen";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { serverT } from "@/lib/i18n-server";

// Sharing a laptop's screen to a room's display (#1477, lib/displays/share.ts):
// no account, no cookie. The code in the address is only filled in; the page
// uses it when the person goes on.
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Bildschirm teilen", "Share screen"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: { params: Promise<{ code?: string[] }> }) {
  // As typed ("7K4M 2QXP"): the address arrives encoded, a space as %20.
  const code = ((await params).code?.[0] ?? "").replace(/%[0-9a-f]{2}|[^a-z0-9]/gi, "").slice(0, 8);
  return <ShareScreen initial={code} footer={<PublicLegalFooter />} />;
}
