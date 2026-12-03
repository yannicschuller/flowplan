// The attribution of a cover from the image library (#831): "Foto von
// <photographer> auf Pexels", both linked, small on the cover (shown on
// hover and focus, always on touch screens: app/globals.css). Without hooks,
// so the app (useT) and the public pages (serverT) render it alike.
import type { CoverCredit } from "@/lib/cover-credit";

export function CoverCreditLine({ credit, t, className = "" }: { credit: CoverCredit; t: (de: string, en: string) => string; className?: string }) {
  const link = { target: "_blank", rel: "noopener noreferrer nofollow" } as const;
  return (
    <p className={`cover-credit ${className}`.trim()}>
      {t("Foto von", "Photo by")}{" "}
      {credit.authorUrl ? (
        <a href={credit.authorUrl} {...link}>
          {credit.author}
        </a>
      ) : (
        credit.author
      )}{" "}
      {t("auf", "on||photo credit")}{" "}
      <a href={credit.sourceUrl || "https://www.pexels.com"} {...link}>
        Pexels
      </a>
    </p>
  );
}
