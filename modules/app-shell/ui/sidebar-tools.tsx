"use client";
// The less used places at the bottom of the sidebar (Vorlagen, Medien, Tags,
// Graph, Papierkorb, Einstellungen, Tastenkürzel, Administration). Wider
// windows show a popover next to Settings; on phones (the drawer,
// up to 767 px, app/globals.css) the footer’s "Mehr" button opens them as
// a list in a bottom sheet, so the page tree above keeps
// the height (#185, #613). Both come from the same list, rendered by
// modules/app-shell/ui/workspace-app.tsx. The account's entries (design, about,
// legal, sign out) are in the workspace menu at the bottom of the sidebar on
// every screen (#565), so the sheet holds the tools alone (#613). Which
// symbols the row shows is each person's choice (#589,
// modules/shared/sidebar-tools-pref.ts): a right click – on touch screens a long
// press – on a symbol offers to hide it or to customize the row in
// Settings.
import { nodeOf } from "@/modules/ui/dom-target";
import { Fragment, useRef, useState, type ReactElement, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Popover } from "@base-ui/react/popover";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { CaretRight, DotsNine, EyeSlash, SlidersHorizontal, Toolbox, type Icon } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";

export type SidebarTool = {
  id: string;
  // The name read out and shown in the sheet.
  label: string;
  // The tooltip of the symbol (default: the label).
  title?: string;
  icon: Icon;
  selected?: boolean;
  className?: string;
  onSelect: () => void;
  // A menu the symbol opens instead (the "?": modules/app-shell/ui/help-menu.tsx,
  // #846), given the symbol's button as its trigger.
  menu?: (button: ReactElement, onChoose?: () => void) => ReactElement;
};

type ToolProps = { tools: SidebarTool[]; onHide?: (id: string) => void; onCustomize?: () => void };

