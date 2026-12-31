"use client";
// Whether a form holds something else than it opened with: the `dirty` of a
// Modal whose fields live in state. `opening`: a change of it starts anew (a
// dialog that stays mounted while closed, another entry in the same form).
import { useRef } from "react";

export function useChanged(value: unknown, opening: unknown = true): boolean {
  const now = JSON.stringify(value);
  const start = useRef({ opening, now });
  if (start.current.opening !== opening) start.current = { opening, now };
  return now !== start.current.now;
}
