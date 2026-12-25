"use client";
// The page's "⋯" menu (modules/app-shell/ui/workspace-app.tsx): a dropdown on wider
// screens, a bottom sheet on phones (Modal `sheet`, modules/ui/ui/ui.tsx), so
// its many entries scroll to the last one instead of running behind the
// editor's toolbar. The entries are written once with Item, CheckboxItem,
// Group, SwitchItem, Sub and Separator from here; they render as Radix menu
// items in the dropdown and as buttons in the sheet – there still a menu of
// menu items (roles, checked state, arrow keys), so it reads and is found
// alike. The dropdown is one flat list with a search field on top (typing
// filters every entry, also those inside a Sub, which then show in the
// list itself) and a footer; a Sub is a submenu in the dropdown.
//
// A sheet has levels: First holds the handful of entries people look for,
// Sub ("Darstellung …") and More ("Mehr …") open a level of their own in
// the same sheet, with a way back at its top; the browser's and the app's
// back take the same step (modules/settings-kit/app-back.ts). In the dropdown More's
// entries follow in the list. The page tree's own menu (Content) is built
// from the same parts, so both read alike.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { Children, createContext, isValidElement, useContext, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent, type ReactNode } from "react";
import { CaretLeft, CaretRight, DotsThreeOutline, MagnifyingGlass } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Modal } from "@/modules/ui/ui/ui";
import { addBackCloser } from "@/modules/settings-kit/app-back";
import { nextMenuIndex } from "@/modules/ui/menu-keys";

// Set inside the sheet: closes it after an entry was chosen.
const SheetMenu = createContext<(() => void) | null>(null);
// What was typed into the search field (dropdown only), and the name of the
// Sub an entry sits in while the list is filtered: typing "appearance"
// shows everything of that submenu.
const Query = createContext("");
const SubName = createContext("");

// The words of an entry, for the search: its text without icons.
function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => (isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : String(child)))
    .join(" ");
}
function useMatch(children: ReactNode) {
  const query = useContext(Query).trim().toLowerCase();
  const sub = useContext(SubName);
  if (!query) return true;
  return `${textOf(children)} ${sub}`.toLowerCase().includes(query);
}

// The level a sheet shows: null the first one, else the label of the Sub or
// More that is open. Not set in the dropdown.
const Levels = createContext<{ level: string | null; open: (level: string | null) => void } | null>(null);

function useLevels(sheet: boolean) {
  const [level, open] = useState<string | null>(null);
  // Back leaves the level first, then closes the sheet.
  useSubscription(() => (level === null ? () => {} : addBackCloser(() => open(null))), [level]);
  const value = sheet ? { level, open } : null;
  return { level: sheet ? level : null, open, value };
}

// The content of a menu opened by a right click or a long press (the page
// tree): Radix's, with the levels while it is a sheet.
export function Content({ sheet, children, ...props }: { sheet: boolean } & Omit<ComponentPropsWithoutRef<typeof MenuContent>, "sheetTitle">) {
  const levels = useLevels(sheet);
  return (
    <MenuContent {...props} sheetTitle={levels.level ?? undefined}>
      <Levels.Provider value={levels.value}>{children}</Levels.Provider>
    </MenuContent>
  );
}

export function Root({
  label,
  sheet,
  icon,
  footer,
  children,
}: {
  // The trigger's name and the sheet's title.
  label: string;
  sheet: boolean;
  icon: ReactNode;
  // Below the entries (not while searching): the page's last change.
  footer?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const levels = useLevels(sheet);
  const close = () => {
    setOpen(false);
    levels.open(null);
  };
  if (!sheet)
    return (
      <Dropdown.Root onOpenChange={(next) => next || setQuery("")}>
        <Dropdown.Trigger className="icon-button" aria-label={label}>
          {icon}
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown page-menu" align="end" sideOffset={4}>
            <SearchField query={query} onQuery={setQuery} />
            <Query.Provider value={query}>
              {children}
              {!query.trim() && footer}
            </Query.Provider>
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
          <Levels.Provider value={levels.value}>
            <div className="page-menu-sheet-list display-grid gap-fixed-2 m-[0_calc(-1*theme(--spacing-fixed-12))]" role="menu" aria-label={label} onKeyDown={moveFocus}>
              {children}
              {levels.level === null && footer}
            </div>
          </Levels.Provider>
        </SheetMenu.Provider>
      </Modal>
    </>
  );
}

// "Search actions …" on top of the dropdown. The menu's own typing
// (typeahead) and arrow handling must not see the keys typed here; ↓ moves
// into the list, Enter chooses the first entry that is left.
function SearchField({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  // The menu focuses itself as it opens; the field takes the focus after.
  useSubscription(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const entries = () => [...(input.current?.closest("[data-fp-menu-content]")?.querySelectorAll<HTMLElement>("[role^='menuitem']:not([data-disabled]):not([aria-disabled='true'])") ?? [])];
  return (
    <div className="page-menu-search">
      <MagnifyingGlass aria-hidden="true" />
      <input
        ref={input}
        type="text"
        role="searchbox"
        autoComplete="off"
        spellCheck={false}
        placeholder={t("Aktionen suchen …", "Search actions …")}
        aria-label={t("Aktionen suchen", "Search actions")}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Tab") return;
          event.stopPropagation();
          if (event.key === "ArrowDown") {
            event.preventDefault();
            entries()[0]?.focus();
          } else if (event.key === "Enter") {
            event.preventDefault();
            entries()[0]?.click();
          }
        }}
      />
    </div>
  );
}

// Up, Down, Home and End move between the entries, as in the dropdown.
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']:not([aria-disabled='true'])")];
  const next = nextMenuIndex(event.key, items.findIndex((item) => item === document.activeElement), items.length);
  if (next === null) return;
  event.preventDefault();
  items[next].focus();
}

