"use client"

import { useMutation, useMutationState, useQuery, useQueryClient, type Mutation } from "@tanstack/react-query"
import { useLocale } from "@/modules/i18n/ui/i18n"
import { useQuerySession } from "@/modules/ui/ui/query-boundary"
import { meetingSettingsQuery, saveMeetingSettingsMutation, type SettingsChange } from "../meeting-settings-query"

export function useMeetingSettings(workspaceId: string, onError: (message: string) => void) {
  const session = useQuerySession()
  const locale = useLocale()
  const client = useQueryClient()
  const options = meetingSettingsQuery(session, workspaceId, locale)
  const read = useQuery(options)
  const optionsForSave = saveMeetingSettingsMutation(client, session, workspaceId, locale)
  const mutation = useMutation({
    ...optionsForSave,
    onError: (error) => {
      if (!session?.signal.aborted) onError(error.message)
    },
  })
  const pending = useMutationState<SettingsChange | undefined, Mutation<NonNullable<typeof read.data>, Error, SettingsChange>>({
    filters: { mutationKey: optionsForSave.mutationKey, exact: true, status: "pending" },
    select: (item) => item.state.variables,
  })
  // Render all unsaved patches on top of the last confirmed server response.
  // If one fails only its own patch disappears, including after a remount.
  const settings = read.data && pending.length ? Object.assign({}, read.data, ...pending) : read.data
  return { settings, read, mutation }
}
