"use client";
// Who may share publicly (#819, lib/public-sharing.ts): the share dialogs
// ask once when opened and, when it is not allowed yet, say why and from
// when instead of letting the switch fail.
import { clockOptions } from "@/lib/clock";
import { useEffect, useState } from "react";
import type { PublicSharingStatus } from "@/lib/public-sharing";
import { localeTag } from "@/lib/i18n";
import { useLocale, useT } from "./i18n";

// null while unknown (and when the question fails: the server still checks).
export function usePublicSharing(active = true) {
  const [status, setStatus] = useState<PublicSharingStatus | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    fetch("/api/public-sharing", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<PublicSharingStatus>) : null))
      .then((s) => live && setStatus(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [active]);
  return status;
}

export function PublicSharingNote({ status }: { status: PublicSharingStatus | null }) {
  const t = useT();
  const locale = useLocale();
  if (!status || status.allowed) return null;
  const tag = localeTag(locale);
  let text: string;
  if (status.reason === "age") {
    const day = new Date(status.until).toLocaleDateString(tag, { day: "numeric", month: "long", year: "numeric" });
    text = t(
      `Öffentlich teilen kannst du ab dem ${day}: Auf dieser Instanz geht das erst ${status.days} Tage nach dem Erstellen des Kontos.`,
      `You can share publicly from ${day}: on this instance that is possible ${status.days} days after the account was created.`,
    );
  } else if (status.reason === "email")
    text = t("Bestätige zuerst deine E-Mail-Adresse – danach kannst du öffentlich teilen.", "Confirm your e-mail address first – then you can share publicly.");
  else {
    const time = new Date(status.until).toLocaleString(tag, clockOptions({ day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }));
    text = t(
      `Du hast heute schon ${status.daily} öffentliche Links oder Veröffentlichungen erstellt. Der nächste ist ab ${time} möglich.`,
      `You have already created ${status.daily} public links or publications today. The next one is possible from ${time}.`,
    );
  }
  return (
    <p className="sh-publish-reason public-sharing-note" role="note">
      {text}
    </p>
  );
}
