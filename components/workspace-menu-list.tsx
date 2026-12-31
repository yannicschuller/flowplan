"use client";
// The workspaces in the workspace menu (#991): in the person's own order,
// a check on the current one. Rearranged by dragging an entry (a mouse or
// pen), with Alt/⌥ + ↑/↓ on a focused entry, or – on touch screens – in
// "Anordnen" / "Arrange" mode, where each entry has a handle to drag and
// two buttons, up and down, and a tap no longer switches. The order is saved
// per person on the server (`profile.workspaceOrder`,
// lib/user-workspace-order.ts). Holding Ctrl/⌘ + Shift shows each entry's
// number for Ctrl/⌘ + Shift + 1 … 9 (components/held-keys.tsx).
import { useEffect, useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowUp, ArrowsDownUp, Check, DotsSixVertical } from "@phosphor-icons/react";
import { activeKeymap, formatCombo } from "@/lib/keymap";
import { moveWorkspaceTo, stepWorkspace } from "@/lib/workspace-order";
import { WORKSPACE_SHORTCUT_COUNT } from "@/lib/workspace-shortcuts";
import { useT } from "./i18n";
import { HeldKeyBadge } from "./held-keys";
import { WorkspaceIcon } from "./workspace-icon";

type Item = { id: string; name: string; icon: string };
type Drag = { id: string; pointer: number; y: number; moving: boolean; before: number | null };

// The combination opening the nth workspace under the person's chord
// (lib/keymap.ts workspaceDigits, ⌘/Ctrl + Shift by default); "" without one.
export function workspaceShortcutCombo(n: number) {
  const chord = activeKeymap().workspaceDigits[0];
  return chord ? `${chord}+${n}` : "";
}
// The same as aria-keyshortcuts writes it ("Control+Shift+2").
const ariaCombo = (combo: string, mac: boolean) =>
  combo.split("+").map((part) => (part === "Mod" ? (mac ? "Meta" : "Control") : part === "Ctrl" ? "Control" : part)).join("+");

