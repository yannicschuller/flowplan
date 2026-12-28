// The state of a menu entry that switches something on or off (#1833): a
// small switch at the right end, so "off" is visible too, not only a tick
// that is missing. Only a picture: the entry itself is the control, a
// menuitemcheckbox that carries aria-checked.
export function MenuSwitch({ on }: { on: boolean }) {
  return (
    <span className="menu-switch group/switch relative ml-auto h-fixed-16 w-fixed-28 flex-none rounded-full bg-hover shadow-inset-muted data-on:bg-primary data-on:shadow-off [.dropdown-hint+&]:ml-0" data-on={on ? "" : undefined} aria-hidden="true">
      <span className="absolute top-fixed-3 left-fixed-3 size-fixed-10 rounded-full bg-muted-foreground transition-transform duration-(--motion-base) ease-(--ease-out) group-data-on/switch:translate-x-fixed-12 group-data-on/switch:bg-background" />
    </span>
  );
}
