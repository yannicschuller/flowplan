"use client";
// An export in its dialog ("Bereich exportieren", "Seite exportieren", the
// PDF and print dialog) or on a settings page: how far it is, "Abbrechen",
// and what happens when the dialog is closed while it runs. What the server
// makes in the background goes on then, and a message hands the file over
// once it is ready; anything shorter ends with its dialog.
import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n";
import type { ExportStage, ExportWatch, HandOver } from "./export-download";
import { ProgressLine } from "./import-running";
import { showToast } from "./toast";

type Run = { controller: AbortController; background: boolean; left: boolean };
// The file waits an hour on the server (lib/stored-exports.ts); the message
// stands long enough to come back to it.
const READY_MS = 10 * 60_000;

// `onClose` closes the dialog, if it is in one. `handOver`: what the button
// of the message says ("Herunterladen", "Drucken").
export function useExportRun(onClose: () => void = () => {}, handOver?: string) {
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<ExportStage | null>(null);
  const going = useRef<Run | null>(null);
  // Left by its X, Escape or because another page opened.
  const t = useT();
  const goesOn = t("Der Export läuft im Hintergrund weiter.", "The export goes on in the background.");
  const leaving = useRef(goesOn);
  useEffect(() => void (leaving.current = goesOn), [goesOn]);
  useEffect(
    () => () => {
      const own = going.current;
      if (!own?.background) return own?.controller.abort();
      own.left = true;
      showToast({ text: leaving.current, tone: "note" });
    },
    [],
  );

  // Ends with the dialog closed and the file handed over; throws what went
  // wrong while the dialog is open.
  const run = async (work: (watch: ExportWatch) => Promise<HandOver | void>) => {
    const own: Run = { controller: new AbortController(), background: false, left: false };
    going.current = own;
    setBusy(true);
    setStage(null);
    try {
      const done = await work({ signal: own.controller.signal, onStart: () => void (own.background = true), onStage: (next) => !own.left && setStage(next) });
      // Cancelled, or nothing to hand over.
      if (own.controller.signal.aborted || !done) return;
      if (!own.left) {
        going.current = null;
        onClose();
        return done();
      }
      // The only way to the file: other messages do not take it away.
      showToast({ text: t("Der Export ist fertig.", "The export is ready."), duration: READY_MS, stays: true, action: { label: handOver || t("Herunterladen", "Download"), run: done } });
    } catch (error) {
      if (own.controller.signal.aborted) return;
      if (!own.left) throw error;
      showToast({ text: t("Export fehlgeschlagen.", "Export failed."), detail: (error as Error).message, tone: "error", duration: 15_000 });
    } finally {
      if (going.current === own) going.current = null;
      if (!going.current) {
        setBusy(false);
        setStage(null);
      }
    }
  };
  return { busy, stage, run, cancel: () => going.current?.controller.abort() };
}

export const ExportProgress = ({ stage }: { stage: ExportStage }) => <ProgressLine progress={{ phase: "work", ...stage }} />;
