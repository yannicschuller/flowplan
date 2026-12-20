import { tr } from "@/modules/i18n/locale-tag";
import { showToast } from "@/modules/ui/ui/toast";
import type { UndoPlan } from "@/modules/app-shell/undo";
import { runWorkspaceAction } from "../background-tasks";
import { undoing, type PageDataState } from "./use-page-data";
import type { Places } from "../navigation/use-places";
export function useUndo({ core, places }: { core: PageDataState; places: Places }) {
  "use no memo";
  const { bootRef, dataRef, mutate, notifyError } = core;
  const { openPageRef } = places;
  // "Rückgängig" in the toast (or Mod+Z while it shows): the inverse
  // commands, built from the current state, one after the other.
  const runUndo = async (plan: UndoPlan) => {
    try {
      const now = { boot: bootRef.current, data: dataRef.current };
      for (const command of plan.commands(now)) {
        undoing.add(command);
        await mutate(command);
      }
      showToast({ text: plan.done?.(now) ?? tr("Rückgängig gemacht", "Undone") });
      if (plan.reopen) runWorkspaceAction(openPageRef.current(plan.reopen));
    } catch (e) {
      notifyError(e);
    }
  };
  return { runUndo };
}
export type Undo = ReturnType<typeof useUndo>;
