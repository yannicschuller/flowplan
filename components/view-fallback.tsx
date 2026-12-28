"use client";
// A part of the app that fails while it renders: the same message as for one
// that could not load (load-view.tsx) instead of an empty screen.
import { useEffect, type ComponentType, type ReactNode } from "react";
import { catchError, type ErrorInfo } from "next/error";
import { CHECK_EVENT } from "@/lib/stale-copy";
import { ViewUnavailable } from "./load-view";

// Error boundary around a part of the app (catchError, next/error): an
// error while it renders shows ViewUnavailable instead of an empty screen.
// "Try again" renders the part anew (reset: nothing to fetch from the
// server, which may be out of reach).
function Fallback(_props: object, { error, reset }: ErrorInfo) {
  useEffect(() => {
    console.error(error);
    // A part of an older build than the server's may fail on newer data
    // (#182): the page's check (lib/stale-copy.ts) loads the live one then.
    window.dispatchEvent(new Event(CHECK_EVENT));
  }, [error]);
  return <ViewUnavailable onRetry={reset} />;
}
const Boundary = catchError(Fallback) as ComponentType<{ children?: ReactNode }>;
export function ViewBoundary({ children }: { children: ReactNode }) {
  return <Boundary>{children}</Boundary>;
}
