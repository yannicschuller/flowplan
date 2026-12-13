"use client";
// Scrollbars that take room (Windows, Linux) or not (macOS, phones):
// html.classic-scrollbars where they do, measured once with a probe that
// always scrolls (.scrollbar-probe, app/globals.css). With it, .main-scroll
// keeps the room of its scrollbar whether the page scrolls or not (#870) –
// a page that only just fits no longer settles its own scrollbar and the
// horizontal one of a table inside it differently after each layout, which
// made a searched table jump under the pointer.
//
// Measured, not left to `scrollbar-gutter` alone: Chromium reserves a gutter
// even where scrollbars are hidden and take no room (headless runs with
// --hide-scrollbars), which would narrow every page there for nothing.
import { useLayoutSync } from "@/modules/ui/ui/effects";

export function scrollbarsTakeRoom(doc: Document = document) {
  const probe = doc.createElement("div");
  probe.className = "scrollbar-probe";
  doc.body.append(probe);
  const room = probe.offsetWidth - probe.clientWidth > 0;
  probe.remove();
  return room;
}

export function useClassicScrollbars() {
  useLayoutSync(() => {
    const root = document.documentElement;
    root.classList.toggle("classic-scrollbars", scrollbarsTakeRoom());
    return () => root.classList.remove("classic-scrollbars");
  }, []);
}
