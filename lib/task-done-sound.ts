import { z } from "zod";
import type { Tone } from "./notification-sound";

// "Ton beim Abhaken von Aufgaben" (#960, Settings → Notifications → Sound):
// a short, quiet two-note chime when the person ticks a task off in the
// app's task surfaces – My tasks (list and board) and the start page's
// task widget. Not in documents and databases. Unticking makes no sound.
// On by default. Stored per person on the server (users.task_done_sound:
// NULL = the default, 0 = off, 1 = on), delivered with the bootstrap. Drawn
// with the Web Audio API in the browser (lib/task-done-sound-client.ts) –
// no audio file, nothing loaded, nothing for the CSP to allow.
//
// The short animation of the box (app/globals.css, "task-tick") runs
// whether the sound is on or off; it follows "Animationen" and the system's
// "reduce motion".
//
// Pure: the setting, the tones and the decision whether a tick sounds.
export const DEFAULT_TASK_DONE_SOUND = true;
export const taskDoneSoundSchema = z.boolean();

// What a stored value means: only an explicit "off" silences it.
export function taskDoneSoundOf(value: unknown): boolean {
  return !(value === false || value === 0 || value === "0");
}

// A soft rising chime (G5 → C6), about 220 ms, quieter than the
// notification sounds.
export const TASK_DONE_TONES: readonly Tone[] = [
  { frequency: 783.99, wave: "sine", start: 0, duration: 0.12, gain: 0.032 },
  { frequency: 1046.5, wave: "sine", start: 0.07, duration: 0.15, gain: 0.028 },
];

// Ticking many tasks off quickly: one chime per this time at most, so the
// sounds never pile up.
export const TASK_DONE_GAP_MS = 350;

// Whether ticking off now makes a sound.
//   on       – the person's setting
//   checked  – the task became done (unticking: never)
//   hidden   – the tab is not visible
//   lastAt   – when the last chime played (ms; -Infinity: none yet)
export function taskDoneSoundDecision(input: { on: boolean; checked: boolean; hidden: boolean; now: number; lastAt: number }): boolean {
  if (!input.on || !input.checked || input.hidden) return false;
  return input.now - input.lastAt >= TASK_DONE_GAP_MS;
}

// Where ticking a box off gets the short animation (lib/motion.ts marks
// the box with TASK_TICKED_ATTR; app/globals.css animates it): My tasks'
// rows and cards, the start page's task widget and the calendars (#1924).
export const TASK_TICK_SURFACES = ".my-tasks-group li, .my-task-card, .home-tasks li, .calendar-tick";
export const TASK_TICKED_ATTR = "data-ticked";
