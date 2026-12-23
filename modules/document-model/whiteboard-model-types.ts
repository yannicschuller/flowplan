import type { BoardFlowlet } from "@/modules/shared/flowlet-surfaces";
import type { RelationGraphSpec } from "./relation-graph-schema";
import type { MarkerKind, TimelineData } from "@/modules/document-model/whiteboard-diagram-model-types";

// A web page's preview (link cards on the board and in table cells).
export type LinkPreview = {
  title: string;
  site: string;
  description?: string;
  image?: string;
  icon?: string;
};

export const rackWidths = [10, 19, 23] as const;

export type RackWidth = (typeof rackWidths)[number];

// ---- data ----

export const portTypes = ["rj45", "sfp", "sfp+", "sfp28", "qsfp+", "qsfp28", "lc", "sc", "mpo", "console", "usb", "c13", "c14", "c19", "c20", "schuko", "dc"] as const;

export type PortType = (typeof portTypes)[number];

export type Face = "front" | "rear";

export type RackPort = { id: string; name: string; type: PortType; face: Face; label?: string; vlan?: string; mac?: string; ip?: string };

export type RackData = {
  u: number;
  width: RackWidth;
  location?: string;
  // The side shown on the board.
  face?: Face;
  maxPowerW?: number;
  maxWeightKg?: number;
};

export const deviceKinds = ["server", "switch", "patch", "router", "firewall", "storage", "ups", "pdu", "blank", "cable", "shelf", "other"] as const;

export type DeviceKind = (typeof deviceKinds)[number];

export type DeviceData = {
  kind: DeviceKind;
  // Height in units (0U devices: their length along the rack).
  height: number;
  // Full depth, or half depth mounted at the front or the rear.
  depth?: "full" | "front" | "rear";
  // In the rails, or 0U in the left or right side channel (vertical PDUs).
  mount?: "rack" | "left" | "right";
  // How the device is reached on the network (#187): its host name, one
  // or more IP addresses (IPv4/IPv6, optionally with a prefix length) and
  // the MAC address of its main interface (aa:bb:cc:dd:ee:ff).
  hostname?: string;
  ips?: string[];
  mac?: string;
  // What it does, as free tags (Docker-Host, Hypervisor, NAS …), kept as typed.
  roles?: string[];
  manufacturer?: string;
  model?: string;
  serial?: string;
  powerW?: number;
  weightKg?: number;
  // What a PDU or UPS can supply.
  maxPowerW?: number;
  notes?: string;
  ports: RackPort[];
};

export const cableTypes = ["cat5e", "cat6", "cat6a", "cat7", "cat8", "om3", "om4", "om5", "os2", "dac", "aoc", "power", "console", "other"] as const;

export type CableType = (typeof cableTypes)[number];

export type CableData = { type: CableType; color?: string; length?: number; label?: string; vlan?: string; notes?: string };

export type BoardDraft = Omit<WhiteboardItem, "z"> & { z?: number };

export type ImportedImage = { id: string; mime: string; data: Uint8Array };

export type BoardFormat = "excalidraw" | "drawio" | "affine" | "canvas";

export type ImportedBoard = {
  format: BoardFormat;
  items: BoardDraft[];
  // Embedded pictures; image items point at them as "import:<id>".
  images: ImportedImage[];
  // Elements that could not be shown as they were (became notes or were
  // left out because of the limits).
  replaced: number;
};

export const whiteboardItemTypes = [
  "sticky",
  "text",
  "shape",
  "connector",
  "pen",
  "image",
  "frame",
  "card",
  "emoji",
  "comment",
  "table",
  "timeline",
  // Videos and pages of the embed allowlist, PDFs from the board's files.
  "embed",
  // Rack planning: a rack with its units, a device mounted in it (#90).
  "rack",
  "device",
] as const;

export type WhiteboardItemType = (typeof whiteboardItemTypes)[number];

