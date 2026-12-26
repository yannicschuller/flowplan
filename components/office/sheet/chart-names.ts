// What charts are called, on the screen, to screen readers and on paper.
import type { Foreign, Spec } from "./charts";
import type { ChartData } from "./chart-data";

type T = (de: string, en: string) => string;
export const kindName = (spec: Pick<Spec, "kind">, t: T): string =>
  ({
    column: t("Säulendiagramm", "Column chart"),
    bar: t("Balkendiagramm", "Bar chart"),
    line: t("Liniendiagramm", "Line chart"),
    area: t("Flächendiagramm", "Area chart"),
    pie: t("Kreisdiagramm", "Pie chart"),
    doughnut: t("Ringdiagramm", "Doughnut chart"),
    scatter: t("Punktdiagramm", "Scatter chart"),
    other: t("Diagramm", "Chart"),
  })[spec.kind];
export const foreignName = (what: Foreign | undefined, t: T): string =>
  ({
    "3d": t("3D-Diagramm", "3D chart"),
    stock: t("Kursdiagramm", "Stock chart"),
    radar: t("Netzdiagramm", "Radar chart"),
    surface: t("Oberflächendiagramm", "Surface chart"),
    bubble: t("Blasendiagramm", "Bubble chart"),
    combo: t("Verbunddiagramm", "Combo chart"),
    ofPie: t("Kreisdiagramm mit Auszug", "Pie of pie chart"),
    log: t("Diagramm mit logarithmischer Achse", "Chart with a logarithmic axis"),
    newer: t("Diagramm neuerer Art", "Chart of a newer kind"),
    unknown: t("Diagramm", "Chart"),
  })[what ?? "unknown"];
export const foreignText = (spec: Spec, t: T) => (spec.kind === "other" ? t(`${foreignName(spec.what, t)}: hier nicht zu sehen, bleibt in der Datei erhalten.`, `${foreignName(spec.what, t)}: not shown here, stays in the file.`) : "");
// "Column chart: Sales by region. North, South", for whoever does not see it.
export function describe(spec: Spec, data: ChartData, t: T): string {
  const title = data.title.trim(),
    names = data.series.map((one) => one.name).filter((name) => name && name !== title);
  const kind = spec.kind === "other" ? foreignName(spec.what, t) : kindName(spec, t);
  return `${kind}${title ? `: ${title}` : ""}${names.length ? `${title ? "." : ":"} ${names.slice(0, 8).join(", ")}${names.length > 8 ? " …" : ""}` : ""}`;
}
