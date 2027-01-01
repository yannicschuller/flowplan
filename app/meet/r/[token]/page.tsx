import type { Metadata } from "next";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { InvitationAnswer } from "@/components/scheduling/invitation-answer";

// The answer link of an invitation by e-mail (#953, lib/scheduling/public.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Meeting", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvitationAnswer token={token} footer={<PublicLegalFooter />} />;
}
