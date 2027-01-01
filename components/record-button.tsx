"use client";
// A record's button property (#2087, lib/record-button.ts): a quiet button
// with the lightning icon in table cells, on cards and in the record. A
// press starts the automations and workflows that use it, for this record
// only, and says shortly what came of it. It never opens the record, edits
// the cell or starts a drag: clicks and pointers stay in it.
import { useState, useSyncExternalStore, type SyntheticEvent } from "react";
import { Lightning } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { deviceOffline } from "./ui";
import { showToast } from "./toast";
import { buttonLabel, pressOutcome, type PressResult } from "@/lib/record-button";
import type { Field } from "@/lib/types";

const watchConnection = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
// The presses on their way, of every place that shows the same button: a
// second click does nothing until the first is answered.
const running = new Set<string>();
const keep = (e: SyntheticEvent) => e.stopPropagation();

export function RecordButton({
  rowId,
  field,
  allowed,
  reason,
  press,
  onSetUp,
}: {
  rowId: string;
  field: Field;
  // Who could change this property of this record (the server checks again).
  allowed: boolean;
  // Why not, when the property itself is locked for this person.
  reason?: string;
  press: () => Promise<PressResult | null>;
  // "Automation einrichten": only for people who may edit the database.
  onSetUp?: () => void;
}) {
  const t = useT();
  const offline = useSyncExternalStore(watchConnection, deviceOffline, () => false);
  const [busy, setBusy] = useState(false);
  const label = buttonLabel(field);
  const why = !allowed
    ? reason || t("Diesen Knopf darfst du hier nicht drücken.", "You can’t press this button here.")
    : offline
      ? t("Geht nur mit Verbindung.", "Needs a connection.")
      : "";
  async function run() {
    const key = `${rowId}:${field.id}`;
    if (running.has(key)) return;
    running.add(key);
    setBusy(true);
    try {
      const result = await press();
      // Refused: the app has shown the server's message.
      if (!result) return;
      const outcome = pressOutcome(result);
      if (outcome === "done") showToast({ text: t("Ausgeführt", "Done||button pressed") });
      else if (outcome === "conditions") showToast({ text: t("Nichts zu tun: Die Bedingungen treffen nicht zu.", "Nothing to do: the conditions don’t apply.") });
      else
        showToast({
          text: t(`Keine aktive Automation nutzt den Knopf „${label}“.`, `No active automation uses the button “${label}”.`),
          ...(onSetUp ? { action: { label: t("Automation einrichten", "Set up automation"), run: onSetUp } } : {}),
        });
    } finally {
      running.delete(key);
      setBusy(false);
    }
  }
  return (
    // The wrapper holds the tooltip and the clicks of a disabled button.
    <span className="record-button-wrap" title={why ? `${label} · ${why}` : label} onClick={keep} onPointerDown={keep} onDoubleClick={keep}>
      <button type="button" className="button record-button" disabled={!!why} aria-busy={busy || undefined} onClick={() => void run()}>
        <Lightning size={14} aria-hidden />
        <span className="record-button-label">{label}</span>
      </button>
    </span>
  );
}
