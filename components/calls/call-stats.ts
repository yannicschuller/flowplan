// Reading WebRTC statistics for the call's quality indicator (calls
// package, B1; the judging is lib/calls/quality.ts). One or more
// RTCStatsReports – a mesh connection's, or the receivers of one person's
// tracks through the media server – become one sample of cumulative
// counters.
import type { StatsSample } from "@/lib/calls/quality";

type Entry = Record<string, unknown> & {
  type?: string;
  kind?: string;
  mediaType?: string;
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function sampleOf(reports: Iterable<RTCStatsReport | undefined | null>, at = Date.now()): StatsSample | null {
  let packetsReceived = 0,
    packetsLost = 0,
    bytesReceived = 0,
    outLoss: number | null = null,
    rtt: number | null = null,
    pairRtt: number | null = null,
    video = false,
    any = false;
  for (const report of reports) {
    if (!report) continue;
    report.forEach((value) => {
      const s = value as Entry;
      any = true;
      if (s.type === "inbound-rtp") {
        packetsReceived += num(s.packetsReceived);
        packetsLost += Math.max(0, num(s.packetsLost));
        bytesReceived += num(s.bytesReceived);
        if ((s.kind ?? s.mediaType) === "video") video = true;
      } else if (s.type === "remote-inbound-rtp") {
        if (typeof s.fractionLost === "number") outLoss = Math.max(outLoss ?? 0, Math.max(0, s.fractionLost));
        if (typeof s.roundTripTime === "number") rtt = Math.max(rtt ?? 0, s.roundTripTime);
      } else if (s.type === "candidate-pair" && (s.nominated || s.selected) && s.state === "succeeded" && typeof s.currentRoundTripTime === "number") {
        pairRtt = Math.max(pairRtt ?? 0, s.currentRoundTripTime);
      }
    });
  }
  if (!any) return null;
  return {
    at,
    packetsReceived,
    packetsLost,
    bytesReceived,
    outLoss,
    rtt: rtt ?? pairRtt,
    video,
  };
}
