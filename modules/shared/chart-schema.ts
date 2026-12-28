import { z } from "zod";
import { MAX_FLOW_UNIT } from "./flow-unit";

// Further values next to the main one (e.g. costs beside revenue): each
// becomes a series. Not combined with seriesField. Also in a dashboard's
// chart tile (modules/document-model/dashboard-schema.ts, #1812).
export const chartMeasuresSchema = z
  .array(
    z.object({
      field: z.string().min(1).max(500),
      aggregate: z.enum(["sum", "average", "min", "max"]),
    }),
  )
  .max(4);

export const chartSchema = z.object({
  kind: z.enum(["bar", "horizontal", "line", "donut", "flow"]),
  xField: z.string().min(1).max(500).optional(),
  yField: z.string().min(1).max(500).optional(),
  aggregate: z.enum(["count", "sum", "average", "min", "max"]),
  dateBucket: z.enum(["day", "week", "month", "year"]),
  order: z.enum(["label_asc", "label_desc", "value_asc", "value_desc"]),
  includeEmpty: z.boolean(),
  showValues: z.boolean(),
  // Optional breakdown of every group into data series.
  seriesField: z.string().min(1).max(500).optional(),
  seriesMode: z.enum(["grouped", "stacked"]).optional(),
  measures: chartMeasuresSchema.optional(),
  showLegend: z.boolean().optional(),
  palette: z.enum(["default", "warm", "cool", "pastel", "mono"]).optional(),
  showGrid: z.boolean().optional(),
  // Axis titles and a fixed value range (empty = automatic).
  groupAxisLabel: z.string().max(80).optional(),
  valueAxisLabel: z.string().max(80).optional(),
  valueMin: z.number().finite().optional(),
  valueMax: z.number().finite().optional(),
  // Flow diagrams (#427): every record flows from its xField value to its
  // targetField value, by its amount (count or sum of yField).
  targetField: z.string().min(1).max(500).optional(),
  unit: z.string().max(MAX_FLOW_UNIT).optional(),
});

export type ChartConfig = z.infer<typeof chartSchema>;
