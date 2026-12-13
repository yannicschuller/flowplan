"use client"
import { useMemo, useSyncExternalStore } from "react"

const serverSnapshot = () => false

function queryStore(query: string | null, initial: "deferred" | "immediate") {
  const read = () => query === null ? undefined : globalThis.window?.matchMedia?.(query)
  let media = initial === "immediate" ? read() : undefined
  return {
    snapshot: () => media?.matches ?? false,
    subscribe(notify: () => void) {
      media ??= read()
      const list = media
      list?.addEventListener("change", notify)
      return () => list?.removeEventListener("change", notify)
    },
  }
}

export function useMediaQuery(query: string | null, initial: "deferred" | "immediate" = "deferred") {
  const store = useMemo(() => queryStore(query, initial), [query, initial])
  return useSyncExternalStore(store.subscribe, store.snapshot, serverSnapshot)
}
