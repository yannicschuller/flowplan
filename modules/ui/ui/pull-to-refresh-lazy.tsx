"use client";
// Pull to refresh (modules/ui/ui/pull-to-refresh.tsx, #1354) loads only on
// touch phones, where it does something: desktop pages and the shell's
// first load do not carry it.
import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import { useMedia } from "./use-media";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { phoneChunk } from "@/modules/ui/phone-chunk";
import type { PullToRefresh as LoadedPull } from "./pull-to-refresh";

type PullChunk = { PullToRefresh: (props: ComponentProps<typeof LoadedPull>) => ReactNode };
const loadPull = phoneChunk<PullChunk>(() => import("./pull-to-refresh"), TOUCH_PHONE_MEDIA, { PullToRefresh: () => null });
const Pull = lazy(() => loadPull().then((m) => ({ default: m.PullToRefresh })));

export function PullToRefresh(props: ComponentProps<typeof Pull>) {
  const phone = useMedia(TOUCH_PHONE_MEDIA);
  if (!phone) return null;
  return (
    <Suspense fallback={null}>
      <Pull {...props} />
    </Suspense>
  );
}
