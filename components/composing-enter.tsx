"use client";
// Enter during a composition stays with the input method in every field
// (lib/composing-enter.ts), mounted once (app/layout.tsx).
import { useEffect } from "react";
import { installComposingEnter } from "@/lib/composing-enter";

export function ComposingEnter() {
  useEffect(() => installComposingEnter(), []);
  return null;
}
