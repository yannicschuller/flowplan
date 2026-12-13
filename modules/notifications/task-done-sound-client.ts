import { useSyncExternalStore } from "react";
import { playTones } from "./notification-sound-client";
import { DEFAULT_TASK_DONE_SOUND, TASK_DONE_TONES, taskDoneSoundDecision, taskDoneSoundOf } from "./task-done-sound";

// "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts) in the
// browser: the setting (from the bootstrap and the settings) and the chime.
// Called from the click or key press that ticks the task off, so the
// browser allows the sound (autoplay) without an earlier gesture.
const listeners = new Set<() => void>();
let current = DEFAULT_TASK_DONE_SOUND;
export function taskDoneSound(): boolean {
  return current;
}
export function setTaskDoneSoundLocal(value: boolean | null | undefined) {
  const next = taskDoneSoundOf(value);
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useTaskDoneSound(): boolean {
  return useSyncExternalStore(subscribe, taskDoneSound, () => DEFAULT_TASK_DONE_SOUND);
}

let lastAt = -Infinity;
// A task's box changed in My tasks or the task widget: a chime when it was
// ticked off (not when unticked), the setting is on, the tab is visible and
// the last chime is long enough ago. Returns whether it played.
export function taskTicked(checked: boolean, now = Date.now()): boolean {
  const hidden = globalThis.document?.visibilityState === "hidden";
  if (!taskDoneSoundDecision({ on: current, checked, hidden, now, lastAt })) return false;
  lastAt = now;
  return playTones(TASK_DONE_TONES, true);
}
// The chime alone, from the settings' "Anhören" button.
export function playTaskDoneSound(): boolean {
  return playTones(TASK_DONE_TONES, true);
}
