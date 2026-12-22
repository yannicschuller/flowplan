// Who recognises a speaker's words for the live captions (#1481) – pure
// (tests/device-captions.test.ts): the device first, else the server's
// Whisper, else nobody. In an end-to-end encrypted space only the device,
// and only while this tab holds the space's key: no sound goes to the
// server there, whatever fails.
import type { SpeechAvailability, SpeechErrorCode, SpeechLanguage } from "@/modules/ui/native-speech";

// Why this device does not recognise ("checking": not known yet), or – the
// last two – cannot encrypt.
export type CaptionBlock = "checking" | "no-recognition" | "permission" | "language" | "download" | "failed" | "locked" | "no-key";
export type CaptionPath = { path: "device" | "server" | null; block: CaptionBlock | null };
export type CaptionPathInput = {
  // The server's recognition can take this call's sound (captionInfo.server).
  server: boolean;
  // null: not an encrypted space.
  key: "open" | "locked" | "missing" | null;
  checked: boolean;
  speech: SpeechAvailability | null;
  language: SpeechLanguage | null;
  // Given up in this call (FailureCount).
  failed: boolean;
};
function deviceBlock(i: CaptionPathInput): CaptionBlock | null {
  if (!i.checked) return "checking";
  if (!i.speech?.available) return "no-recognition";
  if (i.speech.permission === "denied") return "permission";
  if (!i.language) return "language";
  if (!i.language.ready) return "download";
  return i.failed ? "failed" : null;
}
export function captionPath(i: CaptionPathInput): CaptionPath {
  const block = deviceBlock(i) ?? (i.key === "locked" ? "locked" : i.key === "missing" ? "no-key" : null);
  if (!block) return { path: "device", block };
  return { path: i.key === null && i.server && block !== "checking" ? "server" : null, block };
}

// Whether to try again after the recognition ended with an error: what
// passes (busy, interrupted, an unknown error) twice within a minute, the
// rest not at all.
export const RETRIES = 2;
export const RETRY_WINDOW_MS = 60_000;
export class FailureCount {
  private times: number[] = [];
  again(code: SpeechErrorCode, now: number) {
    if (code !== "busy" && code !== "interrupted" && code !== "error") return false;
    this.times = [...this.times.filter((t) => t > now - RETRY_WINDOW_MS), now];
    return this.times.length <= RETRIES;
  }
  reset() {
    this.times = [];
  }
}

// Speech goes in and nothing comes out: after this much of it the device
// counts as failed – asked only where the server can take over.
export const SILENT_MS = 15_000;
