import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { RemotePage } from "@/components/displays/remote-page";
import { serverT } from "@/lib/i18n-server";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverT())("Fernbedienung der Präsentation", "Presentation remote"), robots: { index: false, follow: false } };
}

// The remote of a presentation on a display (#1479), opened on the phone
// with the QR code. The address gives nobody anything: only the presenter,
// signed in, is answered (app/api/displays).
export default async function RemotePresentationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (!(await currentUser())) redirect(`/api/auth/login?returnTo=${encodeURIComponent(`/remote/${id}`)}`);
  return <RemotePage id={id} />;
}
