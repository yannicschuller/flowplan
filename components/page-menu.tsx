"use client";
// The page's "⋯" menu (components/workspace-app.tsx): a dropdown on wider
// screens, a bottom sheet on phones (Modal `sheet`, components/ui.tsx), so
// its many entries scroll to the last one instead of running behind the
// editor's toolbar. The entries are written once with Item, CheckboxItem,
// Group, Section, Sub and Separator from here; they render as Radix menu
// items in the dropdown and as buttons in the sheet – there still a menu of
// menu items (roles, checked state, arrow keys), so it reads and is found
// alike. Sections carry a label and a line above (design review: some 25
// entries in one list).
//
// A sheet has levels: First holds the handful of entries people look for,
// Sub ("Darstellung …") and More ("Mehr …") open a level of their own in
// the same sheet, with a way back at its top; the browser's and the app's
// back take the same step (lib/app-back.ts). In the dropdown both are
// submenus, so the first level is the same everywhere and ends with "In den
// Papierkorb". The page tree's own menu and that of a space (Content) are
// built from the same parts, so they read alike.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent, MenuSub, MenuSubContent, MenuSubTrigger } from "./menu-sheet";
import { MenuSwitch } from "./menu-switch";
import { Children, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent, type ReactNode } from "react";
import { CaretLeft, CaretRight, DotsThreeOutline } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { safeCollisionPadding } from "./safe-area";
import { Modal } from "./ui";
import { addBackCloser } from "@/lib/app-back";
import { nextMenuIndex } from "@/lib/menu-keys";
import { wholeMenu } from "@/lib/menu-sheet";

// Set inside the sheet: closes it after an entry was chosen.
const SheetMenu = createContext<(() => void) | null>(null);

// Closes the menu, dropdown or sheet, for an entry that kept it open first
// (SwitchItem).
const CloseMenu = createContext<(() => void) | undefined>(undefined);

// The level a sheet shows: null the first one, else the label of the Sub or
// More that is open. Not set in the dropdown.
const Levels = createContext<{ level: string | null; open: (level: string | null) => void } | null>(null);

function useLevels(sheet: boolean) {
  const [level, open] = useState<string | null>(null);
  // Back leaves the level first, then closes the sheet.
  useEffect(() => (level === null ? undefined : addBackCloser(() => open(null))), [level]);
  const value = useMemo(() => (sheet ? { level, open } : null), [sheet, level]);
  // So does Escape, but not the sheet's own close button.
  const escape = (event: Event) => {
    if (!sheet || level === null || wholeMenu.has(event)) return;
    event.preventDefault();
    open(null);
  };
  return { level: sheet ? level : null, open, value, escape };
}

// The content of a menu opened by a right click or a long press (the page
// tree): Radix's, with the levels while it is a sheet.
export function Content({ sheet, onClose, children, ...props }: { sheet: boolean; onClose?: () => void } & Omit<ComponentPropsWithoutRef<typeof MenuContent>, "sheetTitle">) {
  const levels = useLevels(sheet);
  return (
    <MenuContent {...props} sheetTitle={levels.level ?? undefined} onEscapeKeyDown={levels.escape}>
      <CloseMenu.Provider value={onClose}>
        <Levels.Provider value={levels.value}>{children}</Levels.Provider>
      </CloseMenu.Provider>
    </MenuContent>
  );
}

export function Root({
  label,
  sheet,
  icon,
  children,
}: {
  // The trigger's name and the sheet's title.
  label: string;
  sheet: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const levels = useLevels(sheet);
  const close = () => {
    setOpen(false);
    levels.open(null);
  };
  if (!sheet)
    return (
      <Dropdown.Root open={open} onOpenChange={setOpen}>
        <Dropdown.Trigger className="icon-button" aria-label={label}>
          {icon}
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end">
            <CloseMenu.Provider value={close}>{children}</CloseMenu.Provider>
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
    );
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="icon-button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {icon}
      </button>
      <Modal
        open={open}
        sheet
        title={levels.level ?? label}
        className="page-menu-sheet"
        onClose={close}
        onEscapeKeyDown={levels.escape}
        onCloseAutoFocus={(event) => {
          // A chosen entry may open a dialog of its own, which keeps the
          // focus; otherwise it returns to "⋯" (also after a tap, which on
          // iOS does not focus the button).
          event.preventDefault();
          requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!active || active === document.body) trigger.current?.focus();
          });
        }}
      >
        <SheetMenu.Provider value={close}>
          <CloseMenu.Provider value={close}>
            <Levels.Provider value={levels.value}>
              <div className="page-menu-sheet-list" role="menu" aria-label={label} onKeyDown={moveFocus}>
                {children}
              </div>
            </Levels.Provider>
          </CloseMenu.Provider>
        </SheetMenu.Provider>
      </Modal>
    </>
  );
}

// Up, Down, Home and End move between the entries, as in the dropdown.
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']:not([aria-disabled='true'])")];
  const next = nextMenuIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length);
  if (next === null) return;
  event.preventDefault();
  items[next].focus();
}

type ItemProps = {
  className?: string;
  disabled?: boolean;
  title?: string;
  // As Radix: preventDefault() keeps the menu open.
  onSelect?: (event: Event) => void;
  children: ReactNode;
};

// Runs the entry's action and closes the sheet unless it was kept open.
function choose({ onSelect, disabled }: ItemProps, close: () => void) {
  if (disabled) return;
  const event = new Event("select", { cancelable: true });
  onSelect?.(event);
  if (!event.defaultPrevented) close();
}

