"use client";
// The dropdown menu of the whole app on Base UI (@base-ui/react/menu) with
// the API and the DOM of Radix's DropdownMenu (@radix-ui/react-dropdown-menu
// 2.2), which the fork used before. Call sites keep their JSX and write
//   import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
// – upstream still imports Radix, and the sync rewrites that line to this
// file (.claude/skills/sync-upstream/redirects.json, "packages").
//
// What it keeps from Radix, because CSS, scripts and specs read it:
// - data-state: open/closed on Trigger, Content, SubTrigger and SubContent,
//   checked/unchecked on CheckboxItem, RadioItem and ItemIndicator
//   (app/globals.css, modules/settings-kit/app-back.ts, sheet-gesture.ts);
// - --radix-dropdown-menu-content-* on the content (app/globals.css) and the
//   wrapper [data-radix-popper-content-wrapper] with the content's z-index
//   (meeting-popover.tsx, side-panel.tsx, focus-bar.tsx);
// - Radix's defaults where Base UI's differ: no looping (`loop`),
//   collisionPadding 0, side "bottom" / align "center", position: fixed,
//   checkbox and radio items close the menu, an item's onSelect with
//   preventDefault() keeps it open, onCloseAutoFocus with preventDefault()
//   keeps the focus where it is, focus back on the trigger otherwise (not
//   after a click outside a menu with modal={false}), Tab does nothing,
//   Escape in a submenu closes the whole menu, a pointer opening focuses the
//   menu itself (not its first field), a modal menu hides the rest of the
//   page from assistive tech and keeps the focus (modules/ui/ui/modal-menu.ts);
// - Escape the Radix way: on the document before anything else, for the
//   layer opened last only (modules/ui/ui/escape-layers.ts).
// data-highlighted, data-disabled, data-side, data-align, roles and aria-*
// come from Base UI as they are.
import { z } from "zod";
import { elementOf } from "@/modules/ui/dom-target";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Menu } from "@base-ui/react/menu";
import {
  Children,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type MutableRefObject,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefCallback,
} from "react";
import { flushSync } from "react-dom";
import { radixUsingKeyboard, useEscapeLayer, useOutsidePressArmed, useUnmountOnClose } from "@/modules/ui/ui/escape-layers";
import { useModalMenu } from "@/modules/ui/ui/modal-menu";

type DivProps = Omit<ComponentPropsWithoutRef<"div">, "onSelect" | "dir">;
type Side = "top" | "right" | "bottom" | "left";
type Align = "start" | "center" | "end";
type Padding = number | Partial<Record<Side, number>>;
type CheckedState = boolean | "indeterminate";
type BaseClick = React.MouseEvent<HTMLDivElement> & { preventBaseUIHandler: () => void };

// Radix's outside events: a CustomEvent with the DOM event in `detail`.
export type PointerDownOutsideEvent = CustomEvent<{ originalEvent: MouseEvent | PointerEvent | TouchEvent }>;
export type FocusOutsideEvent = CustomEvent<{ originalEvent: FocusEvent | KeyboardEvent }>;

const ITEM_SELECT = "menu.itemSelect";
const NO_COLLISION_AVOIDANCE = { side: "none", align: "none" } as const;

// ---------------------------------------------------------------------------
// Shared helpers.

function useMergedRef<T>(forwardedRef: Ref<T> | undefined, localRef: Ref<T>, triggerRef?: Ref<T>): RefCallback<T> {
  return useCallback((node: T | null) => {
    for (const ref of [forwardedRef, localRef, triggerRef]) {
      if (ref instanceof Function) ref(node);
      else if (ref) ref.current = node;
    }
  }, [forwardedRef, localRef, triggerRef]);
}

// The element `asChild` stands for, or undefined.
function slotChild(asChild: boolean | undefined, children: ReactNode): ReactElement | undefined {
  if (!asChild) return undefined;
  const child = Children.only(children);
  return isValidElement(child) ? child : undefined;
}

