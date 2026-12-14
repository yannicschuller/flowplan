import type { Metadata } from "next";
import { legalLinks } from "@/lib/legal-links";
import { sourceUrl } from "@/lib/about";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import Login from "@/components/login";
import { loginOptions } from "@/lib/local-auth";
import { instanceSettings } from "@/lib/instance-settings";
import { serverT } from "@/lib/i18n-server";
import { requestBrand } from "@/lib/branding";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  // The host's or the instance's own app name (#1127).
  const app = (await requestBrand())?.appName || "Flowplan";
  return {
    title: t(`Anmelden · ${app}`, `Sign in · ${app}`),
    description: t("Melde dich bei Flowplan an – mit Passkey, Passwort oder Single Sign-on.", "Sign in to Flowplan – with a passkey, password or single sign-on."),
    alternates: { canonical: "/login" },
    robots: { index: true, follow: true },
  };
}
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ authError?: string }>;
}) {
  if (await currentUser()) redirect("/");
  return (
    <Login
        legal={legalLinks()}
      {...await loginOptions()}
      error={(await searchParams).authError}
      instanceName={(await instanceSettings()).name}
      sourceUrl={sourceUrl()}
    />
  );
}
