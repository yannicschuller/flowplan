"use client";
// Pull to refresh (components/pull-to-refresh.tsx, #1354) loads only on
// touch phones, where it does something: desktop pages and the shell's
// first load do not carry it.
import { lazy, Suspense, type ComponentProps } from "react";
import { loadView } from "./view-fallback";
import { useMedia } from "./use-media";
import { TOUCH_PHONE_MEDIA } from "@/lib/phone-media";
import { phoneChunk } from "@/lib/phone-chunk";

const loadPull = phoneChunk(() => import("./pull-to-refresh"), TOUCH_PHONE_MEDIA);
const Pull = lazy(() => loadView(() => loadPull().then((m) => ({ default: m.PullToRefresh })), { quiet: true }));

export function PullToRefresh(props: ComponentProps<typeof Pull>) {
  const phone = useMedia(TOUCH_PHONE_MEDIA);
  if (!phone) return null;
  return (
    <Suspense fallback={null}>
      <Pull {...props} />
    </Suspense>
  );
}
