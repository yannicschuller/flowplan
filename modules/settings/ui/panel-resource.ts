import { useQueryClient } from "@tanstack/react-query"
import { usePanelKey, usePanelQuery, useQuerySession } from "@/modules/ui/ui/query-boundary"
import { api } from "@/modules/ui/ui/ui"

export function useSettingsResource<T>(
  url: string,
  {
    enabled = true,
    refreshKey = 0,
    onError,
  }: { enabled?: boolean; refreshKey?: number | readonly unknown[]; onError?: (message: string) => void } = {},
) {
  const client = useQueryClient()
  const session = useQuerySession()
  const key = ["settings", url, refreshKey]
  const queryKey = usePanelKey(key)
  const query = usePanelQuery<T>(
    key,
    async (signal) => {
      try {
        return await api<T>(url, undefined, {}, signal)
      } catch (error) {
        if (!signal.aborted) onError?.(error instanceof Error ? error.message : String(error))
        throw error
      }
    },
    enabled,
  )
  // Some commands return the whole updated resource. A reload already
  // in flight must not replace that result or restore a revoked grant.
  function replace(next: T) {
    if (!session || session.signal.aborted || !client.getQueryState(queryKey)) return
    const canceled = client.cancelQueries({ queryKey, exact: true })
    client.setQueryData(queryKey, next)
    return canceled
  }
  return { query, replace }
}
