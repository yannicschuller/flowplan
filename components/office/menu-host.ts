// Where the menus over a table go. Whenever the grid draws itself again, it
// takes the focus back unless that is in an element of this class – and a
// menu without the focus closes, e.g. when somebody else types. The menus
// themselves can't have it: it comes with looks of its own.
export function menuHost() {
  const there = document.querySelector<HTMLElement>("body > .sheet-menus");
  if (there) return there;
  const host = document.createElement("div");
  host.className = "ic-border-picker sheet-menus";
  return document.body.appendChild(host);
}
