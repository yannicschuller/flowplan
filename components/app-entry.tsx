"use client";
// What the root page renders for a signed-in person (app/page.tsx): the
// workspace, or – "Beim Öffnen auf dem Handy: Schnellerfassung" on a phone
// (lib/start-screen.ts) – the start gate, which shows the quick capture
// without the workspace's JavaScript (components/start-capture.tsx). Both
// load through next/dynamic so neither is part of the page's own bundle:
// the workspace is still rendered on the server and its files are preloaded
// with the page, the gate's path loads it only when needed.
import dynamic from "next/dynamic";
import { useMemo, type ComponentProps } from "react";
import { pageCode } from "@/lib/page-code";
import { wholeBootstrap } from "./bootstrap-request";

const WorkspaceApp = dynamic(() => pageCode(() => import("./workspace-app")));
const StartGate = dynamic(() => pageCode(() => import("./start-capture").then((m) => m.StartGate)));
type Props = ComponentProps<typeof import("./workspace-app").default>;

// `initial` comes with its page list slim (lib/page-list.ts).
export function AppEntry({ startGate, initial, ...props }: Props & { startGate: boolean }) {
  const start = useMemo(() => wholeBootstrap(initial)!, [initial]);
  return startGate ? <StartGate {...props} initial={start.boot} pageList={start.base} /> : <WorkspaceApp {...props} initial={start.boot} pageList={start.base} />;
}