// Radix's onSelect: a cancelable "menu.itemSelect" event dispatched on the
// item; true when the menu is to close (nobody called preventDefault()).
function dispatchSelect(item: HTMLElement, onSelect: ((event: Event) => void) | undefined): boolean {
  const event = new CustomEvent(ITEM_SELECT, { bubbles: true, cancelable: true });
  if (onSelect) item.addEventListener(ITEM_SELECT, onSelect, { once: true });
  flushSync(() => item.dispatchEvent(event));
  return !event.defaultPrevented;
}

function outsideEvent<E extends Event>(originalEvent: E) {
  return new CustomEvent("dismissableLayer.outside", { bubbles: false, cancelable: true, detail: { originalEvent } });
}

// The z-index Radix copied from the content to its wrapper: the positioner
// and, for a modal menu, the backdrop Base UI puts in front of the page
// (else a menu inside a dialog lets clicks through to the dialog).
function usePositionerZIndex(popup: MutableRefObject<HTMLDivElement | null>) {
  const [zIndex, setZIndex] = useState<string>();
  useLayoutSync(() => {
    const el = popup.current;
    if (!el) return;
    const z = getComputedStyle(el).zIndex;
    setZIndex(z === "auto" ? undefined : z);
    const backdrop = el.parentElement?.parentElement?.querySelector<HTMLElement>(":scope > [data-base-ui-inert]");
    if (backdrop && z !== "auto") backdrop.style.zIndex = z;
  }, [popup]);
  return zIndex;
}

// Radix's custom properties on the content, pointing at Base UI's on the positioner.
const CONTENT_VARS = {
  "--radix-dropdown-menu-content-transform-origin": "var(--transform-origin)",
  "--radix-dropdown-menu-content-available-width": "var(--available-width)",
  "--radix-dropdown-menu-content-available-height": "var(--available-height)",
  "--radix-dropdown-menu-trigger-width": "var(--anchor-width)",
  "--radix-dropdown-menu-trigger-height": "var(--anchor-height)",
};

// Radix: Tab inside a menu does nothing (focus does not leave it).
function keepTab(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab") return;
  const own = elementOf(event.target)?.closest("[data-fp-menu-content]");
  if (own === event.currentTarget) event.preventDefault();
}

// ---------------------------------------------------------------------------
// Root.

interface ContentHandlers {
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onPointerDownOutside?: (event: PointerDownOutsideEvent) => void;
  onFocusOutside?: (event: FocusOutsideEvent) => void;
  onInteractOutside?: (event: PointerDownOutsideEvent | FocusOutsideEvent) => void;
}

interface RootContextValue {
  open: boolean;
  modal: boolean;
  close: () => void;
  setContentHandlers: (handlers: ContentHandlers) => void;
  // A press outside a menu with modal={false} closed it: no focus back on the trigger.
  consumeOutsidePress: () => boolean;
  trigger: MutableRefObject<HTMLElement | null>;
  setLoop: (loop: boolean) => void;
}

const RootContext = createContext<RootContextValue | null>(null);

function useRoot(part: string): RootContextValue {
  const ctx = useContext(RootContext);
  if (!ctx) throw new Error(`Dropdown.${part} must be inside Dropdown.Root`);
  return ctx;
}

export interface DropdownMenuProps {
  children?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  dir?: "ltr" | "rtl";
}

type MenuChangeDetails = Menu.Root.ChangeEventDetails;

