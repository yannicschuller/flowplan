import type { Metadata } from "next";
import ResetPassword from "@/components/reset-password";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { authFrame } from "@/lib/auth-frame";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("Neues Passwort", "New password")),
    referrer: "no-referrer",
  };
}
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string; confirmed?: string }> }) {
  const params = await searchParams;
  return <ResetPassword token={params.token || ""} confirmed={!!params.confirmed} {...await authFrame()} />;
}
