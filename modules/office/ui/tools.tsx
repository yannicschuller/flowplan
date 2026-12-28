"use client";
// The toolbar of K-Note's own office editors: one row of quiet buttons. A
// group of tools that has no room moves into the "More" menu, where the same
// tools are entries with their names (Place). Each editor says what stays in
// reach longest (ToolGroup.rank) and what happens to its focus (Way).
import { CaretDown, CaretRight, Check, DotsThree } from "@phosphor-icons/react";
import { createContext, Fragment, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Select } from "@/modules/ui/ui/select";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { groupsThatFit, type Ranked } from "./tools-fit";

export { IN_MORE } from "./tools-fit";

export type Way = {
  // Before a menu opens or a tool acts, e.g. to finish what is being written.
  press?: () => void;
  // After a tool of the bar or a closed menu: back to where one writes.
  back?: () => void;
  // Where the menus go; the body otherwise.
  container?: HTMLElement;
  // A press beside an open menu only closes it.
  modal?: boolean;
};
const WayContext = createContext<Way & { leave?: () => void }>({});
const Place = createContext<"bar" | "more">("bar");
// The caret (and on phones the keyboard) stays where it is.
const stay = (event: { preventDefault: () => void }) => event.preventDefault();

// ---- Entries of a menu ----
export function Item({
  icon,
  children,
  hint,
  checked,
  danger,
  disabled,
  onSelect,
  keep,
}: {
  icon?: ReactNode;
  children: ReactNode;
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  keep?: boolean;
}) {
  return (
    <Dropdown.Item
      className={danger ? "dropdown-item danger" : "dropdown-item"}
      disabled={disabled}
      onSelect={(event) => {
        if (keep) event.preventDefault();
        onSelect();
      }}
    >
      {icon}
      <span className="dropdown-item-label">{children}</span>
      {hint && <span className="dropdown-shortcut tabular-nums">{hint}</span>}
      {checked && <Check size={14} className="dropdown-check" aria-hidden />}
    </Dropdown.Item>
  );
}
export const Line = () => <Dropdown.Separator className="dropdown-separator" />;
export const Label = ({ children }: { children: ReactNode }) => <Dropdown.Label className="menu-label">{children}</Dropdown.Label>;

// ---- Tools ----
type Named = { label: string; keys?: string; icon: ReactNode; disabled?: boolean };
const named = ({ label, keys }: Named) => (keys ? `${label} (${keys})` : label);

/** `leaves`: it takes the focus somewhere else itself, e.g. to a search field. */
export function Tool({ onPress, pressed, badge, leaves, ...tool }: Named & { onPress: () => void; pressed?: boolean; badge?: ReactNode; leaves?: boolean }) {
  const way = useContext(WayContext);
  const press = () => {
    if (leaves) way.leave?.();
    onPress();
  };
  if (useContext(Place) === "bar")
    return (
      <IconButton
        label={named(tool)}
        icon={
          badge ? (
            <span className="relative inline-flex [&>svg]:size-4.5">
              {tool.icon}
              <span className="pointer-events-none absolute -top-2 start-2.5">{badge}</span>
            </span>
          ) : (
            tool.icon
          )
        }
        pressed={pressed}
        disabled={tool.disabled}
        className="pointer-coarse:size-11"
        onPointerDown={stay}
        onMouseDown={stay}
        onClick={() => {
          way.press?.();
          press();
          way.back?.();
        }}
      />
    );
  const content = (
    <>
      {tool.icon}
      <span className="dropdown-item-label">{tool.label}</span>
      {badge}
      {tool.keys && <span className="dropdown-shortcut">{tool.keys}</span>}
      {pressed && <Check size={14} className="dropdown-check" aria-hidden />}
    </>
  );
  return pressed === undefined ? (
    <Dropdown.Item className="dropdown-item" disabled={tool.disabled} onSelect={press}>
      {content}
    </Dropdown.Item>
  ) : (
    <Dropdown.CheckboxItem className="dropdown-item" disabled={tool.disabled} checked={pressed} onSelect={press}>
      {content}
    </Dropdown.CheckboxItem>
  );
}

