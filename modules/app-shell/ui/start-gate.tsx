"use client";
// "Beim Öffnen auf dem Handy: Schnellerfassung" (modules/shared/start-screen.ts): the
// root page renders this instead of the workspace when the person chose
// the quick capture and the request came from a phone (app/page.tsx;
// modules/app-shell/ui/app-entry.tsx loads it). On the device it decides
// (startDecision): the bare address on a phone shows the capture
// (modules/capture/ui/start-capture.tsx) at once – the workspace's JavaScript
// is not needed for it and loads in the background –, anything else (a deep
// link, a larger screen) the workspace as always. In the shell, not in
// capture: it loads the workspace.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useEventListener, useTimeout } from "@/modules/ui/ui/browser-effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useRef, useState, type ComponentProps } from "react";
import { startDecision } from "@/modules/shared/start-screen";
import { StartCapture } from "@/modules/capture/ui/start-capture";
import { useT } from "@/modules/i18n/ui/i18n";
import { BrandMark } from "@/modules/ui/ui/brand-mark";
import { setMotionPrefLocal } from "@/modules/ui/motion-pref-client";
import { motionAttribute, motionPrefOf, type MotionPref } from "@/modules/shared/motion-pref";

const loadWorkspace = () => import("./workspace-app");
const WorkspaceApp = dynamic(loadWorkspace, { ssr: false, loading: () => <StartSplash /> });
type WorkspaceProps = ComponentProps<typeof import("./workspace-app").default>;

// Until the device has decided and while the workspace's files load: the
// mark flowing (#851) over the loading text, which is the status. The
// person's "Animationen" comes with the bootstrap (data-motion: the server
// renders it here, StartGate sets it on <html> for the loading fallback).
function StartSplash({ motion }: { motion?: MotionPref }) {
  const t = useT();
  return (
    <div className="start-splash display-grid min-h-dvh place-content-center justify-items-center gap-3.5 bg-background p-6 text-muted-foreground" aria-busy="true" data-motion={motion ? motionAttribute(motionPrefOf(motion)) : undefined}>
      <BrandMark size={56} animation="flow" />
      <p className="m-0 text-base" role="status" aria-live="polite">
        {t("Arbeitsbereich wird geladen …", "Loading workspace …")}
      </p>
    </div>
  );
}

export function StartGate(props: WorkspaceProps) {
  const [mode, setMode] = useState<"pending" | "capture" | "app">("pending");
  // "Animationen" for the splash while the workspace loads; the workspace
  // then keeps it (./workspace-app.tsx).
  const decided = useRef(false);
  useLayoutSync(() => {
    setMotionPrefLocal(props.initial.motion);
    // A later preference update applies to the splash without restarting navigation.
    if (decided.current) return;
    decided.current = true;
    let navigation: string | undefined;
    try {
      navigation = window.performance.getEntriesByType("navigation").find((entry) => entry instanceof PerformanceNavigationTiming)?.type;
    } catch {}
    setMode(
      startDecision({
        setting: props.initial.startScreen ?? "home",
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        shortSide: Math.min(window.screen.width, window.screen.height),
        navigation,
      }),
    );
  }, [props.initial.motion, props.initial.startScreen]);
  const capturing = mode === "capture";
  // A place handed over while the capture shows (the app opens a
  // notification or a quick action in the loaded page): the workspace.
  useEventListener(capturing ? globalThis.window : null, "hashchange", () => {
    if (location.hash && location.hash !== "#") setMode("app");
  });
  // The workspace's files in the background, so "Zur App" is quick.
  useTimeout(() => {
    loadWorkspace().catch(() => {
      if (navigator.onLine) console.debug("Workspace preload failed");
    });
  }, capturing ? 1500 : null);
  if (mode === "app") return <WorkspaceApp {...props} />;
  if (mode === "pending") return <StartSplash motion={props.initial.motion} />;
  return <StartCapture initial={props.initial} onApp={() => setMode("app")} />;
}
