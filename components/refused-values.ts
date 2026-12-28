"use client";
// Values of records the server failed to save (an error of its own, not a
// refusal with a reason): the field goes back to what is stored, so what was
// typed stands in a message that stays, with another try for all of them.
import { tr } from "@/lib/locale-tag";
import { currentToast, dismissToast, showToast } from "./toast";

const STAYS_MS = 24 * 3_600_000;
type Command = Record<string, unknown>;
type Cells = Record<string, unknown>;

export function createRefusedValues() {
  // Per record: the values typed last.
  const kept = new Map<string, Command & { cells: Cells }>();
  let shown: number | null = null;
  const self = {
    context: null as { retry: (b: Command) => void; describe: (cells: Cells) => string } | null,
    keep(b: Command, reason: string) {
      const rowId = String(b.rowId);
      const cells = b.cells as Cells | undefined;
      if (!cells) return void showToast({ text: reason, tone: "error" });
      // Asked anew against what is stored by then.
      const { base: _base, version: _version, ...rest } = b;
      kept.set(rowId, { ...rest, cells: { ...kept.get(rowId)?.cells, ...cells } });
      if (shown !== null) dismissToast(shown);
      shown = showToast({
        text: tr("Nicht gespeichert.", "Not saved."),
        detail: [[...kept.values()].map((one) => self.context?.describe(one.cells)).filter(Boolean).join(" · "), reason].filter(Boolean).join("\n"),
        tone: "error",
        duration: STAYS_MS,
        stays: true,
        action: {
          label: tr("Erneut speichern", "Save again"),
          run: () => {
            shown = null;
            const all = [...kept.values()];
            kept.clear();
            for (const one of all) self.context?.retry(one);
          },
        },
      });
    },
    // A later change of the same property went through: nothing to try again.
    sent(b: Command) {
      const rowId = String(b.rowId);
      const one = kept.get(rowId);
      if (!one) return;
      for (const id of Object.keys((b.cells as Cells | undefined) ?? {})) delete one.cells[id];
      if (!Object.keys(one.cells).length) kept.delete(rowId);
      if (!kept.size && shown !== null) {
        dismissToast(shown);
        shown = null;
      }
    },
    // For tests.
    waiting: () => [...kept.values()],
    visible: () => shown !== null && currentToast()?.id === shown,
  };
  return self;
}
export type RefusedValues = ReturnType<typeof createRefusedValues>;
