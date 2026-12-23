"use client";
// Where the Flowlet editor opens (#1318): mounted once in the workspace,
// loads the dialog (flowlet-editor.tsx) only when it is asked for
// (openFlowletEditor).
import { Suspense, lazy, useEffect, useState } from "react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { ViewerLoading } from "@/modules/ui/ui/viewer-state";
import { FLOWLET_EDITOR, type FlowletEditorTarget } from "@/modules/ui/ui/flowlet-editor-open";

const FlowletEditor = lazy(() => loadView(() => import("./flowlet-editor"), { viewer: true }));

export function FlowletEditorHost() {
  const [open, setOpen] = useState<(FlowletEditorTarget & { n: number }) | null>(null);
  useEffect(() => {
    let n = 0;
    const show = (event: Event) => {
      const target = (event as CustomEvent<FlowletEditorTarget>).detail;
      if (target?.pluginId) setOpen({ ...target, n: ++n });
    };
    window.addEventListener(FLOWLET_EDITOR, show);
    return () => window.removeEventListener(FLOWLET_EDITOR, show);
  }, []);
  if (!open) return null;
  return (
    <Suspense fallback={<ViewerLoading title="Flowlet" onClose={() => setOpen(null)} />}>
      <FlowletEditor key={open.n} target={open} onClose={() => setOpen(null)} />
    </Suspense>
  );
}
