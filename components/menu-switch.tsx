// The state of a menu entry that switches something on or off (#1833): a
// small switch at the right end, so "off" is visible too, not only a tick
// that is missing. Only a picture: the entry itself is the control, a
// menuitemcheckbox that carries aria-checked.
export function MenuSwitch({ on }: { on: boolean }) {
  return (
    <span className="menu-switch" data-on={on ? "" : undefined} aria-hidden="true">
      <span />
    </span>
  );
}