// A polite line for screen readers after a move (outside the menu, which
// holds menu items only).
let region: HTMLElement | null = null;
function announce(text: string) {
  if (!region?.isConnected) {
    region = document.createElement("div");
    region.className = "sr-only";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  const target = region;
  target.textContent = "";
  setTimeout(() => (target.textContent = text), 50);
}

export function WorkspaceMenuList({
  workspaces,
  current,
  mac,
  onSwitch,
  onReorder,
}: {
  workspaces: Item[];
  current: string;
  mac: boolean;
  onSwitch: (id: string) => void;
  onReorder: (ids: string[]) => void;
}) {
  const t = useT();
  // A touch screen: "Anordnen" besides dragging with a mouse or pen. (The
  // menu's content only renders in the browser, once opened.)
  const [touch] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches);
  const [arrange, setArrange] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // A drag ends with a click on the entry: no switch for that one.
  const dragged = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const ids = workspaces.map((w) => w.id);
  const update = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };
  useEffect(() => () => document.documentElement.classList.remove("workspace-dragging"), []);

  const move = (id: string, next: string[], focus: boolean) => {
    if (next.every((x, i) => x === ids[i])) return;
    onReorder(next);
    const w = workspaces.find((x) => x.id === id);
    const at = next.indexOf(id) + 1;
    if (w) announce(t(`„${w.name}“ ist jetzt an Position ${at} von ${next.length}.`, `“${w.name}” is now at position ${at} of ${next.length}.`));
    if (focus)
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-workspace-id="${CSS.escape(id)}"]`)?.focus());
  };

  // The up and down buttons in "Anordnen". The focus stays on the pressed one;
  // at the end of the list, where it is disabled, it goes to the other.
  const step = (button: HTMLElement, id: string, delta: -1 | 1) => {
    const next = stepWorkspace(ids, id, delta);
    move(id, next, false);
    const at = next.indexOf(id),
      ended = delta < 0 ? at === 0 : at === next.length - 1;
    const row = button.parentElement;
    requestAnimationFrame(() => {
      const stays = row?.querySelector<HTMLElement>(`[data-step="${ended ? -delta : delta}"]`);
      stays?.focus({ preventScroll: true });
      stays?.scrollIntoView({ block: "nearest" });
    });
  };

  // Where a dragged entry would go: before the entry under the pointer's
  // upper half, after it in the lower half (an index into the list as it is).
  const beforeAt = (y: number) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-workspace-id]") ?? [])];
    for (let i = 0; i < items.length; i++) {
      const box = items[i].getBoundingClientRect();
      if (y < box.top + box.height / 2) return i;
    }
    return items.length;
  };
  const start = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || workspaces.length < 2) return;
    dragged.current = false;
    update({ id, pointer: e.pointerId, y: e.clientY, moving: false, before: null });
  };
  const pointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.moving) {
      if (Math.abs(e.clientY - d.y) < 5) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      document.documentElement.classList.add("workspace-dragging");
    }
    const before = beforeAt(e.clientY);
    if (d.moving && before === d.before) return;
    update({ ...d, moving: true, before });
  };
  const end = (e: React.PointerEvent<HTMLElement>, commit: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointer !== e.pointerId) return;
    update(null);
    document.documentElement.classList.remove("workspace-dragging");
    if (!d.moving) return;
    dragged.current = true;
    setTimeout(() => (dragged.current = false), 0);
    if (!commit || d.before === null) return;
    const from = ids.indexOf(d.id);
    move(d.id, moveWorkspaceTo(ids, d.id, d.before > from ? d.before - 1 : d.before), false);
  };
  const dropClass = (i: number) => {
    if (!drag?.moving || drag.before === null) return "";
    const from = ids.indexOf(drag.id);
    if (drag.before === from || drag.before === from + 1) return "";
    if (drag.before === i) return " drop-before";
    return drag.before === ids.length && i === ids.length - 1 ? " drop-after" : "";
  };

  return (
    <div ref={list} role="none" className={`workspace-menu-list${arrange ? " arranging" : ""}`}>
      {workspaces.map((w, i) => {
        const number = i < WORKSPACE_SHORTCUT_COUNT ? i + 1 : null;
        const own = number ? workspaceShortcutCombo(number) : "";
        const combo = own ? formatCombo(own, mac) : "";
        const handlers = {
          onPointerMove: pointerMove,
          onPointerUp: (e: React.PointerEvent<HTMLElement>) => end(e, true),
          onPointerCancel: (e: React.PointerEvent<HTMLElement>) => end(e, false),
        };
        return (
          <div key={w.id} role="none" className="workspace-menu-row">
            <Dropdown.Item
              data-workspace-id={w.id}
              className={`dropdown-item workspace-menu-item${drag?.moving && drag.id === w.id ? " dragging" : ""}${dropClass(i)}`}
              aria-keyshortcuts={[own ? ariaCombo(own, mac) : "", "Alt+ArrowUp", "Alt+ArrowDown"].filter(Boolean).join(" ")}
              title={
                arrange ? undefined
                : combo ? t(`${w.name} (${combo}) · Ziehen oder Alt + Pfeil hoch/runter zum Anordnen`, `${w.name} (${combo}) · Drag or Alt + arrow up/down to arrange`)
                : t(`${w.name} · Ziehen oder Alt + Pfeil hoch/runter zum Anordnen`, `${w.name} · Drag or Alt + arrow up/down to arrange`)
              }
              onSelect={(e) => {
                if (arrange || dragged.current) {
                  e.preventDefault();
                  dragged.current = false;
                  return;
                }
                onSwitch(w.id);
              }}
              onKeyDown={(e) => {
                if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                e.stopPropagation();
                move(w.id, stepWorkspace(ids, w.id, e.key === "ArrowUp" ? -1 : 1), true);
              }}
              // A mouse or pen drags the entry itself; touch only by the
              // handle in "Anordnen" (a finger scrolls the menu).
              onPointerDown={(e) => {
                if (e.pointerType !== "touch" && !arrange) start(e, w.id);
              }}
              {...(arrange ? {} : handlers)}
            >
              {arrange && (
                <span
                  className="workspace-menu-handle"
                  aria-hidden="true"
                  data-no-edge-swipe=""
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    start(e, w.id);
                  }}
                  {...handlers}
                >
                  <DotsSixVertical size={16} />
                </span>
              )}
              <WorkspaceIcon name={w.name} icon={w.icon} small />
              <span className="workspace-menu-name">{w.name}</span>
              {w.id === current && <Check className="workspace-menu-check" aria-label={t("aktuell", "current")} />}
              {!arrange && <HeldKeyBadge chord="workspaces" number={number} />}
            </Dropdown.Item>
            {arrange &&
              ([-1, 1] as const).map((delta) => (
                <Dropdown.Item
                  key={delta}
                  className="dropdown-item workspace-menu-step"
                  data-step={delta}
                  disabled={delta < 0 ? i === 0 : i === workspaces.length - 1}
                  aria-label={delta < 0 ? t(`Nach oben: ${w.name}`, `Move up: ${w.name}`) : t(`Nach unten: ${w.name}`, `Move down: ${w.name}`)}
                  title={delta < 0 ? t("Nach oben", "Move up") : t("Nach unten", "Move down")}
                  // The button moves away under a resting mouse or trackpad:
                  // the menu would take the focus from it.
                  onPointerLeave={(e) => e.preventDefault()}
                  onSelect={(e) => {
                    e.preventDefault();
                    step(e.currentTarget as HTMLElement, w.id, delta);
                  }}
                >
                  {delta < 0 ? <ArrowUp /> : <ArrowDown />}
                </Dropdown.Item>
              ))}
          </div>
        );
      })}
      {touch && workspaces.length > 1 && (
        <Dropdown.Item
          className="dropdown-item workspace-menu-arrange"
          onSelect={(e) => {
            e.preventDefault();
            setArrange((on) => !on);
          }}
        >
          {arrange ? <Check /> : <ArrowsDownUp />}
          {arrange ? t("Fertig", "Done") : t("Anordnen", "Arrange")}
        </Dropdown.Item>
      )}
    </div>
  );
}
