// The media server's client for tests (tests/calls-session.test.ts puts it in
// place of "livekit-client"): what components/calls/livekit-transport.ts uses
// of it, and how it treats the tracks sent – a broken connection stops them
// unless `stopLocalTrackOnUnpublish` is off, a disconnect unless it is told not to.
type LocalTrack = { readyState: string; stop: () => void };
export const ConnectionQuality = { Excellent: "excellent", Good: "good", Poor: "poor", Lost: "lost" } as const;
export const VideoQuality = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
export const Track = { Source: { Microphone: "microphone", Camera: "camera", ScreenShare: "screen_share", ScreenShareAudio: "screen_share_audio" }, Kind: { Audio: "audio", Video: "video" } } as const;
export class LocalVideoTrack {}
export const RoomEvent = new Proxy({} as Record<string, string>, { get: (_, name) => String(name) });
export class Room {
  static all: Room[] = [];
  // The media server is away: no connection comes about.
  static away = false;
  // Publishing takes until `publish` is called (null: it is done at once).
  static slow: (() => void)[] | null = null;
  // Who else is in the room, by identity.
  static others = new Map<string, unknown>();
  static publish() {
    const waiting = Room.slow ?? [];
    Room.slow = null;
    for (const go of waiting) go();
  }
  state = "disconnected";
  tokens: string[] = [];
  sent: LocalTrack[] = [];
  remoteParticipants = new Map(Room.others);
  activeSpeakers = [];
  serverInfo = undefined;
  private handlers = new Map<string, (() => void)[]>();
  constructor(readonly options: { stopLocalTrackOnUnpublish?: boolean; disconnectOnPageLeave?: boolean } = {}) {
    Room.all.push(this);
  }
  on(event: string, handler: () => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }
  private emit(event: string) {
    for (const handler of this.handlers.get(event) ?? []) handler();
  }
  async connect(_url: string, token: string) {
    this.tokens.push(token);
    if (Room.away) throw new Error("could not establish signal connection");
    this.state = "connected";
    this.emit("ConnectionStateChanged");
  }
  async disconnect(stopTracks = true) {
    this.gone(stopTracks);
  }
  // The client restores a connection that broke off by itself.
  stumble() {
    this.state = "reconnecting";
    this.emit("ConnectionStateChanged");
  }
  recover() {
    this.state = "connected";
    this.emit("ConnectionStateChanged");
    this.emit("Reconnected");
  }
  // The connection breaks off, and its own tries to restore it are over.
  lose() {
    this.gone(this.options.stopLocalTrackOnUnpublish ?? true);
  }
  private gone(stopTracks: boolean) {
    if (this.state === "disconnected") return;
    if (stopTracks) for (const track of this.sent) track.stop();
    this.sent = [];
    this.state = "disconnected";
    this.emit("ConnectionStateChanged");
    this.emit("Disconnected");
  }
  localParticipant = {
    connectionQuality: "unknown",
    trackPublications: new Map(),
    publishTrack: async (track: LocalTrack) => {
      if (Room.slow) await new Promise<void>((resolve) => Room.slow!.push(resolve));
      if (this.state !== "connected") throw new Error("engine closed");
      this.sent.push(track);
    },
    unpublishTrack: async (track: LocalTrack, stop = true) => {
      // One publication of it, as the client does.
      const at = this.sent.indexOf(track);
      if (at >= 0) this.sent.splice(at, 1);
      if (stop) track.stop();
    },
    getTrackPublication: () => undefined,
  };
}
