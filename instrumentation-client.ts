// Runs before the interface starts, so before Next.js listens to the tab's
// history: "back" to the step of an open sheet must not make it load the page
// anew (lib/layer-entry.ts hideLayerState). popstate calls its listeners in
// the order they were added, capturing or not, so nothing added later works.
import { hideLayerState } from "./lib/layer-entry";

window.addEventListener("popstate", hideLayerState);
