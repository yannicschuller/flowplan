// A diagnostic for taps that seem to go nowhere (a button that does not
// react on one device only): with "#debug-taps" in the address, every tap
// shows for a few seconds what was really hit – the element under the
// finger and the ones below it, which events arrived and whether something
// cancelled them. "#debug-taps-off" turns it off again. It stays on for the
// tab (sessionStorage), so the page can be used normally meanwhile. Loaded
// only when switched on (components/workspace-app.tsx); nothing is sent
// anywhere, the box is plain text (no HTML).

const KEY = "flowplan:debug-taps";

export function tapDebugWanted(): boolean {
  try {
    const hash = location.hash;
    if (hash.includes("debug-taps-off")) {
      sessionStorage.removeItem(KEY);
      return false;
    }
    if (hash.includes("debug-taps")) sessionStorage.setItem(KEY, "1");
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

// "button.icon-button.history-button" – enough to tell elements apart.
export function describeElement(el: Element | null): string {
  if (!el) return "–";
  const classes = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
  const label = el.getAttribute("aria-label");
  return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${classes.map((c) => `.${c}`).join("")}${label ? ` "${label.slice(0, 30)}"` : ""}`;
}

type Seen = { type: string; target: string; prevented: boolean };

export function startTapDebug(): () => void {
  const box = document.createElement("div");
  box.className = "tap-debug";
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "polite");
  document.body.append(box);
  let events: Seen[] = [];
  let point: { x: number; y: number } | null = null;
  let hideTimer = 0;
  let flushTimer = 0;
  const show = () => {
    if (!point) return;
    const stack = document.elementsFromPoint(point.x, point.y).filter((el) => el !== box && !box.contains(el)).slice(0, 5);
    const de = document.documentElement.lang.startsWith("de");
    const lines = [
      `${de ? "Tipp bei" : "Tap at"} ${Math.round(point.x)}, ${Math.round(point.y)}`,
      de ? "Oben liegt:" : "On top:",
      ...stack.map((el, i) => `${i + 1}. ${describeElement(el)}`),
      de ? "Ereignisse:" : "Events:",
      ...events.map((e) => `${e.type} → ${e.target}${e.prevented ? (de ? " (abgebrochen)" : " (cancelled)") : ""}`),
    ];
    box.textContent = lines.join("\n");
    box.classList.add("visible");
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => box.classList.remove("visible"), 6000);
  };
  const record = (e: Event) => {
    if (box.contains(e.target as Node)) return;
    if (e.type === "touchstart" || (e.type === "pointerdown" && !point)) {
      const t = e as TouchEvent & PointerEvent;
      const p = "touches" in t && t.touches?.[0] ? t.touches[0] : t;
      point = { x: p.clientX, y: p.clientY };
      events = [];
    }
    // Read defaultPrevented after every listener ran (bubble phase done).
    const seen: Seen = { type: e.type, target: describeElement(e.target as Element), prevented: false };
    events.push(seen);
    window.setTimeout(() => {
      seen.prevented = e.defaultPrevented;
    }, 0);
    window.clearTimeout(flushTimer);
    flushTimer = window.setTimeout(() => {
      show();
      point = null;
    }, 400);
  };
  const types = ["touchstart", "touchend", "touchcancel", "pointerdown", "pointerup", "pointercancel", "click"] as const;
  for (const type of types) window.addEventListener(type, record, { capture: true, passive: true });
  return () => {
    for (const type of types) window.removeEventListener(type, record, { capture: true });
    window.clearTimeout(hideTimer);
    window.clearTimeout(flushTimer);
    box.remove();
  };
}
