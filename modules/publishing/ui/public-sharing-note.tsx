"use client";
// Who may share publicly (#819, modules/publishing/public-sharing.ts): the share dialogs
// ask once when opened and, when it is not allowed yet, say why and from
// when instead of letting the switch fail.
import { displayDate, displayDateTime } from "@/modules/shared/display-date";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import type { PublicSharingStatus } from "@/modules/publishing/public-sharing";
import { useT } from "@/modules/i18n/ui/i18n";

// null while unknown (and when the question fails: the server still checks).
export function usePublicSharing(active = true) {
  const { data } = usePanelQuery<PublicSharingStatus | null>(["public-sharing", active], async (signal) => {
    const response = await fetch("/api/public-sharing", { cache: "no-store", signal });
    return response.ok ? response.json() : null;
  }, active);
  return data ?? null;
}

export function PublicSharingNote({ status }: { status: PublicSharingStatus | null }) {
  const t = useT();
  if (!status || status.allowed) return null;
  let text: string;
  if (status.reason === "age") {
    const day = displayDate(new Date(status.until));
    text = t(
      `Öffentlich teilen kannst du ab dem ${day}: Auf dieser Instanz geht das erst ${status.days} Tage nach dem Erstellen des Kontos.`,
      `You can share publicly from ${day}: on this instance that is possible ${status.days} days after the account was created.`,
    );
  } else if (status.reason === "email")
    text = t("Bestätige zuerst deine E-Mail-Adresse – danach kannst du öffentlich teilen.", "Confirm your e-mail address first – then you can share publicly.");
  else {
    const time = displayDateTime(new Date(status.until));
    text = t(
      `Du hast heute schon ${status.daily} öffentliche Links oder Veröffentlichungen erstellt. Der nächste ist ab ${time} möglich.`,
      `You have already created ${status.daily} public links or publications today. The next one is possible from ${time}.`,
    );
  }
  return (
    <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45] public-sharing-note" role="note">
      {text}
    </p>
  );
}
