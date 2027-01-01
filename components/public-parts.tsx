"use client";
// Parts of a shared or published page that only some pages have: a board, a
// notebook, a feed, cards to learn, comments of guests. Each comes in a
// chunk of its own, so a page with a few paragraphs does not bring their
// code. Drawn on the server all the same, without a Suspense boundary: a
// reader without JavaScript gets the whole page.
import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import { loadView } from "./load-view";
import { SharedReading } from "./shared-reading";

export const FeedCompact = dynamic(() => loadView(() => import("./feed-compact").then((m) => m.FeedCompact)));
export const WhiteboardStatic = dynamic(() => loadView(() => import("./whiteboard/render").then((m) => m.WhiteboardStatic)));
export const PublicNotebook = dynamic(() => loadView(() => import("./notebook/public-notebook").then((m) => m.PublicNotebook)));
export const PublicStudy = dynamic(() => loadView(() => import("./public-study").then((m) => m.PublicStudy)));
export const SharedCanvas = dynamic(() => loadView(() => import("./shared-canvas").then((m) => m.SharedCanvas)));

// A link to read brings neither the inputs of the properties nor the live
// channel of the editor.
const SharedForms = dynamic(() => loadView(() => import("./shared-interactions").then((m) => m.SharedInteractions)));
export function SharedInteractions(props: ComponentProps<typeof SharedForms>) {
  return props.initial.role === "viewer" ? <SharedReading {...props} /> : <SharedForms {...props} />;
}
