import type { Metadata } from "next";
import { cookies } from "next/headers";
import LinkAccount from "@/components/link-account";
import { pendingLinkInfo } from "@/lib/oidc-link";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Konto verbinden", "Connect account")),
    referrer: "no-referrer",
  };
}
// A first SSO sign-in whose verified address belongs to an existing account
// (#101, lib/oidc-link.ts): the person proves that account to connect it.
export default async function LinkAccountPage() {
  const info = await pendingLinkInfo((await cookies()).get("flowplan_link")?.value);
  return <LinkAccount info={info} {...await authFrame()} />;
}
