"use client";
import { useState } from "react";
import { createOnce } from "@/lib/once";

// For a form that creates something (lib/once.ts):
//   const creating = useOnce();
//   <form onSubmit={(e) => { e.preventDefault(); void creating.run(async () => …); }}>
//     <button disabled={creating.busy}>
export function useOnce() {
  const [busy, setBusy] = useState(false);
  const [run] = useState(() => createOnce(setBusy));
  return { busy, run };
}