type ItemProps = {
  className?: string;
  disabled?: boolean;
  title?: string;
  // The key combination, right-aligned and grey.
  shortcut?: string;
  // As Radix: preventDefault() keeps the menu open.
  onSelect?: (event: Event) => void;
  children: ReactNode;
};

// The entry's text with its key combination.
function withShortcut({ children, shortcut }: Pick<ItemProps, "children" | "shortcut">) {
  return (
    <>
      {children}
      {shortcut && (
        <kbd className="page-menu-shortcut" aria-hidden="true">
          {shortcut}
        </kbd>
      )}
    </>
  );
}

// Runs the entry's action and closes the sheet unless it was kept open.
function choose({ onSelect, disabled }: ItemProps, close: () => void) {
  if (disabled) return;
  const event = new Event("select", { cancelable: true });
  onSelect?.(event);
  if (!event.defaultPrevented) close();
}

export function Item({ className, disabled, title, shortcut, onSelect, children }: ItemProps) {
  const close = useContext(SheetMenu);
  const shown = useMatch(children);
  if (!shown) return null;
  if (!close)
    return (
      <Dropdown.Item className={className} disabled={disabled} title={title} onSelect={onSelect}>
        {withShortcut({ children, shortcut })}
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
  const shown = useMatch(props.children);
  if (!shown) return null;
  if (!close)
    return (
      <Dropdown.CheckboxItem
        className={props.className}
        disabled={props.disabled}
        title={props.title}
        checked={checked}
        onSelect={props.onSelect}
      >
        {withShortcut(props)}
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

// A row with a switch at its end (Appearance & layout, Lock page): it keeps
// the menu open, so the change shows.
export function SwitchItem({ checked, onChange, children, ...props }: Omit<ItemProps, "onSelect" | "shortcut"> & { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <CheckboxItem
      {...props}
      className={`dropdown-item page-menu-switch-row${props.className ? ` ${props.className}` : ""}`}
      checked={checked}
      onSelect={(event) => {
        event.preventDefault();
        onChange(!checked);
      }}
    >
      {children}
      <span className="page-menu-switch" data-on={checked ? "" : undefined} aria-hidden="true" />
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

// A small heading inside the list ("Font style"); not while searching.
export function Heading({ children }: { children: ReactNode }) {
  const close = useContext(SheetMenu);
  const query = useContext(Query);
  if (query.trim()) return null;
  if (!close)
    return (
      <Dropdown.Label className="page-menu-label" aria-hidden="true">
        {children}
      </Dropdown.Label>
    );
  return (
    <div className="page-menu-label" aria-hidden="true">
      {children}
    </div>
  );
}

// The line between parts of the list; not while searching.
export function Separator({ className }: { className?: string }) {
  const close = useContext(SheetMenu);
  const query = useContext(Query);
  if (query.trim()) return null;
  if (!close) return <Dropdown.Separator className={className} />;
  return <div role="separator" className={className} />;
}

// The page's last change below the entries: not an entry, no focus.
export function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="page-menu-footer" role="presentation">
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
function Level({ levels, label, icon, children }: { levels: { level: string | null; open: (level: string | null) => void }; label: string; icon: ReactNode; children: ReactNode }) {
  const t = useT();
  const shown = levels.level === label;
  // The chosen entry is gone: the focus goes to the way back, and after it
  // to the entry again.
  const was = useRef(shown);
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutSync(() => {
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

// A submenu ("Appearance & layout", "More"): opens beside the dropdown
// (hover, click or the right arrow) with `value` before its arrow; in the
// sheet a level of its own. While searching its entries show in the list
// itself, found by their own words and by the submenu's name.
export function Sub({ label, icon, value, children }: { label: string; icon: ReactNode; value?: string; children: ReactNode }) {
  const levels = useContext(Levels);
  const query = useContext(Query);
  if (!Children.toArray(children).length) return null;
  if (levels)
    return (
      <Level levels={levels} label={label} icon={icon}>
        {children}
      </Level>
    );
  if (query.trim()) return <SubName.Provider value={label}>{children}</SubName.Provider>;
  return (
    <Dropdown.Sub>
      <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
        {icon}
        {label}
        {value && <span className="page-menu-sub-value">{value}</span>}
        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
      </Dropdown.SubTrigger>
      <Dropdown.Portal>
        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
          {children}
        </MenuSubContent>
      </Dropdown.Portal>
    </Dropdown.Sub>
  );
}

// The rarer entries: "Mehr …" in the sheet, part of the list elsewhere.
export function More({ children }: { children: ReactNode }) {
  const t = useT();
  const levels = useContext(Levels);
  if (!levels) return <>{children}</>;
  return (
    <Level levels={levels} label={t("Mehr", "More")} icon={<DotsThreeOutline />}>
      {children}
    </Level>
  );
}
