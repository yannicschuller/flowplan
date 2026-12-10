// Connections of a peer-to-peer call that do not come about (#1020). A
// connection whose ICE checks find no path stays "connecting" for a long
// time – browsers only give up after half a minute or more, and some never
// do when no usable candidate arrives (Google's STUN server blocked, a
// phone behind carrier-grade NAT, no TURN server). After STALLED_MS
// without a connection the call says so (components/calls/call-panel.tsx,
// call-stage.tsx) instead of "connecting …" forever, and the failure counts
// for the administrators' "calls-turn" recommendation (lib/calls/failures.ts).
//
// Pure: the session hands in the connection states and the time.
export const STALLED_MS = 15_000;

type PeerState = "new" | "connecting" | "connected" | "failed" | "closed";
// Peer id → since when it has been without a connection (ms).
export type StallWatch = Map<string, number>;

// Updates `watch` from the current states and returns the peers without a
// connection for at least `ms`, sorted. A connected or closed peer starts
// over; one that left is forgotten. `waits(id)`: a pair that never connects
// on purpose (two listeners send nothing to each other) is left out.
export function stalledPeers(watch: StallWatch, remote: readonly { userId: string; state: PeerState }[], now: number, waits: (id: string) => boolean = () => true, ms = STALLED_MS): string[] {
  const present = new Set(remote.map((r) => r.userId));
  for (const id of [...watch.keys()]) if (!present.has(id)) watch.delete(id);
  const out: string[] = [];
  for (const r of remote) {
    if (r.state === "connected" || r.state === "closed" || !waits(r.userId)) {
      watch.delete(r.userId);
      continue;
    }
    const since = watch.get(r.userId) ?? now;
    watch.set(r.userId, since);
    if (now - since >= ms) out.push(r.userId);
  }
  return out.sort();
}
