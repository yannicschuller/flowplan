// How much room a chart's labels need, without a browser to measure them:
// the database charts and the sprint chart draw into a fixed viewBox at
// 12 px. Rather too wide than too narrow (digits are drawn tabular). The
// monitoring's charts measure their labels in the page instead
// (modules/ui/ui/charts.tsx).
export function chartTextWidth(text: string, size = 12): number {
  let em = 0;
  for (const c of text) em += /[.,:;'’|!il\s]/.test(c) ? 0.32 : /[\d€$+−–-]/.test(c) ? 0.64 : /[MWmw%@…]/.test(c) ? 0.95 : /\p{Lu}/u.test(c) ? 0.72 : c > "\u2e80" ? 1.05 : 0.58;
  return Math.ceil(em * size);
}
export const widestText = (texts: string[], size = 12) => texts.reduce((w, text) => Math.max(w, chartTextWidth(text, size)), 0);

// The text cut to the room it has, with an ellipsis; at least two letters.
export function fitChartText(text: string, room: number, size = 12): string {
  if (chartTextWidth(text, size) <= room) return text;
  const letters = [...text];
  while (letters.length > 2 && chartTextWidth(`${letters.join("").trimEnd()}…`, size) > room) letters.pop();
  return `${letters.join("").trimEnd()}…`;
}

// The width of a column or line chart (#1813): as wide as its groups like it
// (`natural`), but no wider than the box it is in, so a long time series
// shows as a whole. Below `least` px per group it scrolls after all
// (columns nobody could tell apart). `frame`: the space beside the plot.
export function fittedWidth(room: number | undefined, natural: number, groups: number, least: number, frame: number): number {
  return !room || natural <= room ? natural : Math.max(room, Math.ceil(groups * least + frame));
}

// Of slots `slot` px wide, every how many one has space for a text of `size` px.
export const labelEvery = (slot: number, size: number) => Math.max(1, Math.ceil(size / slot));

// Which columns get a label: about as many as fit side by side, and none
// that repeats the one before it (two backups of one day).
export function shownLabels(labels: string[], every: number): number[] {
  const shown: number[] = [];
  for (let i = 0; i < labels.length; i += every) if (!shown.length || labels[shown[shown.length - 1]] !== labels[i]) shown.push(i);
  return shown;
}

// How a bar chart divides its width. `labels`: the groups' names, `values`:
// the numbers written behind the bars, `below`: those left of the bars below
// zero, `title`: an axis title left of the names. A narrow box (a phone, a
// small tile) is filled rather than scrolled: the names take a third of it
// at most, and the numbers are written only where every one of them fits.
export const BAR_WIDTH = 720;
export function barLayout(room: number | undefined, labels: string[], values: string[] = [], title = false, below: string[] = []) {
  const width = room && room < BAR_WIDTH ? Math.max(180, room) : BAR_WIDTH,
    narrow = width < 560,
    left = (narrow ? Math.min(100, width * 0.35, widestText(labels) + 12) : 165) + (title ? 14 : 0);
  // Beside the names, so that a number never covers one.
  const space = (texts: string[]) => (texts.length ? widestText(texts) + 12 : 0),
    beside = space(below),
    behind = space(values);
  const written = width - left - beside - behind >= 40,
    right = Math.max(written ? behind : 0, narrow ? 12 : 75),
    from = left + (written ? beside : 0);
  return { width, left: from, extent: width - from - right, label: left - 12 - (title ? 22 : 0), names: left - 10, written };
}
