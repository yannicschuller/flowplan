import { fileUrls } from "./file-cells";
import { z } from "zod";
import type { Field, Row } from "@/modules/shared/record-types";
// Where a gallery card takes its picture from: nothing, the first image in
// the record's content, a files property, the record's cover (picture or
// colour), or "auto" (#982) – the record's cover picture, else the first
// image in its content, else the cover's colour.
export const GALLERY_COVERS = ["none", "document", "field", "record", "auto"] as const;
export const gallerySchema = z
  .object({
    cover: z.enum(GALLERY_COVERS),
    fieldId: z.string().max(500).optional(),
    fit: z.enum(["cover", "contain"]),
    size: z.enum(["small", "medium", "large"]),
  })
  .refine(
    (value) => value.cover !== "field" || !!value.fieldId,
    "Eine Bildeigenschaft auswählen.",
  );
export type GalleryConfig = z.infer<typeof gallerySchema>;
// A gallery view without a stored choice: the first image in the content.
// Views made before "auto" existed keep showing that.
export const defaultGallery: GalleryConfig = {
  cover: "document",
  fit: "cover",
  size: "medium",
};
// What a new gallery view starts with, stored with it (#982): the cover,
// else the first image in the content.
export const newGallery: GalleryConfig = { ...defaultGallery, cover: "auto" };

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

// The picture of a record's card – only an image the database may show
// (`authorizedImages`).
export function galleryImage(
  row: Row,
  config: GalleryConfig,
  fields: Field[],
  authorizedImages: ReadonlySet<string>,
): string | undefined {
  const authorized = <T>(url: T): url is T & string => typeof url === "string" && authorizedImages.has(url);
  if (config.cover === "auto") return [row.cover, row.preview?.image].find(authorized);
  const value =
    config.cover === "record"
      ? row.cover
      : config.cover === "document"
        ? row.preview?.image
        : config.cover === "field" &&
            fields.some(
              (field) => field.id === config.fieldId && field.type === "files",
            )
          ? row.cells[config.fieldId!]
          : undefined;
  // Files cells may hold several entries; the first authorized image wins.
  return (config.cover === "field" ? fileUrls(value) : [value]).find(authorized);
}

// The record's cover for "record" and "auto": a card without a picture
// shows its colour (modules/databases/ui/gallery-cover.tsx takes only a colour).
export function galleryColor(row: Row, config: GalleryConfig): string | undefined {
  return (config.cover === "record" || config.cover === "auto") && row.cover ? row.cover : undefined;
}

// Whether a gallery shows cover boxes at all: with "record" always (the
// records may get covers), otherwise only once a record has a picture or
// a cover colour to show.
export function galleryShowsCovers(rows: Row[], config: GalleryConfig, fields: Field[], authorizedImages: ReadonlySet<string>) {
  if (config.cover === "none") return false;
  if (config.cover === "record") return true;
  return rows.some((row) => galleryImage(row, config, fields, authorizedImages) || (config.cover === "auto" && HEX_COLOR.test(row.cover || "")));
}
