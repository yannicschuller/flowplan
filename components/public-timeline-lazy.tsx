"use client";
// The published timeline in a chunk of its own: the other published pages
// (documents, tables, calendars) do not load it. Rendered on the server all
// the same.
import dynamic from "next/dynamic";
import { loadView } from "./load-view";

export const PublicTimelineGrid = dynamic(() => loadView(() => import("./public-timeline").then((m) => m.PublicTimelineGrid), { withPage: true }));
