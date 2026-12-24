// The type a file has by its name (#1663): a network drive sends none, or
// one its system made up. Only a claim, as a browser's: what is stored is
// checked against the content (modules/files/upload-safety.ts uploadMime, which also
// knows 3D and CAD files).
import { extensionOf } from "./file-kinds";
import { OFFICE_MIMES } from "@/modules/shared/office-formats";

const TYPES = new Map<string, string>([
  ...Object.entries(OFFICE_MIMES),
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["avif", "image/avif"],
  ["heic", "image/heic"],
  ["heif", "image/heif"],
  ["tif", "image/tiff"],
  ["tiff", "image/tiff"],
  ["bmp", "image/bmp"],
  ["mp4", "video/mp4"],
  ["m4v", "video/mp4"],
  ["webm", "video/webm"],
  ["mov", "video/quicktime"],
  ["mkv", "video/x-matroska"],
  ["avi", "video/x-msvideo"],
  ["mp3", "audio/mpeg"],
  ["m4a", "audio/mp4"],
  ["ogg", "audio/ogg"],
  ["opus", "audio/ogg"],
  ["wav", "audio/wav"],
  ["flac", "audio/flac"],
  ["txt", "text/plain"],
  ["log", "text/plain"],
  ["md", "text/markdown"],
  ["markdown", "text/markdown"],
  ["csv", "text/csv"],
  ["tsv", "text/tab-separated-values"],
  ["ics", "text/calendar"],
  ["json", "application/json"],
  ["rtf", "application/rtf"],
  ["zip", "application/zip"],
  ["gz", "application/gzip"],
  ["7z", "application/x-7z-compressed"],
  ["rar", "application/vnd.rar"],
  ["tar", "application/x-tar"],
  ["epub", "application/epub+zip"],
]);
export const typeByName = (name: string) => TYPES.get(extensionOf(name)) ?? "application/octet-stream";
