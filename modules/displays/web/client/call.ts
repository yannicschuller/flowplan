// The call the room is in and the laptop's screen it shows (§8). The media
// server's client is a file of its own (live.ts), loaded when it is needed.
// The room joins with its microphone and camera off: somebody in it switches
// them on, nobody and nothing else does. A call that somebody sent here
// (#1518) it joins by itself, and there the server takes nothing from the
// room before that either (call/speak).
import { address, Failure, failureOf, report, request } from "./api";
import { say } from "./clock";
import { h } from "./dom";
import type { Connect, Live, Seen } from "./live";
import type { CallEvent, Recording, Sent, Share, View } from "./model";

const ALIVE_MS = 15_000,
  CAPTION_MS = 6000,
  // How long a question waits for somebody in the room.
  ASK_MS = 60_000,
  // The next try to join a call that was sent here, and how long a new right
  // may take to arrive.
  AGAIN_MS = 10_000,
  RIGHT_MS = 4000,
  RETRIES = 6;

/* ---------- Loading ---------- */

let version = "";
export function setLiveVersion(v: string) {
  version = v;
}
const loaded: typeof globalThis & { flowplanLive?: Connect } = window;
let loading: Promise<Connect> | null = null;
function live(): Promise<Connect> {
  if (!loading) {
    loading = new Promise<Connect>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `/display/live.js?v=${encodeURIComponent(version)}`;
      script.onload = () => {
        const connect = loaded.flowplanLive;
        // Loaded, but this browser is too old for it.
        if (connect && window.RTCPeerConnection) resolve(connect);
        else reject(new Failure(0, "too_old", say("liveTooOld")));
      };
      script.onerror = () => {
        document.head.removeChild(script);
        reject(new Failure(0, "offline", say("mediaFailed")));
      };
      document.head.appendChild(script);
    });
    loading.catch((error: Failure) => {
      // Too old it stays; a failed request is tried again.
      if (error.code !== "too_old") loading = null;
    });
  }
  return loading;
}
const unreachable = (cause: unknown) => (cause instanceof Failure ? cause : new Failure(0, "media_unreachable", say("mediaFailed")));

/* ---------- Pictures ---------- */

const streams = new WeakMap<MediaStreamTrack, MediaStream>();
function put(video: HTMLVideoElement, track: MediaStreamTrack) {
  let stream = streams.get(track);
  if (!stream) streams.set(track, (stream = new MediaStream([track])));
  if (video.srcObject !== stream) {
    video.srcObject = stream;
    const playing = video.play();
    if (playing) playing.catch(report);
  }
}
function film(className: string) {
  const video = h("video", className);
  // Sound never comes from here (live.ts plays it).
  video.muted = video.autoplay = true;
  video.setAttribute("playsinline", "");
  return video;
}
const write = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};
function button(key: string, label: string, act: () => void, className = "") {
  const el = h("button", className, label);
  el.type = "button";
  el.dataset.key = key;
  el.onclick = act;
  return el;
}

/* ---------- The call ---------- */

type Page = { changed(): void; tell(text: string): void; trouble(failure: Failure): void; share(): Share | null };
// `speak`: the room may ask the server for its microphone and camera.
type Joined = { callId: string; title: string; recording: Recording | null; me: string; speak: boolean };
export class Call {
  // "asking": the call is recorded, and the room has to agree first.
  phase: "none" | "asking" | "joining" | "in" = "none";
  private booking = "";
  private askedAt = 0;
  private call: Joined | null = null;
  private live: Live | null = null;
  private aliveAt = 0;
  private caption: { name: string; text: string; until: number } | null = null;
  // Already answered in this recording's question.
  private answered = false;
  private busy = false;
  private reported = "";
  // The call that was sent here, as the state says; it is (being) joined.
  private sent: Sent | null = null;
  // The entry last tried, or ended here, and when it may be tried again.
  private tried = { id: "", until: 0 };
  // Counts joins: an answer that comes after "Leave" changes nothing.
  private turn = 0;
  constructor(private page: Page) {}

  get key() {
    return `call ${this.phase} ${this.call ? this.call.callId : this.sent ? this.sent.id : this.booking}`;
  }