export function Item({ className, disabled, title, onSelect, children }: ItemProps) {
  const close = useContext(SheetMenu);
  if (!close)
    return (
      <Dropdown.Item className={className} disabled={disabled} title={title} onSelect={onSelect}>
        {children}
      </Dropdown.Item>
    );
  return (
    <button
      type="button"
      role="menuitem"
      className={className}
      aria-disabled={disabled || undefined}
      data-disabled={disabled ? "" : undefined}
      title={title}
      onClick={() => choose({ onSelect, disabled, children }, close)}
    >
      {children}
    </button>
  );
}

export function CheckboxItem({ checked, ...props }: ItemProps & { checked: boolean }) {
  const close = useContext(SheetMenu);
  if (!close)
    return (
      <Dropdown.CheckboxItem
        className={props.className}
        disabled={props.disabled}
        title={props.title}
        checked={checked}
        onSelect={props.onSelect}
      >
        {props.children}
      </Dropdown.CheckboxItem>
    );
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      className={props.className}
      aria-disabled={props.disabled || undefined}
      data-disabled={props.disabled ? "" : undefined}
      title={props.title}
      aria-checked={checked}
      data-state={checked ? "checked" : "unchecked"}
      onClick={() => choose(props, close)}
    >
      {props.children}
    </button>
  );
}

// An entry with a switch at its end: the menu stays open, so one sees it
// change and can go on (#2101). `onSwitch` may answer false when something
// else needs the screen now; the menu then closes.
export function SwitchItem({ on, onSwitch, children, ...props }: Omit<ItemProps, "onSelect"> & { on: boolean; onSwitch?: () => unknown }) {
  const close = useContext(CloseMenu);
  return (
    <CheckboxItem
      {...props}
      checked={on}
      onSelect={(event) => {
        event.preventDefault();
        void Promise.resolve(onSwitch?.()).then((done) => {
          if (done === false) close?.();
        });
      }}
    >
      {children}
      <MenuSwitch on={on} />
    </CheckboxItem>
  );
}

export function Group({ className, children }: { className?: string; children: ReactNode }) {
  const close = useContext(SheetMenu);
  if (!close) return <Dropdown.Group className={className}>{children}</Dropdown.Group>;
  return (
    <div role="group" className={className}>
      {children}
    </div>
  );
}

export function Separator({ className }: { className?: string }) {
  const close = useContext(SheetMenu);
  if (!close) return <Dropdown.Separator className={className} />;
  return <div role="separator" className={className} />;
}

// A labelled part of the menu ("Bearbeiten", "Teilen & Export" …): a group
// named by its label, with a line above unless it comes first. Left out
// when none of its entries applies.
export function Section({ label, children }: { label: string; children: ReactNode }) {
  const close = useContext(SheetMenu);
  if (!Children.toArray(children).length) return null;
  if (!close)
    return (
      <Dropdown.Group className="page-menu-section" aria-label={label}>
        <Dropdown.Label className="page-menu-label" aria-hidden="true">
          {label}
        </Dropdown.Label>
        {children}
      </Dropdown.Group>
    );
  return (
    <div role="group" className="page-menu-section" aria-label={label}>
      <div className="page-menu-label" aria-hidden="true">
        {label}
      </div>
      {children}
    </div>
  );
}

// What the first level shows; gone while another level is open.
export function First({ children }: { children: ReactNode }) {
  return useContext(Levels)?.level ? null : <>{children}</>;
}

// A level of its own in the sheet: an entry on the first one ("Mehr …") and,
// once chosen, its entries below the way back.
function Level({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  const t = useT();
  const levels = useContext(Levels)!;
  const shown = levels.level === label;
  // The chosen entry is gone: the focus goes to the way back, and after it
  // to the entry again.
  const was = useRef(shown);
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    mark.current?.closest<HTMLElement>("[role='menuitem']")?.focus();
  }, [shown]);
  if (levels.level !== null && !shown) return null;
  const step = (to: string | null) => (event: Event) => {
    event.preventDefault();
    levels.open(to);
  };
  if (!shown)
    return (
      <Item className="dropdown-item page-menu-level" onSelect={step(label)}>
        {icon}
        <span ref={mark}>{label} …</span>
        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
      </Item>
    );
  return (
    <>
      <Item className="dropdown-item page-menu-back" onSelect={step(null)}>
        <CaretLeft />
        <span ref={mark}>{t("Zurück", "Back")}</span>
      </Item>
      <Separator className="dropdown-separator" />
      {children}
    </>
  );
}

// A submenu ("Darstellung"): opens beside the dropdown (hover, click or
// the right arrow); a level of its own in the sheet. With `blocked`, why
// none of its entries applies now, it stays as a disabled entry.
export function Sub({ label, icon, blocked, children }: { label: string; icon: ReactNode; blocked?: ReactNode; children: ReactNode }) {
  const levels = useContext(Levels);
  if (!Children.toArray(children).length) return null;
  if (blocked)
    return levels && levels.level !== null ? null : (
      <Item className="dropdown-item" disabled>
        {icon}
        {label}
        {blocked}
      </Item>
    );
  if (levels)
    return (
      <Level label={label} icon={icon}>
        {children}
      </Level>
    );
  return (
    <MenuSub>
      <MenuSubTrigger className="dropdown-item page-menu-sub-trigger">
        {icon}
        {label}
        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
      </MenuSubTrigger>
      <Dropdown.Portal>
        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
          {children}
        </MenuSubContent>
      </Dropdown.Portal>
    </MenuSub>
  );
}

// The rarer entries: "Mehr", a level of its own in the sheet.
export function More({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <Sub label={t("Mehr", "More")} icon={<DotsThreeOutline />}>
      {children}
    </Sub>
  );
}
