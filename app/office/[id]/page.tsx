import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { OfficePage } from "@/components/office-page";
import { officeHash, officePageUrl } from "@/lib/office-edit";
import { officeServer } from "@/lib/office-server";
import { serverT } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverT())("Office-Editor", "Office editor"), robots: { index: false, follow: false } };
}

// An office file in the editor of the instance's office server (#1664). The
// address gives nobody anything: the page asks for the file as the signed-in
// person (POST /api/office/open, lib/office-sessions.ts). The only page whose
// policy lets the office server be framed and sent a form (proxy.ts).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (!(await currentUser())) redirect(`/api/auth/login?returnTo=${encodeURIComponent(officePageUrl(id))}`);
  // Without an office server: Flowplan's own editor, in the app.
  if (!(await officeServer())) redirect(`/${officeHash(id)}`);
  return <OfficePage id={id} />;
}
