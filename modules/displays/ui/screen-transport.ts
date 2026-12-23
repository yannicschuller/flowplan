// The laptop's side of sharing its screen to a display (#1477,
// modules/displays/ui/share-screen.tsx): one track to the media server,
// nothing received. Loaded with livekit-client only when somebody shares.
import { Room, RoomEvent, Track } from "livekit-client";

export type ScreenMedia = { url: string; token: string };
export type ScreenTransport = { move: (media: ScreenMedia) => Promise<void>; close: () => void };

// `onLost`: the media server closed the connection (stopped at the display)
// or could not be reached any more.
export async function screenTransport(media: ScreenMedia, track: MediaStreamTrack, onLost: () => void): Promise<ScreenTransport> {
  let current: Room | null = null;
  let closed = false;
  const connect = async ({ url, token }: ScreenMedia) => {
    const room = new Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: true });
    room.on(RoomEvent.Disconnected, () => {
      if (current === room && !closed) onLost();
    });
    await room.connect(url, token, { autoSubscribe: false });
    if (closed) return await room.disconnect();
    // Text stays sharp: detail before motion (as the calls' screens). The
    // page keeps the track when it moves to another room.
    await room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShare, simulcast: false, screenShareEncoding: { maxBitrate: 4_000_000, maxFramerate: 15 } });
    current = room;
  };
  await connect(media);
  return {
    async move(next) {
      const before = current;
      current = null;
      await before?.disconnect(false);
      await connect(next);
    },
    close() {
      closed = true;
      current?.disconnect().catch(console.error);
    },
  };
}
