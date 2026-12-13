// The server API of LiveKit, the optional media server of calls (#954),
// behind MediaServerApi so tests use a local stand-in (setMediaServerApi) and
// never the network. Cut out of modules/calls/livekit.ts (which re-exports
// it) so the administration's media server check (media-status.ts) can ping
// the server without importing the calls.
import { EgressClient, EncodedFileOutput, EncodedFileType, RoomServiceClient, TrackSource, TrackType } from "livekit-server-sdk";
import { mediaServerConfig, type MediaServerConfig } from "./media-config";

export type EgressStarted = { egressId: string };
export type MediaServerApi = {
  // Speaking granted or taken back while connected.
  setPublish(room: string, identity: string, speaker: boolean): Promise<void>;
  // Out of the room at once (removed by a moderator, rights lost).
  remove(room: string, identity: string): Promise<void>;
  // Every microphone of the room muted (the participants may unmute).
  muteAll(room: string, except: string): Promise<void>;
  // A room composite recording into the shared folder: MP4 (video and
  // audio) or OGG (audio only); `file` is the name in that folder.
  startRecording(room: string, file: string, audioOnly: boolean): Promise<EgressStarted>;
  stopRecording(egressId: string): Promise<void>;
  // Reachable, and the rooms running there.
  ping(): Promise<{ rooms: number }>;
};

function realApi(config: MediaServerConfig): MediaServerApi {
  const rooms = new RoomServiceClient(config.apiUrl, config.apiKey, config.apiSecret);
  const egress = new EgressClient(config.apiUrl, config.apiKey, config.apiSecret);
  return {
    async setPublish(room, identity, speaker) {
      await rooms.updateParticipant(room, identity, {
        permission: {
          canSubscribe: true,
          canPublish: speaker,
          canPublishData: false,
          canPublishSources: speaker ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : [],
        },
      });
    },
    async remove(room, identity) {
      await rooms.removeParticipant(room, identity);
    },
    async muteAll(room, except) {
      for (const p of await rooms.listParticipants(room)) {
        if (p.identity === except) continue;
        for (const track of p.tracks) if (track.type === TrackType.AUDIO && track.source === TrackSource.MICROPHONE && !track.muted) await rooms.mutePublishedTrack(room, p.identity, track.sid, true);
      }
    },
    async startRecording(room, file, audioOnly) {
      if (!config.egress) throw new Error("Egress not configured");
      const output = new EncodedFileOutput({ fileType: audioOnly ? EncodedFileType.OGG : EncodedFileType.MP4, filepath: `${config.egress.path}/${file}` });
      const info = await egress.startRoomCompositeEgress(room, { file: output }, { layout: "grid", audioOnly });
      return { egressId: info.egressId };
    },
    async stopRecording(egressId) {
      await egress.stopEgress(egressId);
    },
    async ping() {
      return { rooms: (await rooms.listRooms()).length };
    },
  };
}

const runtime: typeof globalThis & { flowplanMediaApi?: MediaServerApi | null } = globalThis;
// Tests: a local stand-in (null: back to LiveKit's).
export function setMediaServerApi(api: MediaServerApi | null) {
  runtime.flowplanMediaApi = api;
}
export function mediaServerApi(): MediaServerApi | null {
  if (runtime.flowplanMediaApi) return runtime.flowplanMediaApi;
  const config = mediaServerConfig();
  return config ? realApi(config) : null;
}