// Use a non-modal popover so the help and per-tool menus keep their own
// keyboard navigation and dismissal. Their portalled events also bubble here.
export function SidebarToolsPopover(props: ToolProps) {
  const t = useT();
  const title = t("Mehr", "More");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEscapeLayer(open, (event) => {
    event.preventDefault();
    setOpen(false);
    trigger.current?.focus();
  });
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (details.reason === "escape-key") return details.cancel();
        setOpen(next);
      }}
    >
      <Popover.Trigger ref={trigger} className="icon-button sidebar-tools-toggle" aria-label={title} title={title}>
        <DotsNine size={20} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="sidebar-tools-positioner"
          anchor={() => trigger.current?.parentElement ?? null}
          side="top"
          align="end"
          sideOffset={6}
          collisionAvoidance={{ side: "none", align: "shift", fallbackAxisSide: "none" }}
          collisionPadding={safeCollisionPadding()}
        >
          <Popover.Popup
            className="dropdown sidebar-tools-popup"
            aria-label={title}
            style={{ maxWidth: "var(--anchor-width)", maxHeight: "var(--available-height)", transformOrigin: "var(--transform-origin)" }}
            finalFocus={false}
            onKeyDownCapture={(e) => {
              if (!e.currentTarget.contains(nodeOf(e.target)) || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
              e.preventDefault();
              e.stopPropagation();
              const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-sidebar-tool]"));
              const index = items.findIndex((item) => item === document.activeElement);
              if (e.key === "Home") items[0]?.focus();
              else if (e.key === "End") items.at(-1)?.focus();
              else if (e.key === "ArrowDown") (items[index + 1] ?? items[0])?.focus();
              else (items[index - 1] ?? items.at(-1))?.focus();
            }}
          >
            <SidebarToolRow {...props} onChoose={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

// Settings and Help are single icons in the footer. In the popover each
// button also shows its name. Both keep the same right-click and long-press actions.
export function SidebarToolRow({ tools, onHide, onCustomize, onChoose }: ToolProps & { onChoose?: () => void }) {
  const t = useT();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const row = useRef<HTMLDivElement>(null);
  // Where the focus goes when the menu closes (a symbol's id; null: none).
  const focusAfter = useRef<string | null>(null);
  // Touch: holding a symbol for half a second opens its menu; moving the
  // finger or letting go earlier is a tap as usual.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; opened: boolean } | null>(null);
  const withMenu = !!(onHide || onCustomize);
  const open = (id: string, x: number, y: number) => {
    focusAfter.current = id;
    setMenu({ id, x, y });
  };
  const focusTool = (id: string | null) => {
    if (!id) return;
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(`[data-sidebar-tool="${id}"]`)?.focus());
  };
  const menuHandlers = (id: string) =>
    withMenu
      ? {
          onContextMenu: (e: ReactMouseEvent<HTMLButtonElement>) => {
            e.preventDefault();
            // A long press already opened it (Android sends contextmenu too).
            if (press.current?.opened) return;
            open(id, e.clientX, e.clientY);
          },
          onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => {
            if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
            e.preventDefault();
            const box = e.currentTarget.getBoundingClientRect();
            open(id, box.left + box.width / 2, box.top);
          },
          onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
            clearTimeout(press.current?.timer);
            if (e.pointerType !== "touch") {
              press.current = null;
              return;
            }
            const { clientX: x, clientY: y } = e;
            press.current = {
              x,
              y,
              opened: false,
              timer: setTimeout(() => {
                if (!press.current) return;
                press.current.opened = true;
                navigator.vibrate?.(10);
                open(id, x, y);
              }, 480),
            };
          },
          onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
            const state = press.current;
            if (state && !state.opened && Math.hypot(e.clientX - state.x, e.clientY - state.y) > 8) {
              clearTimeout(state.timer);
              press.current = null;
            }
          },
          onPointerUp: () => {
            if (press.current && !press.current.opened) {
              clearTimeout(press.current.timer);
              press.current = null;
            }
          },
          onPointerCancel: () => {
            clearTimeout(press.current?.timer);
            press.current = null;
          },
          // The tap that ends a long press must not also open the place.
          onClickCapture: (e: ReactMouseEvent<HTMLButtonElement>) => {
            if (press.current?.opened) {
              e.preventDefault();
              e.stopPropagation();
              press.current = null;
            }
          },
        }
      : {};
  const target = menu ? tools.find((tool) => tool.id === menu.id) : undefined;
  return (
    <div className={onChoose ? "sidebar-tool-list" : "sidebar-tools"} ref={row}>
      {tools.map(({ id, label, title, icon: ToolIcon, selected, className, onSelect, menu: toolMenu }) => {
        const button = (
          <button
            key={id}
            data-sidebar-tool={id}
            aria-label={label}
            title={title ?? (onChoose ? undefined : label)}
            // The place shown now, as in the sheet (#698).
            aria-current={selected ? "page" : undefined}
            className={[onChoose && "dropdown-item", className, selected ? "selected" : ""].filter(Boolean).join(" ") || undefined}
            onClick={toolMenu ? undefined : () => {
              onChoose?.();
              onSelect();
            }}
            {...menuHandlers(id)}
          >
            <ToolIcon size={18} aria-hidden />
            {onChoose && <span>{label}</span>}
            {onChoose && toolMenu && <CaretRight aria-hidden />}
          </button>
        );
        return toolMenu ? <Fragment key={id}>{toolMenu(button, onChoose)}</Fragment> : button;
      })}
      {menu && target && (
        <Dropdown.Root open modal={false} onOpenChange={(o) => !o && setMenu(null)}>
          {/* The popover is transformed. Keep the fixed anchor in viewport coordinates. */}
          {createPortal(
            <Dropdown.Trigger asChild>
              <span className="context-anchor position-fixed size-fixed-0 pointer-events-none" style={{ left: menu.x, top: menu.y }} aria-hidden="true" />
            </Dropdown.Trigger>,
            document.body,
          )}
          <Dropdown.Portal>
            <MenuContent
              className="dropdown sidebar-tool-menu"
              side="top"
              align="start"
              sideOffset={4}
              collisionPadding={safeCollisionPadding()}
              aria-label={t(`Aktionen für ${target.label}`, `Actions for ${target.label}`)}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                focusTool(focusAfter.current);
              }}
            >
              {onHide && (
                <Dropdown.Item
                  className="dropdown-item"
                  onSelect={() => {
                    // The focus moves on to the next symbol (or the one before).
                    const index = tools.findIndex((tool) => tool.id === target.id);
                    focusAfter.current = (tools[index + 1] ?? tools[index - 1])?.id ?? null;
                    onHide(target.id);
                    // The symbol is gone with its menu: no close event may come.
                    focusTool(focusAfter.current);
                  }}
                >
                  <EyeSlash />
                  {t("Aus Leiste ausblenden", "Hide from toolbar")}
                </Dropdown.Item>
              )}
              {onCustomize && (
                <Dropdown.Item
                  className="dropdown-item"
                  onSelect={() => {
                    focusAfter.current = null;
                    onChoose?.();
                    onCustomize();
                  }}
                >
                  <SlidersHorizontal />
                  {t("Leiste anpassen …", "Customise toolbar…")}
                </Dropdown.Item>
              )}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
    </div>
  );
}

// "Mehr" and its sheet (shown on phones only, app/mobile-ux.css).
// `after`: more below the places (the Feedback entries, #846), given a
// function that closes the sheet.
export function SidebarMore({ tools, after }: { tools: SidebarTool[]; after?: (close: () => void) => ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // A chosen tool takes the focus where it leads (another dialog, a screen
  // after the drawer closed).
  const [chosen, setChosen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = t("Mehr", "More");
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="sidebar-more"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setChosen(false);
          setOpen(true);
        }}
      >
        <Toolbox size={18} aria-hidden />
        <span>{title}</span>
      </button>
      <Modal
        open={open}
        sheet
        title={title}
        className="sidebar-more-sheet"
        onClose={() => setOpen(false)}
        onCloseAutoFocus={(event) => {
          // Otherwise back to "Mehr" – also after a tap, which on iOS does
          // not focus the button it opened from.
          event.preventDefault();
          if (!chosen) trigger.current?.focus();
        }}
      >
        <ul className="sidebar-more-list">
          {tools.map(({ id, label, icon: ToolIcon, selected, onSelect }) => (
            <li key={id}>
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                className={selected ? "selected" : undefined}
                onClick={() => {
                  setChosen(true);
                  setOpen(false);
                  onSelect();
                }}
              >
                <ToolIcon size={22} aria-hidden />
                <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
        {after?.(() => {
          setChosen(true);
          setOpen(false);
        })}
      </Modal>
    </>
  );
}
