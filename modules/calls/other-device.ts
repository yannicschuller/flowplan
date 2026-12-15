// The bar "Du bist in einem Anruf auf einem anderen Gerät" (#1126,
// modules/calls/ui/other-device-call.tsx): which of the person's calls
// (GET /api/calls/mine, modules/calls/store.ts myCalls) it shows. No server
// imports.
export type OtherDeviceCandidate = { call: string; key: string; startedAt: number };

// The person's newest call that this tab is not in (`ownKey`, and `skip`:
// the one it just left, until the list was asked for again), that was not
// handed to the iPhone/Android app here before it started (`handed`: when,
// by context) and that the bar was not dismissed for (`hidden`, by call).
export function otherDeviceCall<T extends OtherDeviceCandidate>(
  calls: readonly T[],
  ownKey: string | null,
  hidden: ReadonlySet<string>,
  handed: (key: string) => number | null = () => null,
  skip: string | null = null,
): T | null {
  return (
    calls.find((c) => {
      const at = handed(c.key);
      return c.key !== ownKey && c.key !== skip && !hidden.has(c.call) && !(at !== null && c.startedAt <= at);
    }) ?? null
  );
}
