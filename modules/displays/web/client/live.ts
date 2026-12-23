// The media server's side of the display in a browser (§8): a call the room
// is in, or a laptop's screen it watches. A file of its own
// (public/display/live.js), loaded with the first call or screen – LiveKit's
// client is ten times the size of the page. It draws nothing and has no
// texts: call.ts asks for the people and screens and shows them.
import { Room, RoomEvent, Track, VideoQuality, type Participant, type RemoteTrack } from "livekit-client";
import type { JsonValue } from "@/modules/shared/json-value";
import { isText, report } from "./api";

export type Person = { id: string; name: string; speaking: boolean; camera: MediaStreamTrack | null };
export type Screen = { id: string; name: string; own: boolean; track: MediaStreamTrack };
export type Seen = { people: Person[]; screens: Screen[]; more: number };
export type Live = {
  seen(): Seen;
  // What the room sends; `may`: whether it may speak (a webinar: no).
  mine(): { mic: boolean; cam: boolean; may: boolean };
  microphone(on: boolean): Promise<void>;
  camera(on: boolean): Promise<void>;
  // Whether the browser plays sound yet.
  sounds(): boolean;
  // After a press: browsers hold sound back until then.
  play(): void;
  close(): void;
};
export type Connect = (media: { url: string; token: string }, on: { change(): void; lost(): void }) => Promise<Live>;

// More cameras than this nobody recognises, and a television decodes.
const CAMERAS = 9;
type Meta = { person?: JsonValue };
function personOf(p: Participant): string {
  try {
    const { person }: Meta = JSON.parse(p.metadata || "{}");
    if (isText(person) && person) return person;
  } catch {}
  return p.identity;
}

const connect: Connect = async (media, on) => {
  const room = new Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: true });
  const sounds = new Map<RemoteTrack, HTMLMediaElement>();
  // Who spoke last: with many people their cameras are the ones shown.
  const spoke = new Map<string, number>();
  let shown = new Set<string>();
  let closed = false;

  const others = () => Array.from(room.remoteParticipants.values());
  function decide() {
    const cameras = others().filter((p) => p.getTrackPublication(Track.Source.Camera));
    const order = cameras.slice().sort((a, b) => (spoke.get(b.identity) || 0) - (spoke.get(a.identity) || 0));
    shown = new Set((cameras.length > CAMERAS ? order.slice(0, CAMERAS) : cameras).map((p) => p.identity));
    for (const p of others())
      p.trackPublications.forEach((pub) => {
        const wanted = pub.source !== Track.Source.Camera || shown.has(p.identity);
        pub.setSubscribed(wanted);
        if (wanted && pub.kind === Track.Kind.Video) pub.setVideoQuality(pub.source === Track.Source.ScreenShare || cameras.length < 3 ? VideoQuality.HIGH : VideoQuality.MEDIUM);
      });
  }
  const change = () => {
    if (!closed) on.change();
  };
  const redo = () => {
    if (closed) return;
    decide();
    on.change();
  };
  room
    .on(RoomEvent.TrackPublished, redo)
    .on(RoomEvent.TrackUnpublished, redo)
    .on(RoomEvent.ParticipantConnected, redo)
    .on(RoomEvent.ParticipantDisconnected, redo)
    .on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Audio) {
        const el = track.attach();
        sounds.set(track, el);
        document.body.appendChild(el);
      }
      change();
    })
    .on(RoomEvent.TrackUnsubscribed, (track) => {
      for (const el of track.detach()) if (el.parentNode) el.parentNode.removeChild(el);
      sounds.delete(track);
      change();
    })
    .on(RoomEvent.TrackMuted, change)
    .on(RoomEvent.TrackUnmuted, change)
    .on(RoomEvent.LocalTrackPublished, change)
    .on(RoomEvent.LocalTrackUnpublished, change)
    .on(RoomEvent.ParticipantPermissionsChanged, change)
    .on(RoomEvent.AudioPlaybackStatusChanged, change)
    .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      for (const p of speakers) spoke.set(p.identity, Date.now());
      if (speakers.some((p) => p !== room.localParticipant && !shown.has(p.identity))) redo();
      else change();
    })
    .on(RoomEvent.Disconnected, () => {
      for (const el of Array.from(sounds.values())) if (el.parentNode) el.parentNode.removeChild(el);
      sounds.clear();
      if (closed) return;
      closed = true;
      on.lost();
    });

  try {
    await room.connect(media.url, media.token, { autoSubscribe: false });
  } catch (error) {
    // Said by the caller, not by `lost`.
    closed = true;
    room.disconnect().catch(report);
    throw error;
  }
  decide();

  const video = (p: Participant, source: Track.Source) => {
    const pub = p.getTrackPublication(source);
    return pub && !pub.isMuted && pub.track ? pub.track.mediaStreamTrack || null : null;
  };
  return {
    seen() {
      const me = room.localParticipant;
      const mine = personOf(me);
      // Several devices of a person are one.
      const people = new Map<string, Person>();
      const screens: Screen[] = [];
      const everybody: Participant[] = [me, ...others()];
      let more = 0;
      for (const p of everybody) {
        const id = personOf(p);
        const camera = video(p, Track.Source.Camera);
        const known = people.get(id);
        if (known) {
          known.speaking = known.speaking || p.isSpeaking;
          known.camera = known.camera || camera;
        } else people.set(id, { id, name: p.name || "", speaking: p.isSpeaking, camera });
        const track = video(p, Track.Source.ScreenShare);
        if (track) screens.push({ id: p.identity, name: p.name || "", own: id === mine, track });
      }
      let list = Array.from(people.values());
      if (list.length > CAMERAS) {
        // Cameras first; the others are counted.
        const seen = list.filter((p) => p.camera).concat(list.filter((p) => !p.camera)).slice(0, CAMERAS);
        more = list.length - seen.length;
        list = list.filter((p) => seen.indexOf(p) >= 0);
      }
      return { people: list, screens, more };
    },
    mine() {
      const me = room.localParticipant;
      return { mic: me.isMicrophoneEnabled, cam: me.isCameraEnabled, may: !me.permissions || me.permissions.canPublish };
    },
    async microphone(enabled) {
      await room.localParticipant.setMicrophoneEnabled(enabled);
    },
    async camera(enabled) {
      await room.localParticipant.setCameraEnabled(enabled);
    },
    sounds: () => room.canPlaybackAudio,
    play() {
      room.startAudio().catch(report);
    },
    close() {
      closed = true;
      room.disconnect().catch(report);
    },
  };
};
const page: typeof globalThis & { flowplanLive?: Connect } = window;
page.flowplanLive = connect;
