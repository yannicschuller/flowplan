"use client";
// Keeps the presenter's window of a pptx out of /presenter's own bundle.
import dynamic from "next/dynamic";
import { loadView } from "../../view-fallback";

export const SlidesPresenter = dynamic(() => loadView(() => import("./presenter")), { ssr: false });
