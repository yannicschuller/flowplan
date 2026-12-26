"use client";
// Keeps the presenter's window of a pptx out of /presenter's own bundle.
import dynamic from "next/dynamic";

export const SlidesPresenter = dynamic(() => import("./presenter"), { ssr: false });
