// Image thumbnails of a Files cell in a table with "Zellen umbrechen" on
// (#1311, view.wrapCells): the images of a cell side by side, wrapping, at
// a size that follows the column's width; other files stay chips. Pure, so
// it is tested without a browser (tests/file-thumbnails.test.ts); rendered
// by modules/files/ui/file-thumbnails.tsx.

// A thumbnail is at least this big (smaller tells nothing apart) and at most
// this big (a wide column shows more of them, not bigger ones).
export const FILE_THUMB_MIN = 48;
export const FILE_THUMB_MAX = 160;
// The gap between thumbnails (app/globals.css .file-thumbs).
export const FILE_THUMB_GAP = 6;
// A cell's horizontal padding and border (.data-table td: 12 px on each
// side and a 1 px border).
export const CELL_CHROME = 25;
// A column wider than this gains no more room in a cell (.data-table td's
// max-width is 350 px; the stored widths go up to 800).
const CELL_CONTENT_MAX = 800;
// At most this many thumbnails in a cell, then "+N": one cell must not make
// its row as tall as the screen. The viewer still pages through them all.
export const MAX_CELL_THUMBS = 12;

// The room for thumbnails in a cell of a column `columnWidth` px wide.
export const fileThumbsWidth = (columnWidth: number) =>
  Math.max(0, Math.min(CELL_CONTENT_MAX, Number.isFinite(columnWidth) ? columnWidth : 0) - CELL_CHROME);

// The edge of a (square) thumbnail in a column `columnWidth` px wide: two to
// four in a row, as big as fit, between FILE_THUMB_MIN and FILE_THUMB_MAX.
// A column too narrow for two shows one per row at the minimum size.
export function fileThumbSize(columnWidth: number) {
  const room = fileThumbsWidth(columnWidth);
  for (let perRow = 2; perRow <= 4; perRow++) {
    const size = Math.floor((room - FILE_THUMB_GAP * (perRow - 1)) / perRow);
    if (size <= FILE_THUMB_MAX) return Math.max(FILE_THUMB_MIN, size);
  }
  return FILE_THUMB_MAX;
}

export type CellFile = { url: string; name: string; image: boolean };
// A cell's files: the images shown as thumbnails (at most `limit`), the
// other files as chips, and how many images are left over.
export function splitCellFiles(files: CellFile[], limit = MAX_CELL_THUMBS) {
  const images = files.filter((f) => f.image);
  return {
    images: images.slice(0, limit),
    hidden: Math.max(0, images.length - limit),
    others: files.filter((f) => !f.image),
    // Every image, for the viewer (it pages through all of a record's).
    all: images.map((f) => ({ src: f.url, alt: f.name })),
  };
}
