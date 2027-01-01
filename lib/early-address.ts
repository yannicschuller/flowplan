// A place opened before the app is ready: a tap on a link of the page the
// server sent changes the address, and the router, still starting, writes the
// one it began with back over it – the tap was lost. EARLY_ADDRESS_SCRIPT runs
// in <head> (app/layout.tsx) and keeps the last change; the workspace puts it
// back before it reads the address (components/workspace-app.tsx).
type EarlyAddress = { first: string; now?: string };
type Place = Pick<Location, "hash" | "pathname" | "search">;

export const EARLY_ADDRESS_SCRIPT = `(function(){var a=window.flowplanEarlyAddress={first:location.hash};addEventListener("hashchange",function(e){a.now=new URL(e.newURL).hash})})()`;

// The fragment to put back: none when nothing changed, or when the address is
// neither the changed one nor the one of the start (something else set it).
export function lostFragment(early: EarlyAddress | undefined, hash: string): string | null {
  return early?.now !== undefined && hash === early.first && early.now !== hash ? early.now : null;
}

export function restoreEarlyAddress(from: { flowplanEarlyAddress?: EarlyAddress; location: Place; history: History } = window) {
  const lost = lostFragment(from.flowplanEarlyAddress, from.location.hash);
  // Once: from here on the workspace follows the address itself.
  delete from.flowplanEarlyAddress;
  if (lost !== null) from.history.replaceState(from.history.state, "", `${from.location.pathname}${from.location.search}${lost}`);
}
