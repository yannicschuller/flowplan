"use client";
// The text of an ink surface for screen readers: the strokes are one
// picture to them. What closed tape covers stays hidden here as well;
// where recognised handwriting stands is not known, so it waits until all
// tape of the sheet is open.
import { memo } from "react";
import { wordsOn } from "@/lib/ink/words";
import type { InkItem } from "@/lib/ink/model";
import type { NotebookTape } from "@/lib/notebook-organize-model";

export const InkWords = memo(function InkWords({ items, recognized, tapes, revealed }: { items?: InkItem[]; recognized?: string; tapes?: NotebookTape[]; revealed?: ReadonlySet<string> }) {
  const covered = (tapes || []).filter((tape) => !revealed?.has(tape.id));
  const text = [wordsOn(items || [], covered), covered.length ? "" : recognized].filter(Boolean).join("\n");
  return text ? <p className="sr-only">{text}</p> : null;
});
