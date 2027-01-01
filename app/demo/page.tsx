import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { demoEnabled } from "@/lib/demo";
import { serverT } from "@/lib/i18n-server";
import { brandedTitle } from "@/lib/branding";
import { DemoStart } from "@/components/demo-start";
import { authFrame } from "@/lib/auth-frame";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: await brandedTitle((await serverT())("Demo", "Demo")) };
}
// Starts a demo account (administration → public demo); the account is
// created by a request from this page.
export default async function DemoPage() {
  if (await currentUser()) redirect("/");
  if (!(await demoEnabled())) redirect("/login");
  return <DemoStart {...await authFrame()} />;
}
