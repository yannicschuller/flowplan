import { useState, useRef } from "react";
import type { ForeignMeta, MetaPlan } from "@/modules/document-model/meta-scope";
import type { CommandAnswer } from "@/modules/shared/command-answer";
export function useSelectionState() {
  "use no memo";
  // Sidebar multi-selection (Ctrl/⌘/Shift-click or selection mode on touch).
  const [selectedPages, setSelectedPages] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [bulkDialog, setBulkDialog] = useState<"move" | "delete" | null>(null);
  const [bulkTarget, setBulkTarget] = useState("");
  // Into a database (#926): the pages become records (default) or sub-pages.
  const [bulkAsRecords, setBulkAsRecords] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);
  // A move into another space that brings tags or properties of the
  // source space: the step that resolves them (#136).
  const [metaMove, setMetaMove] = useState<{ items: ForeignMeta[]; target: string; run: (meta: MetaPlan) => Promise<CommandAnswer> } | null>(null);
  const lastSelected = useRef<string | null>(null);
  return { selectedPages, setSelectedPages, selecting, setSelecting, bulkDialog, setBulkDialog, bulkTarget, setBulkTarget, bulkAsRecords, setBulkAsRecords, bulkBusy, setBulkBusy, metaMove, setMetaMove, lastSelected };
}
export type SelectionState = ReturnType<typeof useSelectionState>;