export function Root({ children, open: openProp, defaultOpen = false, onOpenChange, modal = true }: DropdownMenuProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  const [loop, setLoop] = useState(false);
  const content = useRef<ContentHandlers>({});
  const outside = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const outsidePressCounts = useOutsidePressArmed(open);

  const change = (next: boolean, details: MenuChangeDetails) => {
    if (!next) {
      // Escape is the layer's (useEscapeLayer in Content).
      if (details.reason === "escape-key") {
        details.cancel();
        details.allowPropagation();
        return;
      }
      // The end of a press that began before the menu opened (the finger
      // lifted after a long press opened it): no press outside for Radix;
      // Base UI closes on its touchend (useOutsidePressArmed).
      if (details.reason === "outside-press" && !outsidePressCounts(details.event)) return details.cancel();
      if (details.reason === "outside-press" || details.reason === "focus-out") {
        const handlers = content.current;
        if (details.reason === "outside-press") {
          const event = outsideEvent(details.event);
          handlers.onPointerDownOutside?.(event);
          handlers.onInteractOutside?.(event);
          if (event.defaultPrevented) return details.cancel();
        } else {
          const event = outsideEvent(details.event);
          handlers.onFocusOutside?.(event);
          handlers.onInteractOutside?.(event);
          if (event.defaultPrevented) return details.cancel();
        }
        if (!modal) outside.current = true;
      }
    } else outside.current = false;
    if (openProp === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  // Radix closes by asking for it (onOpenChange(false)); Base UI's own
  // imperative close did not close every controlled menu (the space menu,
  // offline-keep.spec.ts), and a controlled menu is the caller's to close.
  const unmount = useUnmountOnClose(open);
  const close = () => {
    if (openProp === undefined) setOwn(false);
    onOpenChange?.(false);
  };
  const setContentHandlers = (handlers: ContentHandlers) => {
    content.current = handlers;
  };
  const consumeOutsidePress = () => {
    const pressed = outside.current;
    outside.current = false;
    return pressed;
  };
  const ctx: RootContextValue = { open, modal, close, setContentHandlers, consumeOutsidePress, trigger, setLoop };
  return (
    <RootContext.Provider value={ctx}>
      <Menu.Root open={open} onOpenChange={change} modal={modal} loopFocus={loop} actionsRef={unmount}>
        {children}
      </Menu.Root>
    </RootContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Trigger.

export interface DropdownMenuTriggerProps extends Omit<ComponentPropsWithoutRef<"button">, "onSelect"> {
  asChild?: boolean;
}

export const Trigger = forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(function Trigger({ asChild, children, onKeyDown, onMouseDown, ...props }, ref) {
  const root = useRoot("Trigger");
  const child = slotChild(asChild, children);
  // Base UI wants to know whether the element is a <button>; a component
  // child shows it only once it is in the document.
  const [native, setNative] = useState(!child || child.type === "button");
  const element = useRef<HTMLElement | null>(null);
  useLayoutSync(() => {
    const isButton = element.current?.tagName === "BUTTON";
    if (element.current && isButton !== native) setNative(isButton);
  }, [native]);
  const merged = useMergedRef<HTMLElement>(ref, element, root.trigger);
  // A span or div keeps its own role and tab stop (Radix adds none).
  const childProps = child && !native ? z.object({ role: z.string().optional(), tabIndex: z.number().optional() }).safeParse(child.props).data : undefined;
  const plain = child && !native ? { role: childProps?.role, tabIndex: childProps?.tabIndex } : undefined;
  return (
    <Menu.Trigger
      ref={merged}
      render={child}
      nativeButton={native}
      data-state={root.open ? "open" : "closed"}
      aria-expanded={root.open}
      {...plain}
      {...props}
      onMouseDown={(event: React.MouseEvent<HTMLButtonElement> & { preventBaseUIHandler?: () => void }) => {
        onMouseDown?.(event);
        // Radix: Ctrl + main button is the macOS context-menu gesture and
        // does not toggle the menu; Base UI's mousedown would.
        if (event.button === 0 && event.ctrlKey) event.preventBaseUIHandler?.();
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(event);
        // Radix: Enter and Space toggle on keydown (a <button> would wait
        // for keyup or the browser's click); Base UI opens from this click.
        if (event.defaultPrevented || !native || props.disabled) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.currentTarget.click();
      }}
    >
      {child ? undefined : children}
    </Menu.Trigger>
  );
});

// ---------------------------------------------------------------------------
// Portal.

export interface DropdownMenuPortalProps {
  children?: ReactNode;
  container?: HTMLElement | null;
  forceMount?: true;
}

export function Portal({ children, container, forceMount }: DropdownMenuPortalProps) {
  return (
    <Menu.Portal container={container ?? undefined} keepMounted={forceMount}>
      {children}
    </Menu.Portal>
  );
}

// ---------------------------------------------------------------------------
// Content.

interface PositionProps {
  side?: Side;
  sideOffset?: number;
  align?: Align;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: Padding;
  sticky?: "partial" | "always";
  hideWhenDetached?: boolean;
}

export interface DropdownMenuContentProps extends DivProps, PositionProps, ContentHandlers {
  loop?: boolean;
  forceMount?: true;
  onCloseAutoFocus?: (event: Event) => void;
}

// What Radix does when the menu unmounts: onCloseAutoFocus with a
// cancelable event; not cancelled → the trigger takes the focus, except
// after a press outside a menu with modal={false}.
function useFinalFocus(root: RootContextValue, onCloseAutoFocus: ((event: Event) => void) | undefined) {
  const { open, consumeOutsidePress, trigger } = root;
  // Set while the content goes away with the menu still open (a Root
  // rendered only while shown); Radix called onCloseAutoFocus then too.
  const unmounting = useRef(false);
  useLayoutSync(() => {
    // Strict Mode runs this effect twice; the first cleanup is no unmount.
    unmounting.current = false;
    return () => {
      unmounting.current = true;
    };
  }, []);
  return useCallback((): false => {
    // Base UI may ask while the menu stays open (a re-run of its focus effect).
    if (open && !unmounting.current) return false;
    const event = new CustomEvent("focusScope.autoFocusOnUnmount", { bubbles: false, cancelable: true });
    onCloseAutoFocus?.(event);
    const outside = consumeOutsidePress();
    if (event.defaultPrevented || outside) return false;
    // Radix focuses the trigger as the menu goes. Here it waits for the
    // focus effects of this commit: a dialog that an item opened has taken
    // the focus by then (Radix's dialog pulled it back from the trigger with
    // its focus trap; Base UI's does not), and keeps it.
    const target = trigger.current;
    queueMicrotask(() => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) target?.focus();
    });
    return false;
  }, [open, onCloseAutoFocus, consumeOutsidePress, trigger]);
}

export const Content = forwardRef<HTMLDivElement, DropdownMenuContentProps>(function Content(
  {
    side = "bottom",
    sideOffset = 0,
    align = "center",
    alignOffset = 0,
    avoidCollisions = true,
    collisionPadding = 0,
    sticky = "partial",
    hideWhenDetached: _hideWhenDetached,
    loop = false,
    forceMount: _forceMount,
    onCloseAutoFocus,
    onEscapeKeyDown,
    onPointerDownOutside,
    onFocusOutside,
    onInteractOutside,
    style,
    onKeyDown,
    children,
    ...props
  },
  ref,
) {
  const root = useRoot("Content");
  const { setLoop, close, setContentHandlers } = root;
  const appliedLoop = useRef<boolean | undefined>(undefined);
  useLayoutSync(() => {
    setContentHandlers({ onEscapeKeyDown, onPointerDownOutside, onFocusOutside, onInteractOutside });
    if (appliedLoop.current !== loop) {
      appliedLoop.current = loop;
      setLoop(loop);
    }
  }, [setContentHandlers, loop, setLoop, onEscapeKeyDown, onPointerDownOutside, onFocusOutside, onInteractOutside]);
  useEscapeLayer(root.open, (event) => {
    onEscapeKeyDown?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    close();
  });
  const popup = useRef<HTMLDivElement | null>(null);
  const merged = useMergedRef<HTMLDivElement>(ref, popup);
  const zIndex = usePositionerZIndex(popup);
  useModalMenu(root.open && root.modal, popup);
  const finalFocus = useFinalFocus(root, onCloseAutoFocus);
  // Radix focuses the menu itself on a pointer or programmatic opening, the
  // first item when the keys opened it. Base UI highlights that item on a
  // key opening (Enter, Space, the arrows) but knows the way it opened only
  // for clicks, so the highlight decides.
  const initialFocus = useCallback(() => {
    const el = popup.current;
    const highlighted = el?.querySelector<HTMLElement>(":scope [data-highlighted]");
    // A field of the menu marked data-menu-autofocus (the add-view name)
    // takes the focus of a key opening instead of the first item.
    const field = el?.querySelector<HTMLElement>(":scope [data-menu-autofocus]");
    if (field && (highlighted || radixUsingKeyboard())) return field;
    if (highlighted || !el) return highlighted ?? null;
    // Radix: with the keyboard in use the first item takes the focus however
    // the menu opened (a shortcut, the context menu key, a state change).
    if (radixUsingKeyboard()) return el.querySelector<HTMLElement>(':scope [role^="menuitem"]:not([data-disabled])') ?? el;
    return el;
  }, []);
  const popupProps = { initialFocus };
  return (
    <Menu.Positioner
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      collisionPadding={collisionPadding}
      collisionAvoidance={avoidCollisions ? undefined : NO_COLLISION_AVOIDANCE}
      sticky={sticky === "always"}
      positionMethod="fixed"
      data-radix-popper-content-wrapper=""
      style={{ zIndex, minWidth: "max-content" }}
    >
      <Menu.Popup
        ref={merged}
        data-state={root.open ? "open" : "closed"}
        data-fp-menu-content=""
        finalFocus={finalFocus}
        {...popupProps}
        style={{ ...CONTENT_VARS, outline: "none", ...style }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          keepTab(event);
        }}
        {...props}
      >
        {children}
      </Menu.Popup>
    </Menu.Positioner>
  );
});

// ---------------------------------------------------------------------------
// Items.

export interface DropdownMenuItemProps extends DivProps {
  asChild?: boolean;
  disabled?: boolean;
  textValue?: string;
  onSelect?: (event: Event) => void;
}

export const Item = forwardRef<HTMLDivElement, DropdownMenuItemProps>(function Item({ asChild, children, disabled, textValue, onSelect, onClick, ...props }, ref) {
  const root = useRoot("Item");
  const child = slotChild(asChild, children);
  return (
    <Menu.Item
      ref={ref}
      render={child}
      disabled={disabled}
      label={textValue}
      {...props}
      onClick={(event: BaseClick) => {
        onClick?.(event);
        // Radix: a click whose default was prevented selects nothing.
        if (event.defaultPrevented) return event.preventBaseUIHandler();
        const before = event.currentTarget.ownerDocument.activeElement;
        if (!dispatchSelect(event.currentTarget, onSelect)) return event.preventBaseUIHandler();
        // Base UI focuses the clicked item after onSelect; Radix does not.
        // Focus that onSelect moved (a rename field, frame-tabs.tsx) stays
        // where it went, and the menu closes from here.
        if (event.currentTarget.ownerDocument.activeElement !== before) {
          event.preventBaseUIHandler();
          root.close();
        }
      }}
    >
      {child ? undefined : children}
    </Menu.Item>
  );
});

export interface DropdownMenuCheckboxItemProps extends DropdownMenuItemProps {
  checked?: CheckedState;
  onCheckedChange?: (checked: boolean) => void;
}

const IndicatorContext = createContext<"checkbox" | "radio" | null>(null);

// Radix's order: onSelect, then the change, then the menu closes unless
// onSelect called preventDefault(). Base UI's own toggle is skipped
// (preventBaseUIHandler): the item is always controlled from here.
export const CheckboxItem = forwardRef<HTMLDivElement, DropdownMenuCheckboxItemProps>(function CheckboxItem(
  { checked = false, onCheckedChange, onSelect, onClick, textValue, children, disabled, asChild: _asChild, ...props },
  ref,
) {
  const root = useRoot("CheckboxItem");
  const mixed = checked === "indeterminate";
  return (
    <IndicatorContext.Provider value="checkbox">
      <Menu.CheckboxItem
        ref={ref}
        checked={checked === true}
        disabled={disabled}
        label={textValue}
        closeOnClick={false}
        data-state={mixed ? "indeterminate" : checked ? "checked" : "unchecked"}
        {...(mixed ? { "aria-checked": "mixed" as const } : {})}
        {...props}
        onClick={(event: BaseClick) => {
          onClick?.(event);
          event.preventBaseUIHandler();
          if (event.defaultPrevented) return;
          const closes = dispatchSelect(event.currentTarget, onSelect);
          onCheckedChange?.(mixed ? true : !checked);
          if (closes) root.close();
        }}
      >
        {children}
      </Menu.CheckboxItem>
    </IndicatorContext.Provider>
  );
});

interface RadioContextValue {
  value: string | undefined;
  onValueChange?: (value: string) => void;
}

const RadioContext = createContext<RadioContextValue>({ value: undefined });

export interface DropdownMenuRadioGroupProps extends Omit<DivProps, "defaultValue"> {
  value?: string;
  onValueChange?: (value: string) => void;
}

export const RadioGroup = forwardRef<HTMLDivElement, DropdownMenuRadioGroupProps>(function RadioGroup({ value, onValueChange, children, ...props }, ref) {
  return (
    <RadioContext.Provider value={{ value, onValueChange }}>
      <Menu.RadioGroup ref={ref} value={value ?? null} {...props}>
        {children}
      </Menu.RadioGroup>
    </RadioContext.Provider>
  );
});

export interface DropdownMenuRadioItemProps extends DropdownMenuItemProps {
  value: string;
}

export const RadioItem = forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(function RadioItem(
  { value, onSelect, onClick, textValue, children, disabled, asChild: _asChild, ...props },
  ref,
) {
  const root = useRoot("RadioItem");
  const group = useContext(RadioContext);
  const checked = group.value === value;
  return (
    <IndicatorContext.Provider value="radio">
      <Menu.RadioItem
        ref={ref}
        value={value}
        disabled={disabled}
        label={textValue}
        closeOnClick={false}
        data-state={checked ? "checked" : "unchecked"}
        {...props}
        onClick={(event: BaseClick) => {
          onClick?.(event);
          event.preventBaseUIHandler();
          if (event.defaultPrevented) return;
          const closes = dispatchSelect(event.currentTarget, onSelect);
          group.onValueChange?.(value);
          if (closes) root.close();
        }}
      >
        {children}
      </Menu.RadioItem>
    </IndicatorContext.Provider>
  );
});

export interface DropdownMenuItemIndicatorProps extends Omit<ComponentPropsWithoutRef<"span">, "dir"> {
  forceMount?: true;
}

export const ItemIndicator = forwardRef<HTMLSpanElement, DropdownMenuItemIndicatorProps>(function ItemIndicator({ forceMount, ...props }, ref) {
  const kind = useContext(IndicatorContext);
  if (kind === "radio") return <RadioIndicator ref={ref} keepMounted={forceMount} {...props} />;
  return <CheckboxIndicator ref={ref} keepMounted={forceMount} {...props} />;
});

type IndicatorProps = Omit<ComponentPropsWithoutRef<"span">, "dir"> & { keepMounted?: boolean };

const CheckboxIndicator = forwardRef<HTMLSpanElement, IndicatorProps>(function CheckboxIndicator(props, ref) {
  return <Menu.CheckboxItemIndicator ref={ref} data-state="checked" {...props} />;
});

const RadioIndicator = forwardRef<HTMLSpanElement, IndicatorProps>(function RadioIndicator(props, ref) {
  return <Menu.RadioItemIndicator ref={ref} data-state="checked" {...props} />;
});

// ---------------------------------------------------------------------------
// Label, separator, group.

export const Label = forwardRef<HTMLDivElement, DivProps & { asChild?: boolean }>(function Label({ asChild: _asChild, ...props }, ref) {
  return <div ref={ref} {...props} />;
});

export const Separator = forwardRef<HTMLDivElement, DivProps & { asChild?: boolean }>(function Separator({ asChild: _asChild, ...props }, ref) {
  return <Menu.Separator ref={ref} {...props} />;
});

export const Group = forwardRef<HTMLDivElement, DivProps & { asChild?: boolean }>(function Group({ asChild: _asChild, ...props }, ref) {
  return <Menu.Group ref={ref} {...props} />;
});

// ---------------------------------------------------------------------------
// Submenus.

interface SubContextValue {
  open: boolean;
}

const SubContext = createContext<SubContextValue | null>(null);

export interface DropdownMenuSubProps {
  children?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Sub({ children, open: openProp, defaultOpen = false, onOpenChange }: DropdownMenuSubProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  const change = (next: boolean, details: Menu.SubmenuRoot.ChangeEventDetails) => {
    if (!next && details.reason === "escape-key") {
      details.cancel();
      details.allowPropagation();
      return;
    }
    if (openProp === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  const unmount = useUnmountOnClose(open);
  return (
    <SubContext.Provider value={{ open }}>
      <Menu.SubmenuRoot open={open} onOpenChange={change} loopFocus={false} actionsRef={unmount}>
        {children}
      </Menu.SubmenuRoot>
    </SubContext.Provider>
  );
}

export interface DropdownMenuSubTriggerProps extends DivProps {
  asChild?: boolean;
  disabled?: boolean;
  textValue?: string;
}

export const SubTrigger = forwardRef<HTMLDivElement, DropdownMenuSubTriggerProps>(function SubTrigger({ asChild, children, disabled, textValue, ...props }, ref) {
  const sub = useContext(SubContext);
  const child = slotChild(asChild, children);
  return (
    <Menu.SubmenuTrigger ref={ref} render={child} disabled={disabled} label={textValue} data-state={sub?.open ? "open" : "closed"} {...props}>
      {child ? undefined : children}
    </Menu.SubmenuTrigger>
  );
});

export interface DropdownMenuSubContentProps extends DivProps, Omit<PositionProps, "side" | "align">, ContentHandlers {
  loop?: boolean;
  forceMount?: true;
}

// Radix: Escape in a submenu closes the whole menu; the submenu opens to the
// right, aligned with the top of its trigger.
export const SubContent = forwardRef<HTMLDivElement, DropdownMenuSubContentProps>(function SubContent(
  {
    sideOffset = 0,
    alignOffset = 0,
    avoidCollisions = true,
    collisionPadding = 0,
    sticky = "partial",
    hideWhenDetached: _hideWhenDetached,
    loop: _loop,
    forceMount: _forceMount,
    onEscapeKeyDown,
    onPointerDownOutside: _pointer,
    onFocusOutside: _focus,
    onInteractOutside: _interact,
    style,
    onKeyDown,
    children,
    ...props
  },
  ref,
) {
  const root = useRoot("SubContent");
  const sub = useContext(SubContext);
  const open = !!sub?.open;
  const { close } = root;
  useEscapeLayer(open, (event) => {
    onEscapeKeyDown?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    close();
  });
  const popup = useRef<HTMLDivElement | null>(null);
  const merged = useMergedRef<HTMLDivElement>(ref, popup);
  const zIndex = usePositionerZIndex(popup);
  return (
    <Menu.Positioner
      side="right"
      align="start"
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      collisionPadding={collisionPadding}
      collisionAvoidance={avoidCollisions ? undefined : NO_COLLISION_AVOIDANCE}
      sticky={sticky === "always"}
      positionMethod="fixed"
      data-radix-popper-content-wrapper=""
      style={{ zIndex, minWidth: "max-content" }}
    >
      <Menu.Popup
        ref={merged}
        data-state={open ? "open" : "closed"}
        data-fp-menu-content=""
        style={{ ...CONTENT_VARS, outline: "none", ...style }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          keepTab(event);
        }}
        {...props}
      >
        {children}
      </Menu.Popup>
    </Menu.Positioner>
  );
});
