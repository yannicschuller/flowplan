// What the board gives its AI entries (./ai-panel.tsx, ./ai-picture.tsx).
import type * as Y from "yjs";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { BoardApi } from "./board-context";

export type BoardAiControl = {
  pageId: string;
  editable: boolean;
  selection: Set<string>;
  read: () => WhiteboardItem[];
  itemsMap: Y.Map<Y.Map<unknown>>;
  change: (fn: () => void) => void;
  addItem: (item: Omit<WhiteboardItem, "id" | "z"> & { z?: number }) => string;
  setProps: (id: string, props: Partial<WhiteboardItem>) => void;
  undo: Y.UndoManager;
  visibleRect: () => { x: number; y: number; w: number; h: number };
  center: () => { x: number; y: number };
  setSelection: (ids: Set<string>) => void;
  fit: (list: WhiteboardItem[]) => void;
  // Saves pending board changes (the server reads the stored board).
  flush: () => Promise<void>;
  onOpenPage: (pageId: string) => void;
  // For a picture of the selection (#1536, ./ai-picture.tsx).
  svg: () => SVGSVGElement | null;
  lightCopy: <T>(copy: () => T) => T;
  board: () => BoardApi;
};
