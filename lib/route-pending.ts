// The app routes by the address's fragment (#page=…, #settings/…, #admin,
// #inbox …), which the server never sees: it always renders the start page.
// On a reload or a link to another place that start page would show until
// the app has hydrated and switched to the place in the address – a flash
// of the wrong page. ROUTE_PENDING_SCRIPT runs in <head> before the first
// paint (app/layout.tsx) and marks <html data-route-pending="…"> with the
// shape of the place to come; app/globals.css then hides the server's start
// page and shows a placeholder of that shape (components/route-pending.tsx)
// until the workspace has drawn the right screen and calls
// routePendingDone(). Without JavaScript nothing is marked; should the app's
// scripts fail, the stylesheet shows the start page after a few seconds.
import { PAGE_SHAPE_KEY } from "./page-skeleton";

export const ROUTE_PENDING_ATTRIBUTE = "data-route-pending";
// A page's shape (lib/page-skeleton.ts), when this tab opened it before:
// <html data-route-shape="database|whiteboard|canvas|list">; none for a
// document or a page not seen yet.
export const ROUTE_SHAPE_ATTRIBUTE = "data-route-shape";
export type RoutePending = "page" | "settings" | "list";

/** The placeholder a fragment (without "#") waits with, or null for the
 *  start page (no fragment, #home, and what opens over the start page:
 *  #search, #new, #capture, #workspace=…, #search=…). Only a guess of the
 *  shape: the workspace decides (components/workspace-app.tsx) and ends
 *  the wait either way. */
export function routePendingFor(fragment: string): RoutePending | null {
  if (/^page=/.test(fragment)) return "page";
  if (/^(settings|admin)(\/|$)/.test(fragment)) return "settings";
  if (/^(inbox|tasks|graph|trash|media|tags|collection|library)(\/|$)/.test(fragment)) return "list";
  return null;
}

/** The shape kept for the page a fragment opens (lib/page-skeleton.ts
 *  rememberPageShape), or null: a document, a page not seen in this tab,
 *  no page at all. */
export function routeShapeFor(fragment: string, store: Pick<Storage, "getItem"> | null): string | null {
  const id = /^page=([^&]+)/.exec(fragment)?.[1];
  if (!id || !store) return null;
  try {
    const shape = JSON.parse(store.getItem(PAGE_SHAPE_KEY) || "{}")[decodeURIComponent(id)];
    return typeof shape === "string" && /^(database|whiteboard|canvas|list)$/.test(shape) ? shape : null;
  } catch {
    return null;
  }
}

// The same rules as routePendingFor() and routeShapeFor(), written out with
// the attribute names and the storage key as literals, so the script is one
// fixed string (tests/route-pending.test.ts runs it and checks it agrees
// with these functions and constants).
export const ROUTE_PENDING_SCRIPT = `(function(){try{var f=location.hash.slice(1),k=/^page=/.test(f)?"page":/^(settings|admin)(\\/|$)/.test(f)?"settings":/^(inbox|tasks|graph|trash|media|tags|collection|library)(\\/|$)/.test(f)?"list":null;if(!k)return;var d=document.documentElement;d.setAttribute("data-route-pending",k);var m=/^page=([^&]+)/.exec(f),s=m&&JSON.parse(sessionStorage.getItem("flowplan:page-shape")||"{}")[decodeURIComponent(m[1])];if(typeof s==="string"&&/^(database|whiteboard|canvas|list)$/.test(s))d.setAttribute("data-route-shape",s)}catch(e){}})()`;

/** The workspace shows the place in the address: the placeholder goes. */
export function routePendingDone() {
  if (typeof document === "undefined") return;
  document.documentElement.removeAttribute(ROUTE_PENDING_ATTRIBUTE);
  document.documentElement.removeAttribute(ROUTE_SHAPE_ATTRIBUTE);
}
