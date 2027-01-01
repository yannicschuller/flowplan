"use client";
// While `dirty`, leaving the section (or tab) of the settings one is in –
// or, `exact`, this very address – asks "Discard?" first (lib/leave-guard.ts).
import { useEffect } from "react";
import { holdPlace } from "@/lib/leave-guard";
import { confirmDiscard } from "./confirm-dialog";

export function useLeaveGuard(dirty: boolean, exact = false) {
  useEffect(() => (dirty ? holdPlace({ ask: () => confirmDiscard(), exact }) : undefined), [dirty, exact]);
}