  // With every state and every second: what was sent here begins by itself
  // and ends with its entry in the state.
  follow(sent: Sent | null) {
    if (this.sent && (!sent || sent.id !== this.sent.id)) {
      if (this.phase === "in") this.over();
      else this.drop();
      this.page.changed();
    }
    if (!sent || this.phase !== "none" || (sent.id === this.tried.id && performance.now() < this.tried.until)) return;
    this.tried = { id: sent.id, until: performance.now() + AGAIN_MS };
    this.sent = sent;
    this.join("").catch(report);
  }
  async join(booking: string, consent = false) {
    if (this.phase === "joining" || this.phase === "in") return;
    const sent = booking ? null : this.sent;
    const turn = ++this.turn;
    this.booking = booking;
    this.sent = sent;
    this.phase = "joining";
    this.page.changed();
    let joined = "";
    try {
      const connect = await live();
      if (turn !== this.turn) return;
      const { data } = await request("POST", "call/join", { body: { ...(sent ? { callId: sent.callId } : { booking }), ...(consent && { consent }) } });
      joined = data.callId;
      if (turn !== this.turn) return this.tellLeft(joined);
      const media = await this.connect(connect, data.media, turn);
      if (turn !== this.turn) {
        media.close();
        return this.tellLeft(joined);
      }
      this.call = { callId: data.callId, title: data.title, recording: data.recording, me: data.me, speak: !!data.sent && !!data.sent.speak };
      this.live = media;
      this.phase = "in";
      this.aliveAt = performance.now();
      this.answered = false;
      this.reported = "";
      media.play();
      this.report();
    } catch (error) {
      if (joined) this.tellLeft(joined);
      if (turn !== this.turn) return;
      const failure = unreachable(error);
      this.drop();
      if (failure.status === 428) {
        this.phase = "asking";
        this.booking = booking;
        this.sent = sent;
        this.askedAt = performance.now();
      } else {
        this.page.trouble(failure);
        this.page.tell(failure.message || say("failed"));
      }
    }
    this.page.changed();
  }
  private connect(connect: Connect, media: { url: string; token: string }, turn: number) {
    return connect(media, {
      change: () => {
        if (turn !== this.turn || !this.live) return;
        this.report();
        this.page.changed();
      },
      lost: () => {
        if (turn === this.turn && this.phase === "in") this.again(turn).catch(report);
      },
    });
  }
  // The connection broke for longer than the client itself bridges, or the
  // server put the room out: the server knows which.
  private async again(turn: number) {
    this.live = null;
    this.page.changed();
    for (let attempt = 0; attempt < RETRIES && turn === this.turn && this.call; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** Math.min(attempt, 4)));
      if (turn !== this.turn || !this.call) return;
      try {
        const connect = await live();
        const { data } = await request("POST", "call/token", { body: { callId: this.call.callId } });
        const media = await this.connect(connect, data.media, turn);
        if (turn !== this.turn) return media.close();
        this.live = media;
        this.reported = "";
        media.play();
        this.report();
        return this.page.changed();
      } catch (error) {
        const { status } = failureOf(error);
        if (status === 410 || status === 401 || status === 403) return this.over();
      }
    }
    if (turn === this.turn) this.leave(say("mediaFailed"));
  }
  private tellLeft(callId: string) {
    request("POST", "call/leave", { body: { callId } }).catch(report);
  }
  leave(text = "") {
    // What was sent here ends with it, also before it began.
    const callId = this.call ? this.call.callId : this.sent ? this.sent.callId : "";
    if (callId) this.tellLeft(callId);
    if (this.sent) this.tried = { id: this.sent.id, until: performance.now() + AGAIN_MS };
    this.drop();
    if (text) this.page.tell(text);
    this.page.changed();
  }
  private over() {
    if (this.phase !== "in") return;
    const text = say(this.sent ? "sentEnded" : "callEnded");
    this.drop();
    this.page.tell(text);
    this.page.changed();
  }
  // Out at once, without a word to anybody (unpaired, or over).
  drop() {
    this.turn++;
    if (this.live) this.live.close();
    this.live = this.call = this.caption = null;
    this.phase = "none";
    this.booking = "";
    this.sent = null;
    this.busy = false;
  }
  // The page goes away: a request that outlives it.
  gone() {
    if (!this.call) return;
    try {
      fetch(address("call/leave"), { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: this.call.callId }) }).catch(report);
    } catch {}
  }

  event(value: CallEvent) {
    if (!this.call || value.callId !== this.call.callId) return;
    if (value.type === "ended") return this.over();
    if (value.type === "captions") this.caption = { name: String(value.name || ""), text: String(value.text || ""), until: performance.now() + CAPTION_MS };
    else if (value.type === "recording") {
      const recording = value.recording || null;
      if (!recording || recording.status !== "asking") this.answered = false;
      this.call.recording = recording;
    }
    this.page.changed();
  }
  // Every second.
  tick() {
    const at = performance.now();
    if (this.phase === "asking" && !this.sent && at - this.askedAt > ASK_MS) this.drop();
    if (this.caption && at > this.caption.until) this.caption = null;
    if (this.phase !== "in" || !this.call || at - this.aliveAt < ALIVE_MS) return;
    this.aliveAt = at;
    const turn = this.turn;
    request("POST", "call/alive", { body: { callId: this.call.callId } }).catch((error: Failure) => {
      if (turn !== this.turn) return;
      if (error.status === 410) this.over();
      else this.page.trouble(error);
    });
  }
  // What the room sends, for the others' lists.
  private report() {
    if (!this.live || !this.call) return;
    const { mic, cam } = this.live.mine();
    const now = `${mic} ${cam}`;
    if (now === this.reported) return;
    this.reported = now;
    request("POST", "call/media", { body: { callId: this.call.callId, mic, cam } }).catch(() => {
      if (this.reported === now) this.reported = "";
    });
  }
  private async set(what: "microphone" | "camera", on: boolean) {
    if (!this.live || this.busy) return;
    this.busy = true;
    this.live.play();
    this.page.changed();
    const turn = this.turn;
    try {
      if (on && !this.live.mine().may) await this.askToSpeak(turn);
      if (turn !== this.turn || !this.live) return;
      await this.live[what](on);
    } catch (error) {
      if (turn !== this.turn) return;
      this.page.tell(error instanceof Failure ? error.message || say("failed") : say(what === "microphone" ? "noMicrophone" : "noCamera"));
    } finally {
      this.busy = false;
      this.report();
      this.page.changed();
    }
  }
  // The press in the room is what the server waits for; the media server
  // tells the page that it may, or the page connects anew with a fresh token.
  private async askToSpeak(turn: number) {
    const { data } = await request("POST", "call/speak", { body: { callId: this.call!.callId } });
    const until = performance.now() + RIGHT_MS;
    while (turn === this.turn && this.live && !this.live.mine().may && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    if (turn !== this.turn || !this.live || this.live.mine().may) return;
    const media = await this.connect(await live(), data.media, turn);
    if (turn !== this.turn) return media.close();
    if (this.live) this.live.close();
    this.live = media;
    media.play();
  }
  private async consent(agree: boolean) {
    if (!this.call) return;
    this.answered = true;
    this.page.changed();
    const turn = this.turn;
    try {
      const { data } = await request("POST", "call/join", { body: { callId: this.call.callId, consent: agree } });
      if (turn === this.turn && this.call) this.call.recording = data.recording;
    } catch (error) {
      if (turn !== this.turn) return;
      this.answered = false;
      const failure = failureOf(error);
      if (failure.status === 410) return this.over();
      this.page.tell(failure.message || say("failed"));
    }
    this.page.changed();
  }

  view(): View {
    if (this.phase === "asking") {
      const booking = this.booking;
      return ask(this.sent ? `${say("sentBy", this.sent.by || say("somebody"))}. ${say("recordedJoin")}` : say("recordedJoin"), button("agree", say("agreeJoin"), () => this.join(booking, true).catch(report), "primary"), button("refuse", say("cancel"), () => this.leave()));
    }
    if (this.phase === "joining") return ask(this.sent ? say("sentComing", this.sent.by || say("somebody")) : say("connecting"), button("refuse", say("cancel"), () => this.leave()));
    const stage = new Stage();
    const question = h("div", "question"),
      asks = h("div", "question-text"),
      caption = h("div", "caption"),
      note = h("div", "call-note"),
      sender = h("div", "call-sender"),
      record = h("div", "recording"),
      code = h("div", "call-code");
    const mic = button("mic", "", () => this.live && this.set("microphone", !this.live.mine().mic).catch(report)),
      cam = button("cam", "", () => this.live && this.set("camera", !this.live.mine().cam).catch(report)),
      stop = button("stop", say("shareStop"), () => stopSharing(this.page)),
      sound = button("sound", say("soundOn"), () => this.live && this.live.play(), "primary"),
      out = button("leave", say(this.sent ? "sentEnd" : "leave"), () => this.leave(), "danger");
    question.appendChild(asks);
    question.appendChild(h("div", "buttons", button("agree", say("agree"), () => this.consent(true).catch(report), "primary"), button("refuse", say("refuse"), () => this.consent(false).catch(report))));
    const update = () => {
      if (!this.call) return;
      const seen: Seen = this.live ? this.live.seen() : { people: [], screens: [], more: 0 };
      const mine = this.live ? this.live.mine() : null;
      // One's own display is no participant worth a tile.
      const watches = !!this.sent && this.sent.listens;
      if (watches) seen.people = seen.people.filter((p) => p.id !== this.call!.me);
      stage.update(seen);
      sender.hidden = !this.sent;
      if (this.sent) write(sender, say("sentBy", this.sent.by || say("somebody")));
      sound.hidden = !this.live || this.live.sounds();
      const { recording } = this.call;
      const asking = !!recording && recording.status === "asking" && !this.answered;
      question.hidden = !asking;
      if (asking) write(asks, say("recordingAsk", recording!.by || say("somebody")));
      record.hidden = !recording || recording.status === "asking";
      write(record, say("recording"));
      caption.hidden = !this.caption;
      if (this.caption) write(caption, `${this.caption.name}: ${this.caption.text}`);
      const said = !this.live ? say("reconnecting") : watches ? say("sentWatches") : mine && !mine.may ? say(this.call.speak ? "sentQuiet" : "listensOnly") : seen.people.length < 2 && !seen.screens.length ? say("alone") : "";
      note.hidden = !said;
      write(note, said);
      mic.hidden = cam.hidden = !mine || !(mine.may || this.call.speak);
      mic.disabled = cam.disabled = this.busy;
      if (mine) {
        write(mic, say(mine.mic ? "micOff" : "micOn"));
        write(cam, say(mine.cam ? "camOff" : "camOn"));
        mic.className = mine.mic ? "on" : "";
        cam.className = mine.cam ? "on" : "";
      }
      stop.hidden = !seen.screens.some((s) => s.own);
      const share = this.page.share();
      code.hidden = !share || !stop.hidden;
      if (share) write(code, say("shareShort", shareAddress(share), shareCode(share)));
    };
    update();
    return { el: h("div", "call", h("div", "call-stage", stage.el, caption, question), h("div", "call-bar", h("div", "buttons", sound, mic, cam, stop, out), record, sender, note, code)), tick: update };
  }
  get title() {
    return this.call ? this.call.title : "";
  }
}
const ask = (text: string, ...buttons: HTMLElement[]): View => ({ el: h("div", "ask", h("div", "ask-text", text), h("div", "buttons", ...buttons)) });

