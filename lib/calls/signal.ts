// What participants of a call send each other through the server (#952) –
// the signalling of the WebRTC mesh and the call's small extras – and what
// the relay lets through. Pure: no database, no network (tests/calls.test.ts).
//
// The server never sees media: audio, video and screens go from browser to
// browser (DTLS-SRTP). It relays
//   to one participant   "offer" / "answer" (a session description),
//                        "ice" (a candidate), "bye" (the connection ends);
//   to everyone          "chat" (a line of the call's chat – kept nowhere),
//                        "reaction" (one of REACTIONS), "pointer" (a mark
//                        on a shared screen, as a share of its width and
//                        height).
// Every message is checked against the sender's right (lib/calls/rights.ts):
// someone who listens may not send audio or video – their session
// descriptions must only receive – nor write in the chat or mark; they may
// react. The sender and the time come from the server, never the message.
import { z } from "zod";
import type { CallRight } from "./rights";

export const SDP_MAX = 32_768;
export const CANDIDATE_MAX = 1_024;
export const CHAT_MAX = 2_000;
export const REACTIONS = ["👍", "👏", "❤️", "😂", "🎉", "🤔", "🙌", "😮"] as const;

const uuid = z.uuid();
const share = z.number().finite().min(0).max(1);
export const signalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["offer", "answer"]), to: uuid, sdp: z.string().min(1).max(SDP_MAX) }),
  z.object({
    kind: z.literal("ice"),
    to: uuid,
    // null: the end of the candidates.
    candidate: z
      .object({
        candidate: z.string().max(CANDIDATE_MAX),
        sdpMid: z.string().max(64).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
        usernameFragment: z.string().max(256).nullable().optional(),
      })
      .nullable(),
  }),
  z.object({ kind: z.literal("bye"), to: uuid }),
  z.object({ kind: z.literal("chat"), text: z.string().trim().min(1).max(CHAT_MAX) }),
  z.object({ kind: z.literal("reaction"), emoji: z.enum(REACTIONS) }),
  z.object({
    kind: z.literal("pointer"),
    // The screen it marks: whose share.
    screen: uuid,
    x: share,
    y: share,
    // A short stroke while held; false: a single point.
    mark: z.boolean().optional(),
  }),
]);
export type Signal = z.infer<typeof signalSchema>;
export type DirectSignal = Extract<Signal, { to: string }>;
export const isDirect = (signal: Signal): signal is DirectSignal => "to" in signal;

// The direction each audio or video section of a session description asks
// for (a section with port 0 is switched off and left out).
export function mediaDirections(sdp: string): { media: string; direction: string }[] {
  const out: { media: string; direction: string }[] = [];
  let session = "sendrecv";
  let current: { media: string; direction: string | null; off: boolean } | null = null;
  const close = () => {
    if (current && !current.off && (current.media === "audio" || current.media === "video"))
      out.push({ media: current.media, direction: current.direction ?? session });
  };
  for (const raw of sdp.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("m=")) {
      close();
      const [media, port] = line.slice(2).split(/\s+/);
      current = { media, direction: null, off: port === "0" };
      continue;
    }
    const direction = /^a=(sendrecv|sendonly|recvonly|inactive)$/.exec(line)?.[1];
    if (!direction) continue;
    if (current) current.direction = direction;
    else session = direction;
  }
  close();
  return out;
}
// Whether a session description sends any audio or video.
export const sdpSends = (sdp: string) => mediaDirections(sdp).some((m) => m.direction === "sendrecv" || m.direction === "sendonly");

export const LISTENING = "Du hörst in diesem Anruf zu. Hebe die Hand, um mitzumachen.";
// Why the relay refuses a message of someone with `right` (null: it passes).
// `speaker`: they were let speak in this call although their right is "listen".
export function refusal(signal: Signal, right: CallRight, speaker: boolean): string | null {
  const speaks = right === "speak" || speaker;
  if (speaks) return null;
  if ((signal.kind === "offer" || signal.kind === "answer") && sdpSends(signal.sdp))
    return LISTENING;
  if (signal.kind === "chat" || signal.kind === "pointer") return LISTENING;
  return null;
}

// What a recipient gets: the message with the sender and time from the server.
export type Delivered = Signal & { type: "signal"; from: string; name?: string; at: number };
export function delivered(signal: Signal, from: { id: string; name: string }, at = Date.now()): Delivered {
  // The chat and reactions name their author; the rest only their id.
  const named = signal.kind === "chat" || signal.kind === "reaction" || signal.kind === "pointer";
  return { ...signal, type: "signal", from: from.id, ...(named ? { name: from.name.slice(0, 200) } : {}), at };
}

// A simple budget per sender and call: how many messages within WINDOW_MS.
// Candidates come in bursts while connecting; pointers while marking.
export const SIGNAL_WINDOW_MS = 10_000;
export const SIGNAL_BUDGET = 400;
export function overBudget(times: number[], now: number, budget = SIGNAL_BUDGET) {
  while (times.length && times[0] <= now - SIGNAL_WINDOW_MS) times.shift();
  if (times.length >= budget) return true;
  times.push(now);
  return false;
}
