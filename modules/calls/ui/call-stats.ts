// Reading WebRTC statistics for the call's quality indicator (calls
// package, B1; the judging is modules/calls/quality.ts). One or more
// RTCStatsReports – a mesh connection's, or the receivers of one person's
// tracks through the media server – become one sample of cumulative
// counters.
import { z } from "zod";
import type { StatsSample } from "@/modules/calls/quality";

type Entry = Partial<RTCInboundRtpStreamStats & RTCIceCandidatePairStats & RTCTransportStats> & {
  fractionLost?: number;
  roundTripTime?: number;
  mediaType?: string;
  selected?: boolean;
};
const candidateId = z.string();
const num = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : 0);
const metric = (v: number | undefined): v is number => z.util.getParsedType(v) === "number" || Number.isNaN(v);

// Whether the connection runs over a TURN relay: the selected candidate
// pair (a transport's selectedCandidatePairId, else a pair marked selected
// or nominated and succeeded) with a relay candidate on either side. null:
// no selected pair yet. Only this boolean leaves the browser (POST
// /api/calls/ice, modules/admin/comms-stats.ts) – never a candidate or an address.
export function relayOf(reports: Iterable<RTCStatsReport | undefined | null>): boolean | null {
  let found = false;
  for (const report of reports) {
    if (!report) continue;
    const pairs: Entry[] = [];
    report.forEach((s: Entry) => {
      if (s.type === "transport") {
        const selected = candidateId.safeParse(s.selectedCandidatePairId);
        if (!selected.success) return;
        const pair: Entry | undefined = report.get(selected.data);
        if (pair) pairs.push(pair);
      } else if (s.type === "candidate-pair" && (s.selected || s.nominated) && s.state === "succeeded") pairs.push(s);
    });
    for (const pair of pairs) {
      found = true;
      const side = (id: string | undefined) => {
        const key = candidateId.safeParse(id);
        if (!key.success) return undefined;
        const candidate: { candidateType?: RTCIceCandidateType } | undefined = report.get(key.data);
        return candidate?.candidateType;
      };
      if (side(pair.localCandidateId) === "relay" || side(pair.remoteCandidateId) === "relay") return true;
    }
  }
  return found ? false : null;
}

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
    report.forEach((s: Entry) => {
      any = true;
      if (s.type === "inbound-rtp") {
        packetsReceived += num(s.packetsReceived);
        packetsLost += Math.max(0, num(s.packetsLost));
        bytesReceived += num(s.bytesReceived);
        if ((s.kind ?? s.mediaType) === "video") video = true;
      } else if (s.type === "remote-inbound-rtp") {
        if (metric(s.fractionLost)) outLoss = Math.max(outLoss ?? 0, Math.max(0, s.fractionLost));
        if (metric(s.roundTripTime)) rtt = Math.max(rtt ?? 0, s.roundTripTime);
      } else if (s.type === "candidate-pair" && (s.nominated || s.selected) && s.state === "succeeded" && metric(s.currentRoundTripTime)) {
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
