"use client"
import { useRef } from "react"
import { useLayoutSync } from "./effects"

export function useLiveRef<T>(value: T) {
  const live = useRef<T | null>(null)
  useLayoutSync(() => {
    live.current = value
    return () => { live.current = null }
  }, [value])
  return live
}
