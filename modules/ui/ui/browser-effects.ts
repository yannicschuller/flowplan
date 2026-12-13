"use client"
import { useEffectEvent, useState } from "react"
import { useSubscription } from "./effects"

type ListenerOptions = boolean | AddEventListenerOptions
type EventFor<Map, Key extends string> = Key extends keyof Map ? Map[Key] : Event
type TargetEvent<T, K extends string> = T extends Window
  ? EventFor<WindowEventMap, K>
  : T extends Document
    ? EventFor<DocumentEventMap, K>
    : T extends HTMLElement
      ? EventFor<HTMLElementEventMap, K>
      : Event

export function useEventListener<T extends EventTarget, K extends string>(
  target: T | null | undefined,
  type: K,
  listener: (event: TargetEvent<T, K>) => void,
  options?: ListenerOptions,
): void
export function useEventListener(target: EventTarget | null | undefined, type: string, listener: (event: Event) => void, options?: ListenerOptions) {
  const onEvent = useEffectEvent(listener)
  const { capture = false, passive, once = false, signal } = options === true || options === false ? { capture: options } : options ?? {}
  useSubscription(() => {
    const handle = (event: Event) => onEvent(event)
    target?.addEventListener(type, handle, { capture, passive, once, signal })
    return () => target?.removeEventListener(type, handle, capture)
  }, [target, type, capture, passive, once, signal])
}

export function useWindowListener<K extends string>(type: K, listener: (event: EventFor<WindowEventMap, K>) => void, options?: ListenerOptions) {
  useEventListener(globalThis.window, type, listener, options)
}

export function useDocumentListener<K extends string>(type: K, listener: (event: EventFor<DocumentEventMap, K>) => void, options?: ListenerOptions) {
  useEventListener(globalThis.document, type, listener, options)
}

export function useInterval(callback: () => void, delayMs: number | null) {
  const tick = useEffectEvent(callback)
  useSubscription(() => {
    const id = delayMs === null ? undefined : setInterval(() => tick(), delayMs)
    return () => clearInterval(id)
  }, [delayMs])
}

export function useTimeout(callback: () => void, delayMs: number | null) {
  const fire = useEffectEvent(callback)
  useSubscription(() => {
    const id = delayMs === null ? undefined : setTimeout(() => fire(), delayMs)
    return () => clearTimeout(id)
  }, [delayMs])
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(() => value)
  useSubscription(() => {
    const id = setTimeout(() => setDebounced(() => value), delayMs)
    return () => clearTimeout(id)
  }, [value, delayMs])
  return debounced
}
