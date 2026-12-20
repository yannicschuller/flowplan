import { z } from "zod";
import { markerKinds } from "@/modules/document-model/whiteboard-diagram-model-types";
import { relationGraphSpecSchema } from "@/modules/document-model/relation-graph-schema";
import * as boardModel from "@/modules/document-model/whiteboard-model-types";
import { parseTimeline } from "./whiteboard-diagram-model";
import { cleanRack, cleanDevice, cleanCable } from "./whiteboard-rack";

const linkPreview = z.looseObject({
  title: z.string(),
  site: z.string(),
  description: z.string().optional(),
  image: z.string().optional(),
  icon: z.string().optional(),
});

const connectorAnchor = z.looseObject({
  x: z.number(),
  y: z.number(),
  side: z.enum(["top", "right", "bottom", "left"]),
});

const connectorEnd = z.looseObject({
  id: z.string().optional(),
  x: z.number(),
  y: z.number(),
  port: z.string().optional(),
  anchor: connectorAnchor.optional().catch(undefined),
});

const rackPort = z.looseObject({
  id: z.string(),
  name: z.string(),
  type: z.enum(boardModel.portTypes),
  face: z.enum(["front", "rear"]),
  label: z.string().optional(),
  vlan: z.string().optional(),
  mac: z.string().optional(),
  ip: z.string().optional(),
});

const rackData = z.looseObject({
  u: z.number(),
  width: z.literal(boardModel.rackWidths),
  location: z.string().optional(),
  face: z.enum(["front", "rear"]).optional(),
  maxPowerW: z.number().optional(),
  maxWeightKg: z.number().optional(),
});

const deviceData = z.looseObject({
  kind: z.enum(boardModel.deviceKinds),
  height: z.number(),
  depth: z.enum(["full", "front", "rear"]).optional(),
  mount: z.enum(["rack", "left", "right"]).optional(),
  hostname: z.string().optional(),
  ips: z.array(z.string()).optional(),
  mac: z.string().optional(),
  roles: z.array(z.string()).optional(),
  manufacturer: z.string().optional(),
  model: z.string().optional(),
  serial: z.string().optional(),
  powerW: z.number().optional(),
  weightKg: z.number().optional(),
  maxPowerW: z.number().optional(),
  notes: z.string().optional(),
  ports: z.array(rackPort),
});

const cableData = z.looseObject({
  type: z.enum(boardModel.cableTypes),
  color: z.string().optional(),
  length: z.number().optional(),
  label: z.string().optional(),
  vlan: z.string().optional(),
  notes: z.string().optional(),
});

export const boardMessage = z.looseObject({
  id: z.string(),
  author: z.string(),
  name: z.string(),
  text: z.string(),
  at: z.number(),
  content: z.unknown().optional(),
  edited: z.number().optional(),
  deleted: z.boolean().optional(),
});

function validEntries<T>(schema: z.ZodType<T>) {
  return z.record(z.string(), z.unknown()).transform((record) =>
    Object.fromEntries(Object.entries(record).flatMap(([key, value]) => {
      const parsed = schema.safeParse(value);
      return parsed.success ? [[key, parsed.data] as const] : [];
    })),
  ).optional().catch(undefined);
}

export const boardItem = z.looseObject({
  id: z.string(),
  type: z.enum(boardModel.whiteboardItemTypes),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  z: z.number().default(0),
  rotation: z.number().optional(),
  text: z.string().optional(),
  fontSize: z.number().optional(),
  align: z.enum(["left", "center", "right"]).optional().catch(undefined),
  bold: z.boolean().optional(),
  fill: z.string().optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().optional(),
  textColor: z.string().optional(),
  "shape": z.enum(boardModel.shapeKinds).optional().catch(undefined),
  points: z.array(z.number()).optional().catch(undefined),
  from: connectorEnd.optional().catch(undefined),
  to: connectorEnd.optional().catch(undefined),
  route: z.enum(["straight", "elbow", "curved"]).optional().catch(undefined),
  startArrow: z.boolean().optional(),
  endArrow: z.boolean().optional(),
  dashed: z.boolean().optional(),
  src: z.string().optional(),
  pageId: z.string().optional(),
  emoji: z.string().optional(),
  locked: z.boolean().optional(),
  covered: z.boolean().optional(),
  author: z.string().optional(),
  cells: z.array(z.array(z.string().catch("")).catch([])).optional().catch(undefined),
  header: z.boolean().optional(),
  headerCol: z.boolean().optional(),
  rowFills: z.array(z.string().catch("")).optional().catch(undefined),
  colFills: z.array(z.string().catch("")).optional().catch(undefined),
  links: validEntries(linkPreview),
  messages: z.array(boardMessage.optional().catch(undefined)).transform((list) => list.filter((message) => message !== undefined)).optional().catch(undefined),
  resolved: z.boolean().optional(),
  votes: validEntries(z.boolean()),
  stamps: validEntries(z.string()),
  rowId: z.string().optional(),
  cardStyle: z.enum(["pin"]).optional().catch(undefined),
  pressures: z.array(z.number()).optional().catch(undefined),
  credit: z.string().optional(),
  lib: z.string().optional(),
  startMarker: z.enum(markerKinds).optional().catch(undefined),
  endMarker: z.enum(markerKinds).optional().catch(undefined),
  proto: z.string().optional(),
  timeline: z.transform((raw) => parseTimeline(raw) ?? undefined).optional(),
  groups: z.array(z.string()).optional().catch(undefined),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  tags: z.array(z.string()).optional().catch(undefined),
  link: z.string().optional(),
  crop: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional().catch(undefined),
  slide: z.number().optional(),
  notes: z.string().optional(),
  presentHidden: z.boolean().optional(),
  mindMap: z.string().optional(),
  mindParent: z.string().optional(),
  mindOrder: z.number().optional(),
  mindSide: z.enum(["left", "right"]).optional(),
  mindFolded: z.boolean().optional(),
  mindLayout: z.enum(["both", "right", "down"]).optional(),
  url: z.string().optional(),
  page: z.number().optional(),
  pages: z.array(z.number()).optional().catch(undefined),
  hideInk: z.boolean().optional(),
  commentColor: z.string().optional(),
  preview: linkPreview.optional().catch(undefined),
  estimate: z.string().optional(),
  rack: rackData.or(z.json().transform((raw) => cleanRack(raw) ?? undefined)).optional(),
  device: deviceData.or(z.json().transform((raw) => cleanDevice(raw) ?? undefined)).optional(),
  rackId: z.string().optional(),
  u: z.number().optional(),
  cable: cableData.or(z.json().transform((raw) => cleanCable(raw) ?? undefined)).optional(),
  opacity: z.number().optional(),
  highlight: z.boolean().optional(),
  collapsed: z.array(z.string()).optional().catch(undefined),
  ownColors: z.array(z.string()).optional().catch(undefined),
  textFit: z.enum(["grow", "shrink", "fixed"]).optional().catch(undefined),
  fitSize: z.number().optional(),
  relationGraph: relationGraphSpecSchema.optional().catch(undefined),
  font: z.enum(["serif", "mono", "patrick"]).optional().catch(undefined),
});
