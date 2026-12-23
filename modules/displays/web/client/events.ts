// The event stream (§3), read with fetch: an EventSource hides the comments
// that are the sign of life, and reconnects without growing pauses. The
// stream only says "read again"; while it is down main.ts reads by itself.
import { address, report } from "./api";

const SILENCE_MS = 60_000,
  FIRST_MS = 1000,
  LONGEST_MS = 60_000;

export class Events {
  connected = false;
  private control: AbortController | null = null;
  private heard = 0;
  private opened = 0;
  private attempts = 0;
  private again = 0;
  private wanted = false;
  constructor(
    private receive: (event: string, data: any) => void,
    // Opened or refused: what changed before it stood was told to nobody,
    // and why it is refused says the state.
    private ask: () => void,
  ) {}
  start() {
    this.wanted = true;
    this.attempts = 0;
    this.again = 0;
  }
  stop() {
    this.wanted = false;
    this.close();
  }
  private close() {
    this.connected = false;
    if (this.control) this.control.abort();
    this.control = null;
  }
  // Called every second: opens, and gives up a silent stream.
  tick() {
    const at = performance.now();
    if (!this.wanted) return;
    if (this.control) {
      if (at - this.heard > SILENCE_MS) this.close();
    } else if (at >= this.again) this.open().catch(report);
  }
  private async open() {
    const control = (this.control = new AbortController());
    this.heard = this.opened = performance.now();
    try {
      const response = await fetch(address("events"), { credentials: "same-origin", cache: "no-store", headers: { Accept: "text/event-stream" }, signal: control.signal });
      if (response.status === 401 || response.status === 403) return this.ask();
      if (!response.ok || !response.body) throw new Error();
      this.connected = true;
      this.heard = performance.now();
      this.ask();
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let rest = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        this.heard = performance.now();
        rest = (rest + decoder.decode(value, { stream: true })).replace(/\r\n?/g, "\n");
        const parts = rest.split("\n\n");
        rest = parts.pop()!;
        for (const part of parts) this.deliver(part);
        // Never a message this long: not our stream.
        if (rest.length > 100_000) break;
      }
    } catch {
      // Offline, aborted, or an error: the pause below.
    } finally {
      control.abort();
      if (this.control === control) {
        this.control = null;
        this.connected = false;
      }
      // A stream that held for a minute starts over with short pauses.
      if (performance.now() - this.opened > 60_000) this.attempts = 0;
      const pause = Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.min(this.attempts++, 10));
      // Spread: not every screen of the house at once after a restart.
      this.again = performance.now() + pause * (0.5 + Math.random());
    }
  }
  private deliver(part: string) {
    let event = "",
      data = "";
    for (const line of part.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!event) return;
    let value: any = {};
    try {
      value = JSON.parse(data || "{}") || {};
    } catch {
      return;
    }
    this.receive(event, value);
  }
}
