"use client";
// Whether the screen is as narrow as a phone's (SHEET_MEDIA): menus and
// popovers open as bottom sheets there (modules/documents/ui/block-menu.tsx,
// document-block-controls.tsx, modules/ui/ui/meeting-popover.tsx).
import { useMediaQuery } from "./use-media-query";
import { SHEET_MEDIA } from "./ui";

export function usePhone() {
  return useMediaQuery(SHEET_MEDIA);
}
