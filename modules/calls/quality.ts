// The quality of a call's connections (calls package, B1): from the
// browser's WebRTC statistics (getStats – packet loss, round-trip time,
// bitrate), peer to peer per connection and with the media server per
// person (their tracks, and LiveKit's own judgement of their link). The
// call screen shows a small indicator per person; on a bad network of its
// own the session first sends its video smaller, then suggests "Nur Ton"
// (no video sent or received), and goes back to full quality once the
// network has been good for a while. Pure (tests/calls-quality.test.ts).

// Counters as getStats gives them (cumulative), at a time.
import type { LinkQuality } from "@/modules/document-model/call-session-types";
export type { LinkQuality } from "@/modules/document-model/call-session-types";
export type StatsSample = {
  at: number;
  // What arrives from them (inbound-rtp, audio and video together).
  packetsReceived: number;
  packetsLost: number;
  bytesReceived: number;
  // What they report of what this browser sends them (remote-inbound-rtp):
  // the share lost (0–1) and the round trip in seconds; null: not known.
  outLoss: number | null;
  rtt: number | null;
  // Video arrives (or should): a stalled picture counts.
  video?: boolean;
  // The media server's own judgement of the person's link (LiveKit).
  server?: LinkQuality | null;
};
export type LinkStats = { loss: number; rtt: number | null; bitrate: number };

// Thresholds: from `fair` on the indicator turns yellow, from `poor` red.
export const QUALITY_THRESHOLDS = {
  fair: { loss: 0.03, rttMs: 300 },
  poor: { loss: 0.1, rttMs: 600 },
  // Video arriving below this (bits per second) looks frozen.
  videoBitrate: 40_000,
} as const;

// Loss, round trip and bitrate between two samples of the same link.
export function linkStats(prev: StatsSample | null | undefined, next: StatsSample): LinkStats {
  const seconds = prev ? (next.at - prev.at) / 1000 : 0;
  const received = prev ? Math.max(0, next.packetsReceived - prev.packetsReceived) : 0;
  const lost = prev ? Math.max(0, next.packetsLost - prev.packetsLost) : 0;
  const inLoss = received + lost > 0 ? lost / (received + lost) : 0;
  const loss = Math.max(inLoss, next.outLoss ?? 0);
  const bitrate = prev && seconds > 0 ? Math.max(0, ((next.bytesReceived - prev.bytesReceived) * 8) / seconds) : 0;
  return {
    loss,
    rtt: next.rtt == null ? null : Math.round(next.rtt * 1000),
    bitrate,
  };
}

const RANK = {
  unknown: -1,
  good: 0,
  fair: 1,
  poor: 2,
} satisfies Record<LinkQuality, number>;
export const worse = (a: LinkQuality, b: LinkQuality): LinkQuality => (RANK[a] >= RANK[b] ? a : b);

export function qualityOf(stats: LinkStats | null, sample?: Pick<StatsSample, "video" | "server"> | null): LinkQuality {
  const server = sample?.server ?? "unknown";
  if (!stats) return server;
  const { loss, rtt, bitrate } = stats;
  let q: LinkQuality = "good";
  if (loss >= QUALITY_THRESHOLDS.poor.loss || (rtt != null && rtt >= QUALITY_THRESHOLDS.poor.rttMs)) q = "poor";
  else if (loss >= QUALITY_THRESHOLDS.fair.loss || (rtt != null && rtt >= QUALITY_THRESHOLDS.fair.rttMs)) q = "fair";
  if (q === "good" && sample?.video && bitrate > 0 && bitrate < QUALITY_THRESHOLDS.videoBitrate) q = "fair";
  return server === "unknown" ? q : worse(q, server);
}

// The network of this browser over time: what to do about it.
//   poor for LOWER_AFTER_MS          → send the own video smaller ("lower");
//   still poor SUGGEST_AFTER_MS later → suggest "Nur Ton" ("suggest");
//   good for RESTORE_AFTER_MS         → full quality again ("restore").
// A suggestion is made once per call (dismissed, it stays away).
export const LOWER_AFTER_MS = 6_000;
export const SUGGEST_AFTER_MS = 12_000;
export const RESTORE_AFTER_MS = 30_000;
export type AdaptState = {
  poorSince: number | null;
  goodSince: number | null;
  lowered: number | null;
  suggested: boolean;
};
export const ADAPT_START: AdaptState = {
  poorSince: null,
  goodSince: null,
  lowered: null,
  suggested: false,
};
export type AdaptAction = "lower" | "suggest" | "restore" | null;

type AdaptResult = { state: AdaptState; action: AdaptAction };

export function adapt(state: AdaptState, own: LinkQuality, now: number): AdaptResult {
  const next = { ...state };
  if (own === "poor") {
    next.goodSince = null;
    next.poorSince ??= now;
  } else if (own === "good") {
    next.poorSince = null;
    next.goodSince ??= now;
  } else {
    // Fair or unknown: neither worse nor clearly better.
    next.poorSince = null;
    next.goodSince = null;
  }
  if (own === "poor" && next.lowered == null && now - (next.poorSince ?? now) >= LOWER_AFTER_MS) {
    next.lowered = now;
    return { state: next, action: "lower" };
  }
  // Poor without a break for the rest of SUGGEST_AFTER_MS since it was lowered.
  if (own === "poor" && next.lowered != null && !next.suggested && now - Math.max(next.lowered, next.poorSince ?? now) >= SUGGEST_AFTER_MS - LOWER_AFTER_MS) {
    next.suggested = true;
    return { state: next, action: "suggest" };
  }
  if (own === "good" && next.lowered != null && now - (next.goodSince ?? now) >= RESTORE_AFTER_MS) {
    next.lowered = null;
    return { state: next, action: "restore" };
  }
  return { state: next, action: null };
}
