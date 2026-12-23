// A page as slides for a display (#1479, docs/specs/displays.md §7): a
// document cut like the presentation mode cuts it (modules/documents/slides.ts, the
// browser's side is modules/documents/ui/presentation.tsx buildDeck), a whiteboard
// with one picture per frame. Read with the presenter's rights, narrowed as
// access.ts describes. Speaker notes are never part of a slide; `notes()`
// gives them to the presenter's own remote alone.
import { createHash } from "node:crypto";
import type { Node as PMNode } from "@tiptap/pm/model";
import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { calloutType } from "@/modules/document-model/document-schema";
import { planSlides, type SlideBlock, type SlidePlan } from "@/modules/documents/slides";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { presentationSlides } from "@/modules/whiteboards/whiteboard-frames";
import type { Page } from "@/modules/shared/types";
import type { Block, RenderContext } from "../types";
import { DISPLAY_UNSUITABLE, Reader } from "./access";
import { nodeBlocks } from "./documents";
import { line } from "./format";
import { documentNodes } from "./nodes";
import { blankBoard, boardPicture } from "./picture";

export type Slide = { type: "slide"; blocks: Block[] } | { type: "picture"; imageUrl: string; width: number; height: number };
export type SlideDeck = {
  kind: "slides" | "board";
  title: string;
  count: number;
  slide: (index: number) => Promise<Slide>;
  notes: (index: number) => Promise<Block[]>;
};
const LIMIT = { maxBlocks: 120, maxText: 8000 };

// What the browser reads from the HTML's elements, from the parsed blocks.
function slideBlock(node: PMNode): SlideBlock & { empty: boolean } {
  const name = node.type.name;
  let empty = name === "paragraph" && !node.textContent.trim();
  if (empty) node.forEach((child) => (empty &&= child.isText || child.type.name === "hardBreak"));
  const tag = name === "heading" ? `h${Number(node.attrs.level) || 1}` : name === "horizontalRule" ? "hr" : name === "callout" ? "aside" : "div";
  return { tag, callout: name === "callout" ? calloutType(node.attrs.type) : null, empty };
}

// The cut document, kept by its content: the state, the events and every
// slide ask for it again.
type Cut = { nodes: PMNode[]; plans: SlidePlan[] };
const KEEP = 12;
const cuts = new Map<string, Promise<Cut>>();
function cut(html: string): Promise<Cut> {
  const key = createHash("sha256").update(html).digest("base64url");
  const kept = cuts.get(key);
  const work =
    kept ??
    (async () => {
      const nodes: PMNode[] = [];
      for await (const node of documentNodes(html)) if (node) nodes.push(node);
      return { nodes, plans: planSlides(nodes.map(slideBlock)) };
    })();
  if (!kept) work.catch(() => cuts.delete(key));
  cuts.delete(key);
  cuts.set(key, work);
  const [oldest] = cuts.keys();
  if (cuts.size > KEEP) cuts.delete(oldest);
  return work;
}

// Throws (404, 409) when the presenter may not show the page (any more).
// Run inside within() (index.ts), in the display's language.
export async function slideDeck(pageId: string, ctx: RenderContext): Promise<SlideDeck> {
  const reader = new Reader(ctx, pageId);
  const page = await reader.require(pageId);
  if (page.kind === "document") return await documentDeck(reader, page);
  if (page.kind === "whiteboard") return await boardDeck(reader, page);
  throw new HttpError(409, DISPLAY_UNSUITABLE);
}

async function documentDeck(reader: Reader, page: Page): Promise<SlideDeck> {
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html ?? "";
  const { nodes, plans } = await cut(html);
  const title = line(page.title, 300);
  const options = { ...LIMIT, source: { pageId: page.id }, html };
  return {
    kind: "slides",
    title,
    count: Math.max(1, plans.length),
    slide: async (index) => {
      const own = (plans[index]?.blocks ?? []).map((i) => nodes[i]);
      const blocks = own.length ? await nodeBlocks(own, reader, options) : [];
      // A first slide without a heading of its own gets the page's title.
      const headed = own[0]?.type.name === "heading" && Number(own[0].attrs.level) <= 2;
      return { type: "slide", blocks: index === 0 && !headed && title ? [{ type: "heading", level: 1, spans: [{ text: title }] }, ...blocks] : blocks };
    },
    notes: async (index) => {
      const at = plans[index]?.notes ?? null;
      if (at === null) return [];
      const notes: PMNode[] = [];
      nodes[at].forEach((node) => {
        notes.push(node);
      });
      return await nodeBlocks(notes, reader, { ...LIMIT, source: { pageId: page.id } });
    },
  };
}

// The frames in the order of the presentation, without hidden ones; a board
// without frames is one slide.
async function boardDeck(reader: Reader, page: Page): Promise<SlideDeck> {
  const frames = presentationSlides(await whiteboardSnapshotItems(page));
  return {
    kind: "board",
    title: line(page.title, 300),
    count: Math.max(1, frames.length),
    slide: async (index) => ({ type: "picture", ...((await boardPicture(reader, page, frames[index]?.id)) ?? blankBoard(reader, page)) }),
    notes: async (index) =>
      (frames[index]?.notes ?? "")
        .split(/\n{2,}/)
        .map((text) => text.trim())
        .filter(Boolean)
        .slice(0, 60)
        .map((text): Block => ({ type: "paragraph", spans: [{ text: text.slice(0, 4000) }] })),
  };
}
