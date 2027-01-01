import type { Metadata } from "next";
import WelcomePassword from "@/components/welcome-password";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { welcomeAccount } from "@/lib/account-create";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Passwort festlegen", "Set your password")),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}
// The link of an account an administrator created (#433,
// lib/account-create.ts): the token is only looked at here; setting the
// password uses it up and signs the person in.
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const account = await welcomeAccount(token);
  return <WelcomePassword token={account ? token : ""} account={account} {...await authFrame()} />;
}
