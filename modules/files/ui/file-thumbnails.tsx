// The images of a Files cell as thumbnails (#1311): in a table with
// "Zellen umbrechen" on (modules/screens/ui/database-view.tsx, and the published
// table in modules/publishing/ui/public-page.tsx), side by side and wrapping, each as
// big as modules/files/file-thumbnails.ts works out for the column (--file-thumb).
// Each one is a link to its file that opens the viewer of Files images
// (modules/databases/ui/file-image-viewer.tsx) with all of the cell's images to page
// through; other files stay chips. No client code of its own, so the
// published page renders it on the server (the markers therefore come from
// lib, not from the client module of the viewer).
import type { CSSProperties } from "react";
import { FILE_IMAGE_ATTRIBUTE, FILE_IMAGES_ATTRIBUTE } from "@/modules/files/file-image-group";
import { fileThumbSize, fileThumbsWidth, splitCellFiles, type CellFile } from "@/modules/files/file-thumbnails";

export function FileThumbnails({
  files,
  columnWidth,
  t,
  chip,
}: {
  files: CellFile[];
  // The column's width in px: the thumbnails' size follows it (fileThumbSize).
  columnWidth: number;
  t: (de: string, en: string) => string;
  // A file that is not an image (as the cell shows it without thumbnails).
  chip: (file: CellFile) => React.ReactNode;
}) {
  const { images, hidden, others, all } = splitCellFiles(files);
  const size = fileThumbSize(columnWidth);
  const style: CSSProperties & { "--file-thumb": string; "--file-thumbs-width": string } = {
    "--file-thumb": `${size}px`, "--file-thumbs-width": `${fileThumbsWidth(columnWidth)}px`,
  };
  if (!images.length) return <span className="file-cell">{others.map(chip)}</span>;
  return (
    <span
      className="file-thumbs"
      {...{ [FILE_IMAGES_ATTRIBUTE]: JSON.stringify(all) }}
      // --file-thumbs-width: the room of the column, for a table that sizes
      // its columns by their content (the published one).
      style={style}
    >
      {images.map((file) => (
        <a
          key={file.url}
          className="file-thumb"
          href={file.url}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={file.name}
          title={file.name}
          {...{ [FILE_IMAGE_ATTRIBUTE]: "" }}
        >
          {/* The file itself, as the cell's chips and the gallery covers
              show it (there are no smaller versions); fixed in size, so
              the row does not move while it loads. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={file.url} alt="" loading="lazy" decoding="async" width={size} height={size} />
        </a>
      ))}
      {hidden > 0 && (
        <span className="file-thumbs-more muted" title={t(`${hidden} weitere Bilder`, `${hidden} more images`)}>
          +{hidden}
        </span>
      )}
      {others.length > 0 && <span className="file-cell">{others.map(chip)}</span>}
    </span>
  );
}
