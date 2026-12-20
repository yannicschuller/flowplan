import { isCellText } from "@/modules/database-model/empty-value";
// What a mind map's item is, and how deep its text indents
// (docs/specs/mind-maps.md). Kept apart from modules/whiteboards/whiteboard-mindmap.ts so
// that code which only needs to recognise topics (auto layout, which the
// workflow canvas uses, copy as text, template saving) does not pull the
// map's layout and editing into its bundle. modules/whiteboards/whiteboard-mindmap.ts
// re-exports all of it.
import type { MindLayout, WhiteboardItem } from "./whiteboard-model";

// The id of the virtual line to a topic: MIND_LINE_PREFIX + the topic's id.
export const MIND_LINE_PREFIX = "mind-line:";
export const MIND_LAYOUTS: readonly MindLayout[] = ["both", "right", "down"];

// Only shapes are topics: a connector, frame or note carrying mind fields
// (an import, an old client) is an ordinary item.
export const isMindTopic = (item: Pick<WhiteboardItem, "type" | "mindMap"> | undefined): boolean =>
  !!item && item.type === "shape" && isCellText(item.mindMap) && item.mindMap.length > 0;
export const isMindRoot = (item: Pick<WhiteboardItem, "id" | "type" | "mindMap"> | undefined): boolean =>
  !!item && isMindTopic(item) && item.mindMap === item.id;
export const isMindLine = (item: Pick<WhiteboardItem, "mindLine" | "id"> | undefined): boolean =>
  !!item && (item.mindLine === true || item.id.startsWith(MIND_LINE_PREFIX));

// Maps as text (the AI's board text, copies) indent at most this deep, so a
// very deep map gives lines of bounded length (a pathological chain must not
// make the text quadratic).
export const MIND_TEXT_DEPTH = 10;
export const mindIndent = (depth: number) => "  ".repeat(Math.min(Math.max(depth, 0), MIND_TEXT_DEPTH - 1));
