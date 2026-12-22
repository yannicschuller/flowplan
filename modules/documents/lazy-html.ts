// Pictures of stored document HTML load when they come near the screen, as
// in the editor (modules/documents/ui/image-view-node.ts LAZY_IMAGE): shown as it is
// (modules/documents/ui/document-preview.tsx), it would fetch every picture at once.
// Whole tags are matched, quoted values included, so an "<img" inside an
// attribute's text is never touched.
const TAG = /<[a-z][^\s>/]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
export const lazyImages = (html: string) => (html.includes("<img") ? html.replace(TAG, (tag) => (/^<img[\s/>]/i.test(tag) ? `<img loading="lazy" decoding="async"${tag.slice(4)}` : tag)) : html);
