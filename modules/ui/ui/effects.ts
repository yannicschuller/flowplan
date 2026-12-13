"use client"
import { useEffect, useLayoutEffect, type DependencyList, type EffectCallback } from "react"

type Unsubscribe = Exclude<ReturnType<EffectCallback>, void>

export const useSubscription: (subscribe: () => Unsubscribe, dependencies: DependencyList) => void = useEffect
export const useLayoutSync: (syncDomBeforePaint: EffectCallback, dependencies: DependencyList) => void = useLayoutEffect
