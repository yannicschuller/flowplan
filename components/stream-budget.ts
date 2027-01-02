// How many live streams the synced blocks of a page may hold. Each one is an
// editor of its own with a stream of its own (components/synced-block.tsx);
// where the browser allows only six connections per server (HTTP/1.1, see
// components/while-shown.ts), five such blocks would use them all up. There
// the first two get a stream, the others ask now and then, as an editor
// without a stream always does (components/editor.tsx). Over HTTP/2 and
// HTTP/3 a stream takes no connection away.
export const SYNCED_STREAMS = 2;

type Entry = { name: string; nextHopProtocol?: string };
// Only six connections: over plain http:// always (browsers speak HTTP/2 with
// https:// only), otherwise as this page's own requests were answered.
export function fewConnections(
  at: Pick<Location, "protocol" | "origin"> = location,
  entries: () => Entry[] = () => ["navigation", "resource"].flatMap((type) => performance.getEntriesByType(type) as unknown as Entry[]),
): boolean {
  if (at.protocol === "http:") return true;
  // A page from the service worker has no protocol: the first request that has.
  const known = entries().find((e) => e.nextHopProtocol && e.name.startsWith(`${at.origin}/`));
  return !!known && /^http\/1/i.test(known.nextHopProtocol!);
}

let taken = 0;
// The stream of a synced block: how to give it back, or null when it should
// do without.
export function claimStream(few: () => boolean = fewConnections): (() => void) | null {
  if (taken >= SYNCED_STREAMS && few()) return null;
  taken++;
  let held = true;
  return () => {
    if (held) taken--;
    held = false;
  };
}
