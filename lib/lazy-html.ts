// Pictures of stored document HTML load when they come near the screen, as
// in the editor (components/image-view-node.ts LAZY_IMAGE): shown as it is
// (components/document-preview.tsx, components/read-only-document.tsx), it
// would fetch every picture at once.
// Whole tags are matched, quoted values included, so an "<img" inside an
// attribute's text is never touched.
const TAG = /<[a-z][^\s>/]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** The HTML with every <img> tag as `change` gives it back. */
export const changeImages = (html: string, change: (tag: string) => string) => (html.includes("<img") ? html.replace(TAG, (tag) => (/^<img[\s/>]/i.test(tag) ? change(tag) : tag)) : html);
export const lazyImages = (html: string) => changeImages(html, (tag) => `<img loading="lazy" decoding="async"${tag.slice(4)}`);
