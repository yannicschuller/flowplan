"use client"

import { useSubscription } from "@/modules/ui/ui/effects"
import { createContext, useContext, useRef, useState, type ReactNode } from "react"
import { QueryClient, QueryClientContext, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { onAppCacheClear as subscribeToAppCacheClear } from "@/modules/shared/swr-cache"
import { useLocale } from "@/modules/i18n/ui/i18n"

export type QuerySession = { accountId: string; signal: AbortSignal }
export const WorkspaceQueryScope = createContext<string | null>(null)
const SessionContext = createContext<QuerySession | null>(null)

export function useQuerySession() {
  return useContext(SessionContext)
}

type Props = { accountId?: string; children: ReactNode }

export function QueryBoundary({ accountId, children }: Props) {
  return (
    <AccountQueries key={accountId} accountId={accountId}>
      {children}
    </AccountQueries>
  )
}

function AccountQueries({ accountId, children }: Props) {
  const routerClient = useContext(QueryClientContext)
  const [client] = useState(() => routerClient ?? new QueryClient())
  const [controller] = useState(() => new AbortController())
  const [session, setSession] = useState<QuerySession | null>(() => (accountId ? { accountId, signal: controller.signal } : null))
  const mounted = useRef(false)
  useSubscription(() => {
    mounted.current = true
    const stop = subscribeToAppCacheClear(() => {
      controller.abort()
      setSession(null)
      client.clear()
    })
    return () => {
      stop()
      mounted.current = false
      // StrictMode immediately re-runs the effect with the same session.
      queueMicrotask(() => {
        if (mounted.current) return
        controller.abort()
        if (accountId) client.removeQueries({ queryKey: ["account", accountId] })
      })
    }
  }, [accountId, client, controller])

  const content = <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
  return routerClient ? content : <QueryClientProvider client={client}>{content}</QueryClientProvider>
}

export function usePanelKey(key: readonly unknown[]) {
  return ["account", useQuerySession()?.accountId, useContext(WorkspaceQueryScope), useLocale(), ...key] as const
}

// Ephemeral UI reads are useful only while their panel is open. A scope change
// detaches the observer and aborts the obsolete request, including its debounce.
export function usePanelQuery<T>(key: readonly unknown[], read: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const queryKey = usePanelKey(key)
  return useQuery({
    queryKey,
    enabled: !!queryKey[1] && enabled,
    queryFn: ({ signal }) => read(signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  })
}

export function waitForInput(signal: AbortSignal, ms: number) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel)
      resolve()
    }, ms)
    signal.addEventListener("abort", cancel, { once: true })
  })
}
