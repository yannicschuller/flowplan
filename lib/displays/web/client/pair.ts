// Pairing (docs/specs/displays.md §2): a code for an administrator, asked
// for anew without a word when it ran out.
import { Failure, request } from "./api";
import { say } from "./clock";
import { qrCode } from "./content";
import { h } from "./dom";
import { deviceId } from "./store";

type Pair = { pairId: string; secret: string; code: string; url: string; pollMs: number };
// `off`: displays are switched off on the instance – there is no code to
// scan or enter, so nothing asks for one (#1588).
type Shown = { pair: Pair | null; note: string; again: boolean; off?: boolean };

export function deviceNames() {
  const ua = navigator.userAgent;
  const found = (pattern: RegExp) => {
    const match = pattern.exec(ua);
    return match ? match[1] : "";
  };
  const chrome = found(/Chrom(?:e|ium)\/(\d+)/),
    firefox = found(/Firefox\/(\d+)/),
    safari = found(/Version\/([\d.]+).*Safari/);
  const browser = chrome ? `Chrome ${chrome}` : firefox ? `Firefox ${firefox}` : safari ? `Safari ${safari}` : "Browser";
  const device = /Tizen/.test(ua)
    ? `Samsung TV (Tizen ${found(/Tizen ([\d.]+)/)})`
    : /Web0S|webOS/i.test(ua)
      ? "LG TV (webOS)"
      : /\bAFT\w+/.test(ua)
        ? "Fire TV"
        : /Android TV|GoogleTV|BRAVIA/i.test(ua)
          ? "Android TV"
          : /iPad|Macintosh.*Mobile/.test(ua)
            ? "iPad"
            : /Android/.test(ua)
              ? "Android"
              : /CrOS/.test(ua)
                ? "ChromeOS"
                : /Linux (?:arm|aarch64)/.test(ua)
                  ? "Raspberry Pi / ARM Linux"
                  : /Linux/.test(ua)
                    ? "Linux"
                    : /Windows/.test(ua)
                      ? "Windows"
                      : /Mac/.test(ua)
                        ? "macOS"
                        : "Browser";
  return { model: `${device}, ${browser}`, osVersion: browser };
}

export class Pairing {
  private shown: Shown = { pair: null, note: "", again: false };
  private due = 0;
  private working = false;
  private active = false;
  constructor(
    private version: string,
    private lang: string,
    private show: (el: HTMLElement) => void,
    private paired: () => void,
  ) {}
  start() {
    if (this.active) return;
    this.active = true;
    this.shown = { pair: null, note: "", again: false };
    this.due = 0;
    this.draw();
  }
  stop() {
    this.active = false;
  }
  // Every second.
  tick() {
    if (this.active && !this.working && performance.now() >= this.due) void this.step();
  }
  private async step() {
    this.working = true;
    const { pair } = this.shown;
    let wait = 3000;
    try {
      if (!pair) {
        const { data } = await request("POST", "pair", { body: { deviceId: deviceId(), platform: "web", ...deviceNames(), appVersion: this.version, lang: this.lang } });
        this.set({ pair: data, note: say("pairWaiting"), again: false });
        wait = data.pollMs || 3000;
      } else {
        const { data } = await request("POST", "pair/poll", { body: { pairId: pair.pairId, secret: pair.secret } });
        if (!this.active) return;
        if (data.state === "paired") {
          this.active = false;
          return this.paired();
        }
        wait = data.pollMs || 3000;
        this.set({ pair, note: say("pairWaiting"), again: false });
      }
    } catch (error) {
      const { code, status, retryAfter } = error as Failure;
      if (status === 0) {
        // The code stays: it still works when the connection is back.
        wait = 5000;
        this.set({ pair, note: say("noConnection"), again: false });
      } else if (code === "declined") {
        wait = Infinity;
        this.set({ pair: null, note: say("pairDeclined"), again: true });
      } else if (code === "displays_off") {
        wait = 60_000;
        this.set({ pair: null, note: "", again: false, off: true });
      } else if (status === 429) {
        wait = Math.max(5, retryAfter || 60) * 1000;
        this.set({ pair, note: say("pairBusy"), again: false });
      } else {
        // Expired (410), or a server that forgot it: a new code.
        wait = pair ? 500 : 15_000;
        this.set({ pair: null, note: pair ? "" : (error as Failure).message, again: false });
      }
    } finally {
      this.working = false;
      this.due = performance.now() + wait;
    }
  }
  private set(next: Shown) {
    const before = JSON.stringify(this.shown);
    this.shown = next;
    if (this.active && JSON.stringify(next) !== before) this.draw();
  }
  private draw() {
    const { pair, note, again, off } = this.shown;
    const again_ = h("button", "primary", say("newCode"));
    again_.type = "button";
    again_.onclick = () => {
      this.set({ pair: null, note: "", again: false });
      this.due = 0;
    };
    const root = document.documentElement;
    const full = h("button", "", say("fullScreen"));
    full.type = "button";
    full.onclick = () => {
      if (root.requestFullscreen) Promise.resolve(root.requestFullscreen()).catch(() => {});
    };
    const code = pair ? `${pair.code.slice(0, 4)} ${pair.code.slice(4)}` : "";
    this.show(
      h(
        "div",
        "pair",
        h("div", "main", h("div", "h h1", say(off ? "pairOffTitle" : "pairTitle")), h("p", "how", say(off ? "pairOff" : "pairHow")), code && h("div", "code-text", code), h("div", "note", note), h("div", "buttons", again && again_, !!root.requestFullscreen && !document.fullscreenElement && full)),
        pair && h("div", "side", qrCode(pair.url) as HTMLElement | null, h("div", "host", location.host)),
      ),
    );
  }
}
