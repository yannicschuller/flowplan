// What the device keeps (§10): the last state and contents, shown when the
// server cannot be reached – without QR codes (they may hold the guests'
// Wi-Fi password). The pictures keeps the service worker (sw.ts). Storage
// may be missing or full: the display works without it.
import { uuid } from "./api";
import type { Content, State } from "./model";

const KEY = "flowplan-display",
  DEVICE = "flowplan-display-device";
const MAX = 2_000_000;
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
export function deviceId() {
  const known = read(DEVICE);
  if (known) return known;
  const made = uuid();
  write(DEVICE, made);
  return made;
}
export type Kept = { state: State; contents: Content[]; at: number };
export function restore(): Kept | null {
  try {
    const kept = JSON.parse(read(KEY) || "null");
    return kept && kept.state && kept.state.version === 1 && Array.isArray(kept.contents) ? kept : null;
  } catch {
    return null;
  }
}
let last = "";
export function keep(state: State, contents: Content[]) {
  const room = state.room && { ...state.room, guestQr: [] };
  const playlist = { ...state.playlist, items: state.playlist.items.filter((item) => item.type !== "qr") };
  const kept = { state: { ...state, room, playlist, present: null, call: null, share: null }, contents: contents.filter((c) => c.type !== "qr") };
  // Written only when something changed: flash memory wears.
  const same = JSON.stringify({ ...kept, state: { ...kept.state, at: 0 } });
  if (same === last) return;
  last = same;
  const text = JSON.stringify(kept);
  if (text.length > MAX || !write(KEY, text)) write(KEY, JSON.stringify({ ...kept, contents: [] }));
}
export function forget() {
  last = "";
  try {
    localStorage.removeItem(KEY);
  } catch {}
  const worker = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (worker) worker.postMessage("forget");
}
