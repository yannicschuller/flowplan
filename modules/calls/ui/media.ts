// The local media of a call (#952): microphone, camera, screen and the
// devices to choose from; the person's settings of this device (camera
// effect, stronger noise suppression, the screen's sound) and their own
// background picture, kept only here.
//
// Camera effects (blur, a picture behind the person): where the platform
// blurs itself (the camera's own "backgroundBlur" – Windows Studio Effects,
// macOS, some Chromebooks) that is used for a blur; everything else is drawn
// in the page (modules/calls/ui/effects.ts, modules/calls/video-effects.ts).
import { z } from "zod";
import type { DeviceChoice, Device } from "@/modules/document-model/call-session-types";
export type { DeviceChoice, Device } from "@/modules/document-model/call-session-types";
import { CAMERA_QUALITY, SCREEN_QUALITY, type CallMode } from "@/modules/shared/limits";
import { NO_EFFECT, parseEffect, type VideoEffect } from "@/modules/calls/video-effects";

const CHOICE_KEY = "flowplan-call-devices";
const deviceId = z.string().max(299).optional().catch(undefined);
const storedDevices = z.object({ audioinput: deviceId, videoinput: deviceId, audiooutput: deviceId });
export function readDeviceChoice(): DeviceChoice {
  try {
    const { audioinput, videoinput, audiooutput } = storedDevices.parse(JSON.parse(localStorage.getItem(CHOICE_KEY) || "{}"));
    return { audioinput, videoinput, audiooutput };
  } catch {
    return {};
  }
}
export function writeDeviceChoice(choice: DeviceChoice) {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {}
}

export async function listDevices(): Promise<Device[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "audioinput" || d.kind === "videoinput" || d.kind === "audiooutput")
    .filter((d) => d.deviceId)
    .map((d, i) => ({ id: d.deviceId, kind: d.kind, label: d.label || `${d.kind} ${i + 1}` }));
}

export function mediaSupported() {
  return globalThis.RTCPeerConnection !== undefined && !!globalThis.navigator?.mediaDevices?.getUserMedia;
}
export const screenSupported = () => z.util.getParsedType(globalThis.navigator?.mediaDevices?.getDisplayMedia) === "function";

export async function microphone(deviceId?: string): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { ...(!!deviceId && { deviceId: { exact: deviceId } }), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return stream.getAudioTracks()[0];
}
export async function camera(mode: CallMode, deviceId?: string): Promise<MediaStreamTrack> {
  const q = CAMERA_QUALITY[mode] ?? CAMERA_QUALITY.reduced!;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { ...(!!deviceId && { deviceId: { exact: deviceId } }), width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } },
  });
  return stream.getVideoTracks()[0];
}
// The screen, with its sound where the browser shares it (a tab's sound in
// Chromium, the whole system's on Windows and ChromeOS) and `audio` asks.
// Browsers that cannot share sound give the picture alone; one that refuses
// the question itself is asked again without it (never after "Cancel").
export type ScreenCapture = { video: MediaStreamTrack; audio: MediaStreamTrack | null };
export async function screen(mode: CallMode, audio = false): Promise<ScreenCapture> {
  const q = SCREEN_QUALITY[mode] ?? SCREEN_QUALITY.reduced!;
  const video = { width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } };
  // The call's own sound stays out where the browser can (restrictOwnAudio,
  // Chromium), else the others would hear themselves.
  const sound = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false, restrictOwnAudio: true };
  const withAudio = { video, audio: sound, systemAudio: "include" } as const;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(audio ? withAudio : { video, audio: false });
  } catch (e) {
    const name = z.object({ name: z.string() }).safeParse(e).data?.name;
    if (!audio || name === "NotAllowedError" || name === "AbortError" || name === "NotReadableError") throw e;
    stream = await navigator.mediaDevices.getDisplayMedia({ video, audio: false });
  }
  const track = stream.getVideoTracks()[0];
  // Text on a shared screen: sharpness over motion.
  if ("contentHint" in track) track.contentHint = "detail";
  const audioTrack = stream.getAudioTracks()[0] ?? null;
  if (audioTrack && "contentHint" in audioTrack) audioTrack.contentHint = "music";
  return { video: track, audio: audioTrack };
}
// A camera already running follows the call's size.
export async function fitCamera(track: MediaStreamTrack, mode: CallMode) {
  const q = CAMERA_QUALITY[mode];
  if (!q) return;
  try {
    await track.applyConstraints({ width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.frameRate, max: q.frameRate } });
  } catch {}
}

// The platform's own blur, when the camera offers it.
export async function nativeBlur(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  const capabilities = track.getCapabilities?.();
  if (!capabilities || !("backgroundBlur" in capabilities)) return false;
  if (!Array.isArray(capabilities.backgroundBlur) || !capabilities.backgroundBlur.includes(on)) return false;
  try {
    const constraints: MediaTrackConstraints & { backgroundBlur: boolean } = { backgroundBlur: on };
    await track.applyConstraints(constraints);
    return true;
  } catch {
    return false;
  }
}

// Where remote audio plays (a chosen speaker, where the browser can).
export async function playOn(element: HTMLMediaElement, deviceId: string | undefined) {
  if (!deviceId || z.util.getParsedType(element.setSinkId) !== "function") return;
  try {
    await element.setSinkId(deviceId);
  } catch {}
}
export const outputSelectable = () => globalThis.HTMLMediaElement !== undefined && "setSinkId" in HTMLMediaElement.prototype;

// This device's settings for calls: the camera's effect, the stronger noise
// suppression (off by default) and whether a shared screen sends its sound
// (on by default). Only a convenience: an empty or blocked storage gives the
// defaults.
export type CallPrefs = { effect: VideoEffect; noise: boolean; shareAudio: boolean };
const PREFS_KEY = "flowplan-call-prefs";
const storedPrefs = z.object({ effect: z.unknown().optional(), noise: z.boolean().catch(false), shareAudio: z.boolean().catch(true) });
export function readCallPrefs(): CallPrefs {
  try {
    const value = storedPrefs.parse(JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"));
    return { effect: parseEffect(value.effect), noise: value.noise, shareAudio: value.shareAudio };
  } catch {
    return { effect: NO_EFFECT, noise: false, shareAudio: true };
  }
}
export function writeCallPrefs(prefs: CallPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

// The person's own background picture: on this device only (IndexedDB),
// never uploaded – made smaller first (at most 1920 × 1080, JPEG).
const DB = "flowplan-calls";
const STORE = "backgrounds";
function backgroundsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function backgroundStore<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await backgroundsDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = act(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
export async function readOwnBackground(): Promise<Blob | null> {
  try {
    const value = await backgroundStore<unknown>("readonly", (s) => s.get("own"));
    return value instanceof Blob ? value : null;
  } catch {
    return null;
  }
}
export async function saveOwnBackground(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / bitmap.width, 1080 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", 0.85));
  await backgroundStore("readwrite", (s) => s.put(blob, "own"));
  return blob;
}
export async function removeOwnBackground() {
  try {
    await backgroundStore("readwrite", (s) => s.delete("own"));
  } catch {}
}
