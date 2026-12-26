// A presentation in other formats: a page per slide for a PDF, and pictures.
import type { Picture } from "./codec";
import type { Deck } from "./model";
import type { OfficeFormats } from "../types";

// The deck of this moment, and what its pictures are shown from.
export type Source = { deck: Deck; emu: number; fonts: { family: string; src: string; weight?: number; italic?: boolean }[]; picture: (key: string) => string | undefined };

export const slidesFormats = (source: () => Source): OfficeFormats => ({
  pdf: async (name) => {
    const now = source();
    return { print: await (await import("./pictures")).printSlides(now, name) };
  },
  png: async () => {
    const now = source();
    return await (await import("./pictures")).slidePictures(now);
  },
});

// Pictures as data: addresses: what is printed or drawn apart from this page
// cannot reach its blobs.
export function pictureUrls(media: Map<string, string>, added: Map<string, Picture>) {
  const made = new Map<string, string>();
  return (key: string): string | undefined => {
    const own = made.get(key) ?? media.get(key),
      picture = own ? undefined : added.get(key);
    if (!picture) return own;
    let text = "";
    for (let at = 0; at < picture.data.length; at += 0x8000) text += String.fromCharCode(...picture.data.subarray(at, at + 0x8000));
    const url = `data:${picture.type};base64,${btoa(text)}`;
    made.set(key, url);
    return url;
  };
}
