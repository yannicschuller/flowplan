// The device check before joining a call (components/calls/device-check.tsx)
// and the waiting room's notice (components/calls/waiting-room.tsx): the
// parts without a browser, so tests reach them.

// How one joins: microphone and camera on or off. The documented default
// is muted with the camera off; the last choice is remembered per device
// (the browser's storage, members only – a guest's page keeps nothing).
export type JoinMedia = { mic: boolean; cam: boolean };
export const JOIN_DEFAULT: JoinMedia = { mic: false, cam: false };
export const JOIN_KEY = "flowplan-call-join";

// A stored choice read back: anything odd counts as the default.
export function parseJoinMedia(raw: string | null | undefined): JoinMedia {
  if (!raw || raw.length > 200) return { ...JOIN_DEFAULT };
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== "object") return { ...JOIN_DEFAULT };
    return { mic: value.mic === true, cam: value.cam === true };
  } catch {
    return { ...JOIN_DEFAULT };
  }
}

// The level meter: the loudness of one frame of time-domain samples
// (AnalyserNode.getByteTimeDomainData, silence at 128) as 0…1 – the
// root mean square, raised so speech fills the bar without shouting.
export function audioLevel(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.max(0, Math.min(1, rms * 4));
}
// The meter's bars lit for a level (`bars` in all).
export const litBars = (level: number, bars: number) => Math.max(0, Math.min(bars, Math.round(level * bars)));

// The waiting room: who waits now that was not waiting at the last look
// (`known`: the ids seen waiting before). Their names, in order.
export type WaitingGuest = { id: string; name: string; state: string };
export function newlyWaiting(known: ReadonlySet<string>, guests: readonly WaitingGuest[]): WaitingGuest[] {
  return guests.filter((g) => g.state === "waiting" && !known.has(g.id));
}
// Whether the notice may make a sound: the person's notification sound is
// on and they do not want to be left alone right now.
export const chimeAllowed = (sound: string, silenced: boolean) => sound !== "off" && !silenced;
