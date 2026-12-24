// What the device does with the files of an encrypted folder once their names
// are decrypted (#1662): kind, order, filter and search, which the server
// does for other folders (modules/folders/folders.ts). Pure, for modules/encrypted-folders/ui/encrypted-folder.tsx.
import type { FolderLook } from "@/modules/folders/folder-client";
import type { EncryptedFolderFile } from "./e2ee-folders";
import type { MediaKind } from "@/modules/files/media-library";
import { isModelName } from "@/modules/files/model-formats";
import { typeByName } from "@/modules/files/webdav-mime";

// As files in encrypted documents: they are encrypted in one piece.
export const SECRET_FILE_MAX = 50 * 1024 * 1024;
// A ZIP is put together in the browser's memory.
export const SECRET_ZIP_MAX = 500 * 1024 * 1024;

export type SecretFile = Omit<EncryptedFolderFile, "cipher"> & {
  name: string;
  mime: string;
  kind: Exclude<MediaKind, "all">;
  // The name did not decrypt: made with a key this person does not hold.
  broken?: boolean;
};

const PLAIN = "application/octet-stream";
export const secretMime = (name: string, mime: string) => (mime && mime !== PLAIN ? mime.split(";")[0].trim().toLowerCase() : typeByName(name));
export function secretKind(name: string, mime: string): SecretFile["kind"] {
  const type = secretMime(name, mime);
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  return type.startsWith("model/") || isModelName(name) ? "model" : "other";
}
// Images a browser draws; an SVG only as a picture, never as a page.
export const drawable = (mime: string) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(mime);
export const TEXT_PREVIEW_MAX = 1024 * 1024;
export const readableText = (name: string, mime: string) => /^text\/(?!html)/.test(mime) || mime === "application/json" || /\.(txt|md|markdown|csv|tsv|log|json|ya?ml|toml|ini|xml|srt|vtt)$/i.test(name);

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export function arrangeFiles(files: readonly SecretFile[], { sort, dir, kind, person, query }: Pick<FolderLook, "sort" | "dir"> & { kind: MediaKind; person: string; query: string }, locale: string): SecretFile[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const byName = (a: SecretFile, b: SecretFile) => names.compare(a.name, b.name) || (a.id < b.id ? -1 : 1);
  const by = {
    name: () => 0,
    date: (a: SecretFile, b: SecretFile) => a.createdAt.localeCompare(b.createdAt),
    size: (a: SecretFile, b: SecretFile) => a.size - b.size,
    kind: (a: SecretFile, b: SecretFile) => a.kind.localeCompare(b.kind),
    person: (a: SecretFile, b: SecretFile) => names.compare(a.createdBy?.name ?? "", b.createdBy?.name ?? ""),
  } satisfies Record<FolderLook["sort"], (a: SecretFile, b: SecretFile) => number>;
  const sign = dir === "desc" ? -1 : 1;
  return files
    .filter((f) => (kind === "all" || f.kind === kind) && (!person || f.createdBy?.id === person) && words.every((w) => fold(f.name).includes(w)))
    .sort((a, b) => sign * (by[sort](a, b) || (sort === "name" ? byName(a, b) : 0)) || byName(a, b));
}
