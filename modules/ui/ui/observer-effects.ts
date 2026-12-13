"use client"
import { useEffectEvent, useState, type RefObject } from "react"
import { useSubscription } from "./effects"

export function useResizeMeasure<T extends Element>(ref: RefObject<T | null>, measure: (element: T) => void) {
  const measureElement = useEffectEvent(measure)
  useSubscription(() => {
    const element = ref.current
    if (!element) return () => {}
    let active = true
    measureElement(element)
    const observer = globalThis.ResizeObserver && new ResizeObserver(() => {
      if (active && ref.current === element) measureElement(element)
    })
    observer?.observe(element)
    return () => {
      active = false
      observer?.disconnect()
    }
  }, [ref])
}

export function useNearOnce(
  ref: RefObject<Element | null>,
  { rootMargin, initiallyNear = false, fallback, entries = "any" }: {
    rootMargin: string
    initiallyNear?: boolean
    fallback: "show" | "skip"
    entries?: "first" | "any"
  },
) {
  const [near, setNear] = useState(initiallyNear)
  useSubscription(() => {
    const element = ref.current
    if (!element || near) return () => {}
    if (!globalThis.IntersectionObserver) {
      if (fallback === "show") setNear(true)
      return () => {}
    }
    let active = true
    const observer = new IntersectionObserver((batch) => {
      if (!active || ref.current !== element) return
      if (entries === "first" ? !batch[0]?.isIntersecting : !batch.some(entry => entry.isIntersecting)) return
      stop()
      setNear(true)
    }, { rootMargin })
    function stop() {
      if (!active) return
      active = false
      observer.disconnect()
    }
    observer.observe(element)
    return stop
  }, [ref, near, rootMargin, fallback, entries])
  return near
}
