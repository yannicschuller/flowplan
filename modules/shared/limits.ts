// How big a call without a media server gets and what it sends (#952,
// decisions of epic #956). Peer to peer (a mesh) every participant sends
// their audio and video to each of the others, so the upload grows with
// every person:
//
//   up to 3 people   video in full quality (720p, 30 fps);
//   4 to 6           video in lower quality (360p, 15 fps) – no simulcast in a
//                    mesh, the sender itself sends less;
//   7 and more       audio only (no camera, no screen), with a hint for
//                    administrators that a media server (LiveKit, #954)
//                    carries larger calls.
// At most CALL_MAX_PEOPLE are in one call at all (audio only by then).
// Pure: the server's join and the browser's call screen read the same.

export const CALL_REDUCED_FROM = 4;
export const CALL_AUDIO_ONLY_FROM = 7;
export const CALL_MAX_PEOPLE = 12;

export type CallMode = "full" | "reduced" | "audio";
// With the media server (#954, modules/instance/media-config.ts) every browser
// sends once, in layers (simulcast), and receives only what it shows: the
// call stays "full" whatever its size.
export const callMode = (people: number, mediaServer = false): CallMode =>
  mediaServer ? "full" : people >= CALL_AUDIO_ONLY_FROM ? "audio" : people >= CALL_REDUCED_FROM ? "reduced" : "full";

// What a camera sends in a mode: the constraints for getUserMedia /
// applyConstraints and the encoder's ceiling (RTCRtpSender.setParameters).
// null: no video at all.
export type VideoQuality = { width: number; height: number; frameRate: number; maxBitrate: number };
export const CAMERA_QUALITY = {
  full: { width: 1280, height: 720, frameRate: 30, maxBitrate: 1_200_000 },
  reduced: { width: 640, height: 360, frameRate: 15, maxBitrate: 350_000 },
  audio: null,
} satisfies Record<CallMode, VideoQuality | null>;
// A shared screen: sharp text matters more than motion.
export const SCREEN_QUALITY = {
  full: { width: 1920, height: 1080, frameRate: 15, maxBitrate: 2_000_000 },
  reduced: { width: 1280, height: 720, frameRate: 8, maxBitrate: 800_000 },
  audio: null,
} satisfies Record<CallMode, VideoQuality | null>;
export const videoAllowed = (mode: CallMode) => mode !== "audio";
// Screens shared at once in one room of a call (a main or an added device,
// a guest): each sharer sends one more video – peer to peer to everyone –,
// so a few, not all.
export const CALL_MAX_SCREENS = 3;
export const SCREENS_FULL = "Es teilen schon drei ihren Bildschirm – mehr gehen nicht gleichzeitig.";
export const screensFull = (sharing: number) => sharing >= CALL_MAX_SCREENS;
// Whether one more person may join a call of `people`.
// `max`: callMaxPeople() of modules/instance/media-config.ts with a media server.
export const callHasRoom = (people: number, max = CALL_MAX_PEOPLE) => people < max;

// A person in a call on more than one device (modules/calls/store.ts
// "Devices"): at most CALL_MAX_DEVICES devices per person – their main one
// and up to two added beside it.
//   The call's size (callHasRoom, "Der Anruf ist voll") counts every
//   device: each is a connection the others (peer to peer) or the media
//   server carry.
//   The mode (callMode: full, reduced, audio only) counts people, and an
//   added device only while it sends something (microphone, camera or
//   screen): a second device that only shows the call, or shares the
//   whiteboard by looking at it, does not make the others' video smaller.
export const CALL_MAX_DEVICES = 3;
type Sends = { mic: boolean; cam: boolean; screen: boolean };
export const deviceSends = (media: Sends) => media.mic || media.cam || media.screen;
export const callLoad = (people: readonly { devices?: readonly { media: Sends }[] }[]) =>
  people.length + people.reduce((n, p) => n + (p.devices ?? []).filter((d) => deviceSends(d.media)).length, 0);
