import type { Metadata } from "next";
import { headers } from "next/headers";
import { ConnectApp, ConnectAppProblem } from "@/components/connect-app";
import { SecondFactorRequired, SignIn } from "@/components/sign-in-entry";
import { appUrl, sessionIdentityFromRequest } from "@/lib/auth";
import { authFrame } from "@/lib/auth-frame";
import { clientAddress } from "@/lib/client-address";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { readOnlyState } from "@/lib/instance-read-only";
import { loginOptions } from "@/lib/local-auth";
import { checkRequest, connectedAppsOn, requestFields } from "@/lib/oauth";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await brandedTitle((await serverT())("App verbinden", "Connect an app")),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}
// Where ChatGPT and other AI apps send people to connect Flowplan (#1862,
// lib/oauth.ts): signing in first, on this same address, then the consent.
// Only the browser's session counts, and nothing about the app is looked up
// before that. This page never redirects: whatever is wrong is said here.
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const frame = await authFrame();
  if (!(await connectedAppsOn())) return <ConnectAppProblem problem="off" {...frame} />;
  const head = await headers();
  const user = await sessionIdentityFromRequest(new Request(appUrl(), { headers: new Headers(head) }));
  if (!user) return <SignIn {...frame} {...await loginOptions(undefined, undefined, undefined, clientAddress(head))} notice="connect" />;
  if (user.twoFactorSetup) return <SecondFactorRequired name={user.name} {...frame} />;
  if (user.demo) return <ConnectAppProblem problem="demo" {...frame} />;
  if ((await readOnlyState()).readOnly) return <ConnectAppProblem problem="moving" {...frame} />;
  const raw = requestFields(await searchParams);
  const checked = await checkRequest(raw, user);
  if (!checked.ok) return <ConnectAppProblem problem={checked.problem} detail={checked.detail} {...frame} />;
  return <ConnectApp name={checked.client.name} host={checked.host} account={{ id: user.id, name: user.name, email: user.email }} request={raw as Record<string, string>} {...frame} />;
}
