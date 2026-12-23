"use client";
// What the diagram features (shape library, imports, prototypes, timelines)
// need from the board. modules/whiteboards/ui/whiteboard.tsx provides it, so
// these features live in their own files and the board only wires them up.
import { createContext, useContext } from "react";
import type { Point, WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { BoardDraft } from "@/modules/whiteboards/whiteboard-import";
import type { DiagramSource } from "@/modules/whiteboards/whiteboard-diagram-import";
import type { PageRef } from "@/modules/whiteboards/ui/page-reference";

export type DiagramPanel =
  | { kind: "library" }
  | { kind: "import"; text?: string; source?: DiagramSource; error?: string }
  | { kind: "player"; start?: string }
  | { kind: "timeline"; id: string }
  // Rack planning (modules/whiteboards/ui/rack-panels.tsx): the device
  // library, ports and cables, the NetBox import, details on phones.
  | { kind: "racks" }
  | { kind: "rack-ports"; tab?: "ports" | "cables" }
  | { kind: "rack-netbox" }
  | { kind: "rack-details" }
  // "Relationen als Diagramm" (#1073, modules/whiteboards/ui/relation-graph.tsx):
  // a new graph, or the one of a frame changed.
  | { kind: "relations"; frameId?: string };

export type BoardApi = {
  pageId: string;
  editable: boolean;
  // A guest of an edit link (#280): nothing that needs an account.
  guest?: boolean;
  zoom: number;
  // The selection tool is in hand, nothing that draws or places.
  selecting: boolean;
  // Phones and narrow panes (the board's compact layout).
  dock: boolean;
  items: WhiteboardItem[];
  byId: Map<string, WhiteboardItem>;
  // The item as it is in the shared document right now (the render state
  // may lag behind quick successive edits).
  live: (id: string) => WhiteboardItem | undefined;
  selection: ReadonlySet<string>;
  select: (ids: string[]) => void;
  // One undoable step (several calls within a moment merge).
  transact: (fn: () => void) => void;
  setProps: (id: string, props: Partial<WhiteboardItem>) => void;
  // Changes that are no undo step of the board (a Flowlet's state, #1318).
  quiet: (id: string, props: Partial<WhiteboardItem>) => void;
  // Adds one element (inside transact), returns its id; removes elements.
  add: (item: Omit<WhiteboardItem, "id" | "z"> & { z?: number }) => string;
  remove: (ids: string[]) => void;
  // Ends the current undo step, so the next change is a step of its own.
  stopCapturing: () => void;
  // Inserts drafts with local ids around a point (default: the view's middle).
  insertDrafts: (drafts: BoardDraft[], at?: Point) => WhiteboardItem[];
  fit: (items: WhiteboardItem[]) => void;
  center: () => Point;
  pages: PageRef[];
  onError: (message: string) => void;
  open: (panel: DiagramPanel) => void;
  close: () => void;
};
export const BoardContext = createContext<BoardApi | null>(null);
export const useBoard = () => useContext(BoardContext);
