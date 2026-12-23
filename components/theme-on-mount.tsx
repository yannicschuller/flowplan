"use client";
import { useLayoutEffect } from "react";
import { applyTheme } from "@/lib/theme";

// A page that calls notFound() while it renders is built in the browser
// alone, and the scripts of <head> – light or dark among them
// (lib/theme.ts) – do not run there: it would stay light. Set here before
// the first paint instead.
export function ThemeOnMount() {
  useLayoutEffect(() => void applyTheme(), []);
  return null;
}
