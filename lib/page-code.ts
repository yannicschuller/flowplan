// The code of the page itself (components/app-entry.tsx, sign-in-entry.tsx):
// its HTML comes from the server and stands there while the code still
// loads. A connection that dropped for a moment right then failed the import,
// React keeps a rejected one for good, and the whole page was replaced by the
// error page (app/error.tsx) – also after the connection was back. So the
// import is tried again first, and the HTML stays meanwhile. Offline for
// longer, or gone from the server (an older build): the error page after all.
export const PAGE_CODE_OFFLINE_MS = 15_000;
const TRIES = 4;

const browser = {
  online: () => navigator.onLine !== false,
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

export async function pageCode<T>(load: () => Promise<T>, on: typeof browser | null = typeof window === "undefined" ? null : browser): Promise<T> {
  if (!on) return load();
  let until = 0;
  for (let failed = 0; ; )
    try {
      return await load();
    } catch (error) {
      if (on.online()) {
        // Files that were failing when the connection came back take an
        // attempt with them.
        if (++failed === TRIES) throw error;
        await on.wait(failed * 400);
        continue;
      }
      until ||= on.now() + PAGE_CODE_OFFLINE_MS;
      while (!on.online() && on.now() < until) await on.wait(250);
      if (!on.online()) throw error;
    }
}
