import { createElement, lazy, Suspense, useSyncExternalStore, type ComponentType, type ReactNode } from "react"

const subscribe = () => () => {}
const mounted = () => true
const hydrating = () => false

// Delay evaluation of browser-only views until after hydration. The same
// placeholder is shown on the server and while loading the client chunk.
export default function lazyView<P extends object>(
  load: () => Promise<ComponentType<P> | { default: ComponentType<P> }>,
  options: { ssr?: boolean; loading?: () => ReactNode } = {},
): ComponentType<P> {
  const View = lazy(async () => {
    const value = await load()
    return "default" in value ? value : { default: value }
  })
  function LazyView(props: P) {
    const client = useSyncExternalStore(subscribe, mounted, hydrating)
    const fallback = options.loading?.() ?? null
    if (!client && options.ssr === false) return fallback
    return <Suspense fallback={fallback}>{createElement(View, props)}</Suspense>
  }
  return LazyView
}
