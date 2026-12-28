"use client";
import { tr } from "@/modules/i18n/locale-tag";
import { showToast } from "@/modules/ui/ui/toast";

// Another value arrived in a field somebody is just typing in and took the
// place of what they typed: never without a word, and with their text.
export function tellReplaced(typed: string) {
  if (!typed.trim()) return;
  const text = typed.length > 200 ? `${typed.slice(0, 200)}…` : typed;
  showToast({
    tone: "error",
    text: tr("Deine Eingabe wurde nicht gespeichert: Der Wert wurde inzwischen geändert.", "What you typed was not saved: the value was changed meanwhile."),
    detail: text,
    duration: 12000,
  });
}
