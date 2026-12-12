import { createRouter } from "@tanstack/react-router"
import { QueryClient } from "@tanstack/react-query"
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query"
import { createIsomorphicFn } from "@tanstack/react-start"
import { getRequestHeader } from "@tanstack/react-start/server"
import { PUBLICATION_META, publicationRewrite } from "@/modules/publishing/custom-domain-routing"
import { workspaceFragment } from "@/modules/ui/workspace-path"
import { routeTree } from "./routeTree.gen"

const nonce = createIsomorphicFn()
  .server(() => getRequestHeader("x-nonce"))
  .client(() => document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce)

export function getRouter() {
  // Offline navigation serves cached HTML for "/". Normalize before the
  // router reads history so hydration uses the very same root match.
  if (typeof window !== "undefined" && location.pathname.startsWith("/w/")) {
    const hash = workspaceFragment(location.pathname, location.search)
    if (hash) history.replaceState(history.state, "", "/" + hash)
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } } })
  const router = createRouter({
    routeTree,
    rewrite:
      typeof document === "undefined"
        ? undefined
        : publicationRewrite(document.head.querySelector<HTMLMetaElement>(`meta[name="${PUBLICATION_META}"]`)?.content),
    context: { queryClient },
    defaultPreload: false,
    defaultPreloadStaleTime: 0,
    ssr: { nonce: nonce() },
    // Authentication and callback parameters are opaque strings, including "1".
    parseSearch(input) {
      const values: Record<string, string | string[]> = Object.create(null)
      for (const [key, value] of new URLSearchParams(input)) {
        const previous = values[key]
        values[key] = previous === undefined ? value : [...(Array.isArray(previous) ? previous : [previous]), value]
      }
      return values
    },
    stringifySearch(search) {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(search)) {
        for (const item of Array.isArray(value) ? value : [value]) if (item != null) params.append(key, String(item))
      }
      return params.size ? "?" + params : ""
    },
  })
  setupRouterSsrQueryIntegration({ router, queryClient })
  return router
}
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
