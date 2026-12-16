import { useEventListener } from "@/modules/ui/ui/browser-effects";
export function usePageDragEnd(active: boolean, end: () => void) {
  const target = active ? globalThis.document : null;
  useEventListener(target, "dragend", end, true);
  useEventListener(target, "drop", end);
  useEventListener(target, "mousemove", (event) => {
    if (event.buttons === 0) end();
  }, true);
  useEventListener(target, "keydown", (event) => {
    if (event.key === "Escape") end();
  }, true);
}
