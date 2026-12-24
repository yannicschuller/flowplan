"use client";
// What the editor (modules/documents/ui/unsent-rescue.ts) and the background
// sender (unsent-send.ts, #1561) share about changes of an older generation:
// the mark of a store that still holds unsent ones, and the message about
// what became of them. Here because documents may import unsent, not the other
// way round.
import { tr } from "@/modules/i18n/locale-tag";
import { showToast } from "@/modules/ui/ui/toast";

export const UNSENT_MARK = "unsent";
export type RescueOutcome = "none" | "merged" | "kept";

// What became of changes of an older generation, told once.
export function announceRescue(outcome: RescueOutcome) {
  if (outcome === "merged")
    showToast({
      text: tr("Nicht gesendete Änderungen übernommen", "Unsent changes merged"),
      detail: tr(
        "Was du auf diesem Gerät noch nicht gesendet hattest, steht jetzt im aktuellen Stand.",
        "What you had not sent from this device yet is now part of the current version.",
      ),
    });
  else if (outcome === "kept")
    showToast({
      text: tr("Nicht gesendete Änderungen als Version gesichert", "Unsent changes saved as a version"),
      detail: tr(
        "Sie passten nicht mehr in den aktuellen Stand. Du findest sie unter Versionen.",
        "They no longer fit into the current version. You find them under Versions.",
      ),
      duration: 12000,
    });
}
