"use client";
// A stored file as a small picture (#1658, from the media library): the
// image, a PDF's first page, else an icon of its kind; and the attributes
// that make a click on its link open the viewer of its kind (PDF, 3D, HTML,
// spreadsheet, Office, images). Used by the media library and folders.
import { Blueprint, Cube, File as FileIcon, FileAudio, FileCsv, FileDoc, FileHtml, FilePdf, FilePpt, FileVideo, FileXls, type IconWeight } from "@phosphor-icons/react";
import { isDrawingFormat, isModelName, modelFormatOf } from "@/modules/files/model-formats";
import { isHtmlName } from "@/modules/files/html-files";
import { isSheetName, sheetKindOf } from "@/modules/files/sheet-files";
import { isOfficeName, isPresentationKind, officeKindOf } from "@/modules/files/office-files";
import type { MediaItem } from "@/modules/files/media-library";
import { PdfThumbnail } from "@/modules/ui/ui/pdf-loader";

export type ThumbFile = Pick<MediaItem, "name" | "url" | "kind">;

export { fileViewerProps } from "@/modules/files/file-viewer-props";

// `size`: the icons' size. `compact`: icons only for PDFs too (a list's rows).
export function FileThumb({ file, size = 36, compact = false }: { file: ThumbFile; size?: number; compact?: boolean }) {
  const weight: IconWeight = "duotone";
  if (file.kind === "image")
    return <img src={file.url} alt="" loading="lazy" decoding="async" />;
  if (file.kind === "video") return <FileVideo size={size} aria-hidden />;
  if (file.kind === "audio") return <FileAudio size={size} aria-hidden />;
  if (file.kind === "pdf") return compact ? <FilePdf size={size} weight={weight} aria-hidden /> : <PdfThumbnail src={file.url} width={180} />;
  if (isDrawingFormat(modelFormatOf(file.name))) return <Blueprint size={size} weight={weight} aria-hidden />;
  if (file.kind === "model" || isModelName(file.name)) return <Cube size={size} weight={weight} aria-hidden />;
  if (isHtmlName(file.name)) return <FileHtml size={size} weight={weight} aria-hidden />;
  if (isSheetName(file.name)) return sheetKindOf(file.name) === "csv" ? <FileCsv size={size} weight={weight} aria-hidden /> : <FileXls size={size} weight={weight} aria-hidden />;
  if (isOfficeName(file.name)) return isPresentationKind(officeKindOf(file.name)) ? <FilePpt size={size} weight={weight} aria-hidden /> : <FileDoc size={size} weight={weight} aria-hidden />;
  return <FileIcon size={size} aria-hidden />;
}