/** How wide a menu is: for entries, for few short ones, for Swatches, or as its content. */
export type Width = "entries" | "short" | "colours" | "content";

const TRIGGER =
  "inline-flex h-(--control-md) flex-none items-center justify-center gap-1 rounded-control px-1.5 text-md font-normal text-secondary-text hover:not-disabled:bg-hover hover:not-disabled:text-foreground data-active:bg-blue-light data-active:text-primary data-[state=open]:bg-hover data-[state=open]:text-foreground pointer-coarse:h-11 pointer-coarse:min-w-11 [&>svg]:size-4.5";

/** A button with a menu; `text` stands in place of its icon, or beside it (`both`). */
export function ToolMenu({
  text,
  both,
  title,
  active,
  caret = true,
  width = "entries",
  open,
  onOpenChange,
  children,
  ...tool
}: Named & {
  text?: string;
  both?: boolean;
  title?: string;
  active?: boolean;
  caret?: boolean;
  width?: Width;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const way = useContext(WayContext);
  const place = useContext(Place);
  if (place === "more")
    return (
      <Dropdown.Sub onOpenChange={onOpenChange}>
        <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger" disabled={tool.disabled}>
          {tool.icon}
          <span className="dropdown-item-label">{tool.label}</span>
          <CaretRight className="page-menu-sub-caret" aria-hidden />
        </Dropdown.SubTrigger>
        <Dropdown.Portal container={way.container}>
          <MenuSubContent className={width === "colours" ? "dropdown w-72 max-phone:w-auto" : width === "short" ? "dropdown min-w-30" : width === "content" ? "dropdown" : "dropdown min-w-50"} aria-label={tool.label} sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
            {children}
          </MenuSubContent>
        </Dropdown.Portal>
      </Dropdown.Sub>
    );
  return (
    <Dropdown.Root modal={way.modal ?? false} open={open} onOpenChange={onOpenChange}>
      <Dropdown.Trigger asChild disabled={tool.disabled} onPointerDown={way.press}>
        <button type="button" className={TRIGGER} aria-label={title ?? named(tool)} title={title ?? named(tool)} data-active={active || undefined}>
          {(text === undefined || both) && tool.icon}
          {text !== undefined && <span className="max-w-34 truncate tabular-nums">{text}</span>}
          {caret && <CaretDown className="size-2.5! text-muted-foreground" aria-hidden />}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal container={way.container}>
        <MenuContent
          className={width === "colours" ? "dropdown w-72 max-phone:w-auto" : width === "short" ? "dropdown min-w-30" : width === "content" ? "dropdown" : "dropdown min-w-50"}
          aria-label={tool.label}
          align="start"
          sideOffset={6}
          collisionPadding={safeCollisionPadding()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            way.back?.();
          }}
        >
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export type Choice = { value: string; name: string; font?: string };
/** One of several values, as a quiet select; `unset` is its text without one. */
export function ToolSelect({
  label,
  icon,
  value,
  unset,
  choices,
  disabled,
  width,
  onChange,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  unset?: string;
  choices: Choice[];
  disabled?: boolean;
  width: string;
  onChange: (value: string) => void;
}) {
  const way = useContext(WayContext);
  if (useContext(Place) === "more")
    return (
      <ToolMenu label={label} icon={icon} disabled={disabled}>
        {choices.map((choice) => (
          <Item key={choice.value} checked={choice.value === value} onSelect={() => onChange(choice.value)}>
            <span style={{ fontFamily: choice.font }}>{choice.name}</span>
          </Item>
        ))}
      </ToolMenu>
    );
  return (
    <Select
      className={`h-(--control-md) flex-none gap-1 border-transparent bg-transparent px-2 text-md hover:bg-hover pointer-coarse:h-11 ${width}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
        way.back?.();
      }}
    >
      {!value && <option value="">{unset}</option>}
      {choices.map((choice) => (
        <option key={choice.value} value={choice.value} data-font={choice.font}>
          {choice.name}
        </option>
      ))}
    </Select>
  );
}

// ---- The bar ----
export type ToolGroup = Ranked & { side?: "end"; tools: ReactNode };
// The button of the "More" menu and the gap before it, for a mouse and a finger.
const MORE = { fine: 36, coarse: 48 };

export function ToolBar({ label, groups, way }: { label: string; groups: ToolGroup[]; way: Way }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState("");
  const live = useLiveRef(groups);
  const widths = useRef(new Map<string, number>());
  const leaving = useRef(false);
  useLayoutSync(() => {
    const bar = box.current;
    if (!bar) return;
    const own = () => [...bar.children].filter((child): child is HTMLElement => child instanceof HTMLElement && !!child.dataset.group);
    const fit = () => {
      // An open menu goes with its group: what is being chosen in it stays.
      if (bar.querySelector("[aria-expanded=true]")) return;
      const all = live.current ?? [];
      for (const el of own()) widths.current.set(el.dataset.group ?? "", Math.ceil(el.getBoundingClientRect().width));
      const pads = getComputedStyle(bar);
      const room = bar.clientWidth - parseFloat(pads.paddingLeft) - parseFloat(pads.paddingRight);
      const shown = groupsThatFit(all, (id) => widths.current.get(id) ?? 0, room, window.matchMedia("(pointer: coarse)").matches ? MORE.coarse : MORE.fine);
      setHidden(
        all
          .filter((group) => !shown.has(group.id))
          .map((group) => group.id)
          .join(" "),
      );
    };
    const sizes = new ResizeObserver(fit);
    const watch = () => {
      sizes.disconnect();
      for (const el of [bar, ...own()]) sizes.observe(el);
      fit();
    };
    const content = new MutationObserver(watch);
    content.observe(bar, { childList: true });
    const closed = new MutationObserver(fit);
    closed.observe(bar, { attributeFilter: ["aria-expanded"], subtree: true });
    watch();
    return () => {
      sizes.disconnect();
      content.disconnect();
      closed.disconnect();
    };
  }, [live]);
  const away = useMemo(() => new Set(hidden.split(" ")), [hidden]);
  const rest = groups.filter((group) => group.rank === Infinity || away.has(group.id));
  const shown = groups.filter((group) => !rest.includes(group));
  const drawn = (side: ToolGroup["side"]) =>
    shown
      .filter((group) => group.side === side)
      .map((group, i) => (
        <div key={group.id} data-group={group.id} className={`flex flex-none items-center gap-0.5${side ? "" : i ? " before:mx-1.5 before:h-5 before:w-px before:bg-border before:content-['']" : ""}`}>
          {group.tools}
        </div>
      ));
  return (
    <WayContext.Provider
      value={{
        ...way,
        leave: () => {
          leaving.current = true;
        },
        back: () => {
          if (!leaving.current) way.back?.();
          leaving.current = false;
        },
      }}
    >
      <div ref={box} role="toolbar" aria-label={label} className="office-tools flex min-h-11 flex-none items-center overflow-x-clip border-b border-border bg-background px-3 pointer-coarse:min-h-12 max-phone:px-1">
        {drawn(undefined)}
        {rest.length > 0 && (
          <span className="ms-1 flex-none">
            <ToolMenu label={t("Weitere Werkzeuge", "More tools")} icon={<DotsThree weight="bold" />} caret={false}>
              <Place.Provider value="more">
                {rest.map((group, i) => (
                  <Fragment key={group.id}>
                    {i > 0 && <Line />}
                    {group.tools}
                  </Fragment>
                ))}
              </Place.Provider>
            </ToolMenu>
          </span>
        )}
        <span className="flex-1" />
        {drawn("end")}
      </div>
    </WayContext.Provider>
  );
}
