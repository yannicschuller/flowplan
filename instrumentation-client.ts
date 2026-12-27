// Runs before the interface starts, so before Next.js listens to the tab's
// history: "back" to the step of an open sheet must not make it load the page
// anew (lib/layer-entry.ts hideLayerState). popstate calls its listeners in
// the order they were added, capturing or not, so nothing added later works.
import { hideLayerState } from "./lib/layer-entry";

window.addEventListener("popstate", hideLayerState);

// Zod tries out `new Function` to compile its checks. The page's policy has
// no 'unsafe-eval' (proxy.ts), so it never works, but Firefox reports the
// attempt on every page: off, through the object all copies of Zod share
// (its config(); set here without loading Zod with every page).
const shared = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(shared.__zod_globalConfig ??= {}).jitless = true;
