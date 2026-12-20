import type { Dispatch, RefObject, SetStateAction } from "react";
import type * as Y from "yjs";
import type { PageRef } from "@/modules/whiteboards/ui/page-reference";
import type { RowCard } from "@/modules/whiteboards/ui/render";
import type { Point } from "@/modules/whiteboards/point";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { Draft } from "@/modules/whiteboards/whiteboard-template-gallery";
import type { FrameFolding } from "@/modules/whiteboards/ui/frame-collapse";

type View = { x: number; y: number; zoom: number };

export type NewItem = Omit<WhiteboardItem, "id" | "z"> & { z?: number };

export type BoardApi = {
  revealTopic?: (id: string) => boolean;
  pageId: string;
  title: string;
  editable: boolean;
  // A guest of an edit link (no account): the server fetches no previews.
  guest?: boolean;
  items: WhiteboardItem[];
  byId: Map<string, WhiteboardItem>;
  itemsMap: Y.Map<Y.Map<unknown>>;
  change: (fn: () => void) => void;
  setProps: (id: string, props: Partial<WhiteboardItem>) => void;
  addItem: (item: NewItem) => string;
  selection: Set<string>;
  setSelection: (next: Set<string>) => void;
  editing: string | null;
  view: View;
  setView: (view: View) => void;
  moveCamera: (view: View) => void;
  // While true, every change is part of one undo step (a resize drag).
  holdUndo: (on: boolean) => void;
  fitToContent: (list?: WhiteboardItem[], animate?: boolean) => void;
  toScreen: (p: Point) => Point;
  toWorld: (x: number, y: number) => Point;
  center: () => Point;
  svg: RefObject<SVGSVGElement | null>;
  // Runs a copy of the board's drawing while it is drawn light (#399: the
  // exports stay light on the dark canvas).
  lightCopy: <T>(copy: () => T) => T;
  container: RefObject<HTMLDivElement | null>;
  pages: PageRef[];
  rowCards: Map<string, RowCard>;
  presenting: number | null;
  slides: WhiteboardItem[];
  showSlide: (index: number) => void;
  insertDrafts: (drafts: Draft[]) => WhiteboardItem[];
  upload: (file: File) => Promise<{ url: string }>;
  onError: (message: string) => void;
  dock: boolean;
  templatesOpen: boolean;
  setTemplatesOpen: (open: boolean) => void;
  // The frames panel: kept by the board, which docks one right-hand panel
  // at a time (#722, modules/whiteboards/whiteboard-dock.ts).
  framesOpen: boolean;
  setFramesOpen: Dispatch<SetStateAction<boolean>>;
  // Collapsed frames (#455): `items` is the folded view, this has the rest.
  folding: FrameFolding;
};
