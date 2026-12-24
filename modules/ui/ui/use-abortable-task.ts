"use client"
import { useEffectEvent } from "react"
import { useSubscription } from "./effects"

type TaskOptions<T> = {
  delay?: number
  reload?: number
  // The task runs again when it changes, and gets it (the mark of a file's content, file-content.ts).
  revision?: string
  onStart?: () => void
  onSuccess?: (result: T) => void
  onError: (error: Error) => void
}

export function useAbortableTask<T>(
  task: (signal: AbortSignal, reload: number, revision?: string) => Promise<T>,
  { delay, reload = 0, revision, onStart, onSuccess, onError }: TaskOptions<T>,
) {
  const begin = useEffectEvent(() => onStart?.())
  const succeed = useEffectEvent((result: T) => onSuccess?.(result))
  const fail = useEffectEvent(onError)
  useSubscription(() => {
    const controller = new AbortController()
    const { signal } = controller
    begin()
    const run = async () => {
      try {
        const result = await task(signal, reload, revision)
        if (!signal.aborted) succeed(result)
      } catch (error) {
        if (!signal.aborted) fail(error instanceof Error ? error : new Error("Request failed"))
      }
    }
    const start = () => { run().catch(console.error) }
    const timer = delay === undefined ? undefined : setTimeout(start, delay)
    if (delay === undefined) start()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [task, delay, reload, revision])
}
