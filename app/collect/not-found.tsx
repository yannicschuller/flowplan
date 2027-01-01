import type { Metadata } from "next";
import { CollectFrame } from "@/components/collect-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { ThemeOnMount } from "@/components/theme-on-mount";
import { serverT } from "@/lib/i18n-server";

// Every address under /collect that takes no files (#1661): one text for
// all, so nobody learns which of them exist, or why one is closed.
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Hier kannst du gerade nichts schicken", "You can't send anything here right now"), robots: { index: false, follow: false } };
}

export default async function NotFound() {
  const t = await serverT();
  return (
    <CollectFrame footer={<PublicLegalFooter />}>
      <ThemeOnMount />
      <h1>{t("Hier kannst du gerade nichts schicken", "You can't send anything here right now")}</h1>
      <p>{t("Dieser Link nimmt gerade keine Dateien an. Frag die Person, von der du ihn hast.", "This link doesn't take files right now. Ask the person who gave it to you.")}</p>
    </CollectFrame>
  );
}