// The people, and – large – a screen somebody shares.
class Stage {
  el = h("div", "stage-people");
  private large = h("div", "shared-screen");
  private grid = h("div", "cast");
  private more = h("div", "seat more");
  private tiles = new Map<string, { el: HTMLElement; video: HTMLVideoElement; name: HTMLElement; face: HTMLElement }>();
  private screen = film("fill");
  private label = h("div", "seat-name");
  constructor() {
    this.large.appendChild(this.screen);
    this.large.appendChild(this.label);
    this.el.appendChild(this.large);
    this.el.appendChild(this.grid);
  }
  update({ people, screens, more }: Seen) {
    // The latest one.
    const screen = screens[screens.length - 1];
    this.large.hidden = !screen;
    this.el.classList.toggle("shared", !!screen);
    if (screen) {
      put(this.screen, screen.track);
      write(this.label, screen.name);
    }
    const ids = new Set(people.map((p) => p.id));
    this.tiles.forEach((tile, id) => {
      if (ids.has(id)) return;
      this.grid.removeChild(tile.el);
      this.tiles.delete(id);
    });
    for (const person of people) {
      let tile = this.tiles.get(person.id);
      if (!tile) {
        const video = film("camera"),
          name = h("div", "seat-name"),
          face = h("div", "face");
        tile = { el: h("div", "seat", h("div", "seat-in", face, video, name)), video, name, face };
        this.tiles.set(person.id, tile);
        this.grid.appendChild(tile.el);
      }
      write(tile.name, person.name);
      write(tile.face, initials(person.name));
      tile.el.classList.toggle("speaking", person.speaking);
      tile.video.hidden = !person.camera;
      if (person.camera) put(tile.video, person.camera);
      else if (tile.video.srcObject) tile.video.srcObject = null;
    }
    if (more) {
      write(this.more, `+${more}`);
      this.grid.appendChild(this.more);
    } else if (this.more.parentNode) this.grid.removeChild(this.more);
    const count = people.length + (more ? 1 : 0);
    // Beside a screen one column, else as square as it gets.
    const columns = screen ? 1 : Math.max(1, Math.ceil(Math.sqrt(count)));
    this.grid.style.setProperty("--columns", String(columns));
    this.grid.style.setProperty("--rows", String(Math.max(screen ? 4 : 1, Math.ceil(count / columns))));
  }
}
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] || "")
    .join("")
    .toUpperCase();

