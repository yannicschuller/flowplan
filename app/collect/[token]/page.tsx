import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CollectClient } from "@/components/collect-client";
import { CollectFrame } from "@/components/collect-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { SharePasswordForm } from "@/components/share-password-form";
import { SHARE_COOKIE } from "@/lib/share-access";
import { collectPage } from "@/lib/collect-visits";
import { serverT } from "@/lib/i18n-server";

// Sending files through a link (#1661, lib/collect-visits.ts), without an
// account. A link that takes nothing – ended, paused, full, its folder gone,
// or never there – is app/collect/not-found.tsx, whatever the reason. The
// title is shown only once a password is given.
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };
const viewOf = async (params: Props["params"]) => {
  const { token } = await params;
  return { token, view: await collectPage(token, (await cookies()).get(SHARE_COOKIE)?.value) };
};
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { view } = await viewOf(params);
  const t = await serverT();
  // Closed: app/collect/not-found.tsx has its own.
  return { title: view.state === "open" ? view.page.title : t("Dieser Link ist geschützt", "This link is protected"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: Props) {
  const { token, view } = await viewOf(params);
  if (view.state === "closed") notFound();
  const t = await serverT();
  if (view.state === "password")
    return (
      <CollectFrame footer={<PublicLegalFooter />}>
        <h1>{t("Dieser Link ist geschützt", "This link is protected")}</h1>
        <p>{t("Gib das Passwort ein, das du mit dem Link bekommen hast.", "Enter the password you got with the link.")}</p>
        <SharePasswordForm token={token} base="collect" />
      </CollectFrame>
    );
  return (
    <CollectFrame footer={<PublicLegalFooter report={{ collect: token }} userContent />}>
      <CollectClient token={token} page={view.page} />
    </CollectFrame>
  );
}
