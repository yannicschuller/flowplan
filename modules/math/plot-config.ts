// The stored form of a function graph block (data-function-plot,
// modules/document-model/function-plot-node.ts), without mathjs: the text
// menu and the editor's slash command create graphs, the graph itself
// (modules/math/function-plot.ts) and the read-only page read them.
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";

export type PlotArea = { from: string; to: string };
export type PlotFunction = { expr: string; color: string; d1?: boolean; d2?: boolean; points?: boolean; area?: PlotArea | null };
export type PlotView = { xMin: number; xMax: number; yMin: number; yMax: number };
// How a 3D graph is looked at: turned around z (yaw) and tilted (pitch), in degrees.
export type PlotCamera = { yaw: number; pitch: number; zoom: number };
export type PlotConfig = { functions: PlotFunction[]; view?: PlotView | null; camera?: PlotCamera | null };

export const PLOT_COLORS = ["#3b3fd8", "#e03131", "#2f9e44", "#f08c00", "#9c36b5", "#1098ad"];
export const MAX_FUNCTIONS = 6;

const expression = z.string();
const plotArea = z.object({ from: z.string(), to: z.string() });

export function parsePlot(value: string | null | undefined): PlotConfig {
  try {
    const data = JSON.parse(value || "{}");
    const functions: PlotFunction[] = [];
    if (Array.isArray(data.functions)) {
      for (const f of data.functions) {
        const expr = expression.safeParse(f?.expr);
        if (!expr.success) continue;
        const out: PlotFunction = {
          expr: expr.data.slice(0, 200),
          color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : PLOT_COLORS[functions.length % PLOT_COLORS.length],
        };
        // The analysis shown: only what is switched on is stored.
        if (f.d1 === true) out.d1 = true;
        if (f.d2 === true) out.d2 = true;
        if (f.points === true) out.points = true;
        const area = f.area ? plotArea.safeParse(f.area).data : undefined;
        if (area) out.area = { from: area.from.slice(0, 40), to: area.to.slice(0, 40) };
        functions.push(out);
        if (functions.length === MAX_FUNCTIONS) break;
      }
    }
    const v = data.view;
    const view =
      v && [v.xMin, v.xMax, v.yMin, v.yMax].every((n) => Number.isFinite(n)) && v.xMax > v.xMin && v.yMax > v.yMin
        ? { xMin: v.xMin, xMax: v.xMax, yMin: v.yMin, yMax: v.yMax }
        : null;
    const c = data.camera;
    const camera =
      c && [c.yaw, c.pitch, c.zoom].every((n) => Number.isFinite(n)) && c.zoom > 0.05 && c.zoom < 50
        ? { yaw: c.yaw, pitch: Math.max(-89, Math.min(89, c.pitch)), zoom: c.zoom }
        : null;
    return { functions, view, camera };
  } catch (error) {
    console.warn(`Function graph: the stored graph is not readable and shows empty: ${errorMessage(error)}`);
    return { functions: [] };
  }
}
export const plotJson = (config: PlotConfig) => JSON.stringify(config);

// A new graph of these functions, coloured in order.
export const newPlot = (expressions: string[]) =>
  plotJson({ functions: expressions.map((expr, i) => ({ expr, color: PLOT_COLORS[i % PLOT_COLORS.length] })) });
