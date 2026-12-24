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

// Which columns get a label: about as many as fit side by side, and none
// that repeats the one before it (two backups of one day).
export function shownLabels(labels: string[], every: number): number[] {
  const shown: number[] = [];
  for (let i = 0; i < labels.length; i += every) if (!shown.length || labels[shown[shown.length - 1]] !== labels[i]) shown.push(i);
  return shown;
}
