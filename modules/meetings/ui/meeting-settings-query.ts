"use client"

import { useMutation, useMutationState, useQuery, useQueryClient, type Mutation } from "@tanstack/react-query"
import { useReducer, useState, type ChangeEvent } from "react"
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
  // Query batches notifications. Render the patch in the click event so a
  // controlled checkbox or a second click sees the new value immediately.
  const [, renderPending] = useReducer((revision: number) => revision + 1, 0)
  const save = (change: SettingsChange) => {
    mutation.mutate(change)
    renderPending()
  }
  return { settings, read, pending, save }
}

export function useMeetingTextField(
  { settings, read, pending, save }: ReturnType<typeof useMeetingSettings>,
  field: "prompt" | "glossary" | "consentText",
) {
  const [draft, setDraft] = useState<string | null>(null)
  // A queued edit can still replace the confirmed value, even when the
  // user has typed the original text again. Keep the draft until it settles.
  if (draft !== null && draft === read.data?.[field] && !pending.some((change) => change?.[field] !== undefined)) {
    setDraft(null)
  }
  return {
    value: draft ?? settings?.[field] ?? "",
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value),
    onBlur: () => {
      if (draft !== null && draft !== settings?.[field]) save({ [field]: draft })
    },
  }
}
