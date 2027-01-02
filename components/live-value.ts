"use client";
// A value that changes many times a second (others' pointers, a level meter,
// the time of a recording): kept beside React's state, so that only what
// shows it is drawn again and not the whole view around it.
import { useSyncExternalStore } from "react";

export type LiveValue<T> = { get: () => T; set: (next: T) => void; on: (listener: () => void) => () => void };
export function liveValue<T>(value: T): LiveValue<T> {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    on: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
// The value, or what `pick` takes from it (a plain value: it is compared).
export function useLive<T>(live: LiveValue<T>): T;
export function useLive<T, P>(live: LiveValue<T>, pick: (value: T) => P): P;
export function useLive<T, P>(live: LiveValue<T>, pick?: (value: T) => P) {
  const read = () => (pick ? pick(live.get()) : live.get());
  return useSyncExternalStore<T | P>(live.on, read, read);
}