/* ---------- A laptop's screen ---------- */

export const shareAddress = (share: Share) => share.url.replace(/^https?:\/\//, "").replace(/\/[^/]*$/, "");
export const shareCode = (share: Share) => share.code.replace(/^(.{4})(.{4})$/, "$1 $2");
function stopSharing(page: Page) {
  request("POST", "share/stop", { body: {} }).catch((error: Failure) => {
    page.trouble(error);
    page.tell(error.message || say("failed"));
  });
}
// The media room a token opens: the token itself is new with every read.
function roomOf(token: string): string {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return String(JSON.parse(atob(part)).video.room);
  } catch {
    return token;
  }
}
export class Watch {
  private live: Live | null = null;
  private room = "";
  private failed = "";
  private turn = 0;
  private retryAt = 0;
  private media: { url: string; token: string } | null = null;
  // `ask`: a fresh state, and with it a fresh token.
  constructor(
    private page: Page,
    private ask: () => void,
  ) {}
  get key() {
    return `share ${this.room}`;
  }
  // With every state: who shares now.
  follow(share: Share | null) {
    const media = share && share.active ? share.active.media : null;
    const room = media ? roomOf(media.token) : "";
    this.media = media;
    if (room === this.room) return;
    this.drop();
    this.media = media;
    this.room = room;
    if (media) this.connect().catch(report);
  }
  tick() {
    if (!this.retryAt || performance.now() < this.retryAt) return;
    this.retryAt = 0;
    this.connect().catch(report);
  }
  private async connect() {
    const { media } = this;
    if (!media) return;
    const turn = ++this.turn;
    const later = () => {
      if (turn !== this.turn) return;
      this.live = null;
      this.retryAt = performance.now() + 5000;
      this.ask();
      this.page.changed();
    };
    try {
      const connect = await live();
      const watching = await connect(media, { change: () => turn === this.turn && this.page.changed(), lost: later });
      if (turn !== this.turn) return watching.close();
      this.live = watching;
      this.failed = "";
      this.page.changed();
    } catch (error) {
      const failure = unreachable(error);
      if (turn === this.turn) this.failed = failure.message;
      if (failure.code === "too_old") this.page.changed();
      else later();
    }
  }
  drop() {
    this.turn++;
    if (this.live) this.live.close();
    this.live = this.media = null;
    this.room = this.failed = "";
    this.retryAt = 0;
  }
  view(name: string): View {
    const video = film("fill"),
      note = h("div", "ask-text"),
      waiting = h("div", "ask", note);
    const update = () => {
      const screen = this.live ? this.live.seen().screens[0] : undefined;
      video.hidden = !screen;
      waiting.hidden = !!screen;
      if (screen) put(video, screen.track);
      else write(note, this.failed || say("screenSoon"));
    };
    update();
    return { el: h("div", "watch", h("div", "watch-screen", video, waiting), h("div", "call-bar", h("div", "buttons", button("stop", say("shareStop"), () => stopSharing(this.page))), h("div", "call-note", name))), tick: update };
  }
}
