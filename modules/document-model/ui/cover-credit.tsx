// The attribution of a cover from the image library (#831, #1128): "Foto
// von <photographer> auf Pexels", "Bild von <uploader> auf Pixabay" or, for
// Openverse, the title, creator and licence (modules/ui/cover-credit.ts), linked,
// small on the cover (shown on hover and focus, always on touch screens:
// app/globals.css). Without hooks, so the app (useT) and the public pages
// (serverT) render it alike.
import { creditPieces, type CoverCredit } from "@/modules/ui/cover-credit";

export function CoverCreditLine({ credit, t, className = "" }: { credit: CoverCredit; t: (de: string, en: string) => string; className?: string }) {
  const link = { target: "_blank", rel: "noopener noreferrer nofollow" } as const;
  return (
    <p className={`cover-credit ${className}`.trim()}>
      {creditPieces(credit, t).map((piece, index) =>
        piece.href ? (
          <a key={index} href={piece.href} {...link}>
            {piece.text}
          </a>
        ) : (
          <span key={index}>{piece.text}</span>
        ),
      )}
    </p>
  );
}
