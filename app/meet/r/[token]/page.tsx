import type { Metadata } from "next";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { InvitationAnswer } from "@/components/scheduling/invitation-answer";
import { serverT } from "@/lib/i18n-server";

// The answer link of an invitation by e-mail (#953, lib/scheduling/public.ts).
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Einladung", "Invitation"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvitationAnswer token={token} footer={<PublicLegalFooter />} />;
}
