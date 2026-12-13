"use client";
// What the root page renders for a signed-in person (src/routes/index.tsx): the
// workspace, or – "Beim Öffnen auf dem Handy: Schnellerfassung" on a phone
// (modules/shared/start-screen.ts) – the start gate, which shows the quick capture
// without the workspace's JavaScript (modules/app-shell/ui/start-gate.tsx).
// Both entries render on the server. Keep the Suspense boundary stable:
// lazyView's post-mount update can discard the server markup while the
// workspace chunk is still loading, losing focus and the first click.
import { lazy, Suspense, type ComponentProps } from "react";

// Resolve the server component before streaming: a suspended first request
// otherwise puts the shell in a hidden segment until the next browser frame.
const loadWorkspace = () => import("./workspace-app");
const WorkspaceApp = import.meta.env.SSR ? (await loadWorkspace()).default : lazy(loadWorkspace);
const StartGate = lazy(() => import("./start-gate").then((m) => ({ default: m.StartGate })));
type Props = ComponentProps<typeof import("./workspace-app").default>;

export function AppEntry({ startGate, ...props }: Props & { startGate: boolean }) {
  return <Suspense fallback={null}>{startGate ? <StartGate {...props} /> : <WorkspaceApp {...props} />}</Suspense>;
}
