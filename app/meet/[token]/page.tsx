import type { Metadata } from "next";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { GuestMeeting } from "@/components/scheduling/guest-meeting";

// A meeting's guest link (#953, lib/scheduling/guests.ts): no account, no
// cookie; the token is checked by /api/meet/guest/*.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Meeting", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <GuestMeeting token={token} footer={<PublicLegalFooter />} />;
}
