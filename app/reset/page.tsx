import type { Metadata } from "next";
import ResetPassword from "@/components/reset-password";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
import { loginOptions, resetLinkWorks } from "@/lib/local-auth";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Neues Passwort", "New password")),
    referrer: "no-referrer",
  };
}
// The token is only looked at here; setting the password uses it up.
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; confirmed?: string }> }) {
  const params = await searchParams;
  const token = await resetLinkWorks(params.token) ? params.token! : "";
  const { localLogin, mail } = await loginOptions();
  return <ResetPassword token={token} confirmed={!!params.confirmed} newLink={localLogin && mail} {...await authFrame()} />;
}
