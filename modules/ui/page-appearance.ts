import { parseLibraryIcon } from "@/modules/ui/icon-library";
import { z } from "zod";
import type { CoverCredit } from "@/modules/ui/cover-credit-types";
export const imageMimes = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
] as const;
export const imageAccept = imageMimes.join(",");
// An image of the page; a cover may carry its view (#804, modules/shared/image-view.ts)
// as the fragment: "/api/files/<id>#crop=…&rotate=90&flip=h".
export const imageFileId = (url: string) =>
  /^\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(?:crop=[\d.,]+|rotate=\d+|flip=[hv]+)(?:&(?:crop=[\d.,]+|rotate=\d+|flip=[hv]+))*)?$/i.exec(
    url,
  )?.[1];
export const coverSchema = z
  .string()
  .max(160)
  .refine(
    (value) =>
      value === "" || /^#[0-9a-f]{6}$/i.test(value) || !!imageFileId(value),
    "Ungültiges Cover.",
  );
// Page icons are an emoji, a legacy icon name or an image uploaded to the page.
export const pageIconSchema = z
  .string()
  .max(100)
  .refine(
    (value) =>
      !value.includes("://") &&
      (!value.startsWith("/") || !!imageFileId(value)) &&
      (!value.startsWith("icon:") || !!parseLibraryIcon(value)),
    "Ungültiges Seitensymbol.",
  );
export const iconSizeSchema = z.enum(["", "small", "medium", "large"]);
// Size of the large icon above the page title.
export const iconPixels = { "": 43, small: 30, medium: 43, large: 64 } as const;
export const appearanceSchema = z.object({
  cover: coverSchema,
  coverPosition: z.number().finite().min(0).max(100),
});
export type PageAppearance = z.infer<typeof appearanceSchema>;
// credit: who made a picture from the image library (#831, modules/ui/cover-credit.ts).
export type PageImage = { id: string; url: string; name: string; credit?: CoverCredit };
export function pageAppearance(page: {
  cover: string;
  cover_position?: number;
}): PageAppearance {
  return { cover: page.cover, coverPosition: page.cover_position ?? 50 };
}