export const shapeKinds = [
  "rectangle",
  "rounded",
  "ellipse",
  "triangle",
  "diamond",
  "star",
  "hexagon",
  "parallelogram",
  "arrow",
  "cloud",
] as const;

export type ShapeKind = (typeof shapeKinds)[number];

// port: the end sits on that port of a device (cables, #90).
// anchor: a fixed end (#942) – the point on a side of the target's box, as
// fractions of its width and height, that the end keeps when the target
// moves or changes size. Without one the end floats: it takes the point of
// the outline facing the other end. Older clients ignore it and draw the
// end floating.
export type AnchorSide = "top" | "right" | "bottom" | "left";

export type ConnectorAnchor = { x: number; y: number; side: AnchorSide };

export type ConnectorEnd = { id?: string; x: number; y: number; port?: string; anchor?: ConnectorAnchor };

export type WhiteboardItem = {
  id: string;
  type: WhiteboardItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  rotation?: number;
  text?: string;
  fontSize?: number;
  align?: "left" | "center" | "right";
  bold?: boolean;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  textColor?: string;
  shape?: ShapeKind;
  points?: number[];
  from?: ConnectorEnd;
  to?: ConnectorEnd;
  route?: "straight" | "elbow" | "curved";
  startArrow?: boolean;
  endArrow?: boolean;
  dashed?: boolean;
  src?: string;
  pageId?: string;
  emoji?: string;
  locked?: boolean;
  // Covered for everyone until someone uncovers it (workshops: collect
  // answers hidden, then reveal together). Its content is not rendered.
  covered?: boolean;
  author?: string;
  // Tables: cell texts by row; the first row can be a header, the first
  // column too (#455). Background colours of whole rows and columns
  // ("#rrggbb" or "" for none), and the previews of lone addresses in cells
  // by address (modules/whiteboards/whiteboard-tables.ts).
  cells?: string[][];
  header?: boolean;
  headerCol?: boolean;
  rowFills?: string[];
  colFills?: string[];
  links?: Record<string, LinkPreview>;
  // Comment pins: the thread, and whether it is done.
  messages?: WhiteboardMessage[];
  resolved?: boolean;
  // Votes by person (voting sessions).
  votes?: Record<string, boolean>;
  // Stamps (quick reactions) by person: user id → emoji.
  stamps?: Record<string, string>;
  // Cards: a record of a database (pageId is the database) instead of a page.
  rowId?: string;
  // Cards (#1071, modules/whiteboards/whiteboard-pins.ts): drawn as a compact map pin
  // ("pin"); absent: the card. Older clients draw the card.
  cardStyle?: "pin";
  // Pen strokes drawn with a stylus: pressure 0–1 per point.
  pressures?: number[];
  // Images from the image search: author and licence.
  credit?: string;
  // Diagrams (modules/whiteboards/whiteboard-diagram-model.ts): a shape of a library
  // ("flow:decision"), connector ends, a prototype click link ("frame:<id>" or
  // "back") and the data of a timeline element.
  lib?: string;
  startMarker?: MarkerKind;
  endMarker?: MarkerKind;
  proto?: string;
  timeline?: TimelineData;
  // Groups, outermost first (modules/whiteboards/whiteboard-groups.ts).
  groups?: string[];
  italic?: boolean;
  underline?: boolean;
  // Stickies: tags shown as coloured chips (modules/whiteboards/whiteboard-tags.ts).
  tags?: string[];
  // A link on the element: http(s), mailto or "#item=<id>" on this board.
  link?: string;
  // Images: the part shown, as fractions of the whole picture (0–1).
  crop?: { x: number; y: number; w: number; h: number };
  // Frames: place in the presentation (frames panel; frames without one
  // follow in reading order), speaker notes, and whether the presentation
  // skips the frame.
  slide?: number;
  notes?: string;
  presentHidden?: boolean;
  // Embeds: the link as pasted, and the PDF page shown. A link card (an
  // embed without src, #455) shows `url` with the page's preview.
  url?: string;
  page?: number;
  // A Flowlet's frame (#1318, modules/shared/flowlet-surfaces.ts): an embed without
  // src and url; its data sources and its state are JSON texts of their own.
  flowlet?: BoardFlowlet;
  flowletBindings?: string;
  flowletData?: string;
  // PDFs (#455, modules/whiteboards/whiteboard-pdf-pages.ts): the pages the element shows
  // (absent: all), and whether the PDF's annotations stay hidden on it.
  pages?: number[];
  hideInk?: boolean;
  // Comment pins (#455): the badge's colour, a name of modules/document-model/comment-colors.ts
  // (absent: the orange every pin had before).
  commentColor?: string;
  preview?: LinkPreview;
  // Planning poker: the value taken over for this note (a label on it).
  estimate?: string;
  // Rack planning (modules/whiteboards/whiteboard-rack.ts): a rack's units and limits, a
  // device with its ports and the rack and lowest unit it is mounted at,
  // the properties of a cable (a connector).
  rack?: RackData;
  device?: DeviceData;
  rackId?: string;
  u?: number;
  cable?: CableData;
  // Pen strokes (#455): opacity 0.1–1 (missing: opaque) and highlighter
  // strokes, multiplied over what lies under them (modules/whiteboards/whiteboard-pen.ts).
  opacity?: number;
  highlight?: boolean;
  // Frames (#455): collapsed to their title bar, with the ids of what they
  // hide (modules/whiteboards/whiteboard-collapse.ts).
  collapsed?: string[];
  // Colours picked freely with the colour wheel (#455): shown as stored on
  // the dark canvas too (modules/whiteboards/whiteboard-own-colors.ts).
  ownColors?: string[];
  // Text and shapes (#1017, modules/whiteboards/whiteboard-text-fit.ts): how the text fits
  // the element (absent: "fixed"), and the font size shown in "shrink".
  textFit?: "grow" | "shrink" | "fixed";
  fitSize?: number;
  // Frames of "Relationen als Diagramm" (#1073): the start record, the
  // properties followed, levels and layout, so "Aktualisieren" can run it
  // again. Read through frameGraphSpec() (modules/whiteboards/whiteboard-relation-graph.ts).
  relationGraph?: RelationGraphSpec;
  // Stickies, text and shapes (#1084, modules/whiteboards/whiteboard-text-style.ts): the
  // typeface of the text (absent: the board's). A sticky's `src` is its
  // cover picture.
  font?: "serif" | "mono" | "patrick";
  // Mind maps (modules/whiteboards/whiteboard-mindmap.ts, docs/specs/mind-maps.md): a topic
  // names its map (the id of the central topic; the central topic names
  // itself), its parent, its place among its siblings and – main branches
  // only – its side. The board places topics itself and draws the lines from
  // `mindParent`; stored x/y are kept close for older clients and readers
  // that do not lay out. Older clients show the topics as shapes.
  mindMap?: string;
  mindParent?: string;
  mindOrder?: number;
  mindSide?: "left" | "right";
  mindFolded?: boolean;
  // Central topic only: the layout of the map.
  mindLayout?: MindLayout;
  // Never stored: marks the lines applyMindLayout() adds to the view.
  mindLine?: true;
};
export type MindLayout = "both" | "right" | "down";

export type WhiteboardMessage = {
  id: string;
  author: string;
  name: string;
  // The plain text (search, summaries, guests, older clients).
  text: string;
  at: number;
  // Formatted like page comments (#455, modules/whiteboards/whiteboard-comments.ts): marks,
  // people and pages mentioned, attachments, link previews. Read through
  // boardMessageContent(); never trusted as stored.
  content?: unknown;
  // Edited by its author (#455): when, last ("bearbeitet").
  edited?: number;
  // The first message of a pin with replies, deleted by its author: kept
  // as "Kommentar gelöscht" without text or content.
  deleted?: boolean;
};
