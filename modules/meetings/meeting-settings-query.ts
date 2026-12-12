import { mutationOptions, queryOptions, type QueryClient } from "@tanstack/react-query"
import type { QuerySession } from "@/modules/ui/ui/query-boundary"
import { getJson, postJson } from "./meeting-fetch"
import type { MeetingSettingsAnswer } from "./meetings"

export type SettingsChange = Partial<MeetingSettingsAnswer>

export function meetingSettingsQuery(session: QuerySession | null, workspaceId: string, locale: string) {
  return queryOptions({
    queryKey: ["account", session?.accountId, "meeting-settings", workspaceId, locale] as const,
    queryFn: ({ signal }) => getJson<MeetingSettingsAnswer>(`/api/meetings/settings?workspaceId=${encodeURIComponent(workspaceId)}`, signal),
    enabled: !!session && !!workspaceId,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  })
}

export function saveMeetingSettingsMutation(client: QueryClient, session: QuerySession | null, workspaceId: string, locale: string) {
  const { queryKey } = meetingSettingsQuery(session, workspaceId, locale)
  const filter = { queryKey, exact: true }
  return mutationOptions({
    mutationKey: queryKey,
    scope: { id: JSON.stringify(queryKey.slice(0, -1)) },
    gcTime: 0,
    retry: false,
    networkMode: "always",
    onMutate: () => client.cancelQueries(filter),
    mutationFn: (settings: SettingsChange) => {
      if (!session) throw new Error("Session ended")
      session.signal.throwIfAborted()
      return postJson<MeetingSettingsAnswer>("/api/meetings/settings", { workspaceId, settings }, session.signal)
    },
    onSuccess: async (confirmed) => {
      if (!session || session.signal.aborted) return
      // Reopening the panel during a save can start another stale GET.
      await client.cancelQueries(filter)
      if (!session.signal.aborted && client.getQueryState(queryKey)) client.setQueryData(queryKey, confirmed)
    },
  })
}
