// The pictures of a published page keep the room they will take: the server
// writes the stored size of each into the HTML, so the text below does not
// move as they arrive, also without JavaScript, and the blurred picture
// (data-thumb) the page shows until then (components/read-only-pictures.ts).
// Only of files the link serves: an address may be written in the document
// by hand. The picture's own size attributes stay as somebody set them.
import { all } from "./db";
import { backfillPlaceholder, PLACEHOLDER_TYPES } from "./image-placeholders";
import { changeImages } from "./lazy-html";
import { linkServesFile } from "./publication";

const SRC = /\ssrc="\/api\/share\/([\w-]+)\/files\/([0-9a-f-]{36})"/i;
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1];

export async function withPictureRoom(html: string, token: string): Promise<string> {
  const ids = new Set<string>();
  const fileOf = (tag: string) => {
    const src = SRC.exec(tag);
    return src?.[1] === token ? src[2].toLowerCase() : "";
  };
  changeImages(html, (tag) => {
    ids.add(fileOf(tag));
    return tag;
  });
  const wanted: string[] = [];
  for (const id of ids) if (id && (await linkServesFile(token, id))) wanted.push(id);
  if (!wanted.length) return html;
  const files = new Map<string, { width: number | null; height: number | null; thumbhash: string | null }>();
  for (let i = 0; i < wanted.length; i += 500) {
    const part = wanted.slice(i, i + 500);
    for (const file of await all<{ id: string; mime: string; width: number | null; height: number | null; thumbhash: string | null }>(
      `SELECT id,mime,width,height,thumbhash FROM files WHERE id IN (${part.map(() => "?").join(",")})`,
      ...part,
    )) {
      files.set(file.id, file);
      // Uploaded before sizes were kept: there for the next visit.
      if (file.thumbhash === null && PLACEHOLDER_TYPES.includes(file.mime)) void backfillPlaceholder(file.id);
    }
  }
  return changeImages(html, (tag) => {
    const file = files.get(fileOf(tag));
    // A cropped or turned picture has a box of its own (lib/image-view-dom.ts).
    if (!file?.width || !file.height || /\sdata-(crop|rotate|flip)=/i.test(tag)) return tag;
    const room = `${attribute(tag, "width") ? "" : `width:${file.width}px;`}aspect-ratio:auto ${file.width} / ${file.height}`;
    const style = attribute(tag, "style");
    const sized = style === undefined ? `<img style="${room}"${tag.slice(4)}` : tag.replace(/(\sstyle=")[^"]*"/i, (_all, start: string) => `${start}${room};${style}"`);
    return file.thumbhash ? `<img data-thumb="${file.thumbhash}"${sized.slice(4)}` : sized;
  });
}
