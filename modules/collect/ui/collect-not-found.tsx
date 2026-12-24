"use client";
// Every address under /collect that takes no files (#1661): one text for
// all, so nobody learns which of them exist, or why one is closed.
// `data`: the operator's legal links, as src/server/collect.ts sends them.
import { z } from "zod";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { LegalFooter } from "@/modules/ui/ui/legal-footer";
import { CollectFrame } from "./collect-frame";
import { COLLECT_TEXT, COLLECT_TITLE } from "./styles";

const sent = z.object({ links: z.object({ imprint: z.string().optional(), privacy: z.string().optional() }) }).catch({ links: {} });

export function CollectNotFound({ data }: { data?: unknown }) {
  const t = useT();
  return (
    <CollectFrame footer={<LegalFooter links={sent.parse(data).links} locale={useLocale()} />}>
      <h1 className={COLLECT_TITLE}>{t("Hier kannst du gerade nichts schicken", "You can't send anything here right now")}</h1>
      <p className={COLLECT_TEXT}>{t("Dieser Link nimmt gerade keine Dateien an. Frag die Person, von der du ihn hast.", "This link doesn't take files right now. Ask the person who gave it to you.")}</p>
    </CollectFrame>
  );
}
