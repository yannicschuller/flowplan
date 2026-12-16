// The desktop app's instance rail (flowplan-desktop #12, its README
// "Instance rail", contract version 1; desktop 1.5.0 with server 0.14.3):
// each profile is a tile, and the workspace in front tells the app how to
// draw it – the workspace's symbol on its accent colour – and whether the
// signed-in person is in a call or has do-not-disturb on (small dots by the
// tile). Only about the person themselves: nothing about anyone else, no
// ids, no content.
//
//   identity.report({ version: 1,
//     workspace: { name, icon, iconImage?, iconSvg?, accent },
//     call, dnd })
//
// - name: the workspace's name (at most 80 characters).
// - icon: an emoji, a library symbol ("icon:Name:#rrggbb") or null (an
//   uploaded image, a letter or no symbol).
// - iconImage: an uploaded image's same-origin path,
//   /api/workspace-icon/<workspace id>?v=<version>; the app fetches it with
//   the profile's own session and keeps a copy.
// - iconSvg: a library symbol drawn in white as a small SVG (a data URL, at most
//   ICON_SVG_MAX characters): the app has no icon library of its own.
// - accent: the accent of the look the person sees (#rrggbb, their own,
//   the workspace's – "Darstellung in Arbeitsbereichen") or null for
//   Flowplan's own look.
// - call: a call runs in this page; dnd: do not disturb or quiet hours now.
//
// Browsers and older apps have no `identity`: nothing happens.
import { desktopApp } from "@/modules/ui/native-app";
import { parseLibraryIcon } from "@/modules/ui/icon-library";
import { validWorkspaceIcon, workspaceIconVersion, workspaceImage, workspaceLetterIcon } from "./workspace-icon";
import type { DesktopIdentity, DesktopIdentityBridge, DesktopIdentityWorkspace } from "@/modules/shared/native-app-types";

export const ICON_SVG_MAX = 8_000;
export const IDENTITY_NAME_MAX = 80;
// Sent on the window after one's own status was saved: asked again at once.
export const OWN_STATUS_EVENT = "flowplan:own-status";

// The bridge's types live in modules/shared/native-app-types.ts; re-exported for the importers of this file.
export type { DesktopIdentity, DesktopIdentityBridge, DesktopIdentityWorkspace };

const HEX = /^#[0-9a-f]{6}$/i;

// The workspace's part from what the shell has (boot.workspace, the shown
// look's accent). `svg`: the library symbol already drawn (or undefined).
export function identityWorkspace(workspace: { id: string; name: string; icon?: string | null }, accent: string | null | undefined, svg?: string | null): DesktopIdentityWorkspace {
  const icon = workspace.icon || "";
  const out: DesktopIdentityWorkspace = {
    name: [...String(workspace.name || "")].slice(0, IDENTITY_NAME_MAX).join(""),
    icon: null,
    accent: accent && HEX.test(accent) ? accent.toLowerCase() : null,
  };
  if (workspaceImage(icon)) out.iconImage = `/api/workspace-icon/${encodeURIComponent(workspace.id)}?v=${workspaceIconVersion(icon)}`;
  else if (parseLibraryIcon(icon)) {
    out.icon = icon;
    if (svg && svg.length <= ICON_SVG_MAX && svg.startsWith("data:image/svg+xml;base64,")) out.iconSvg = svg;
  } else if (!workspaceLetterIcon(icon) && !icon.startsWith("icon:") && validWorkspaceIcon(icon) === icon) out.icon = icon;
  return out;
}

// The page's state for the bridge: the shell sets the workspace, the call
// view the call, the own status the do-not-disturb. Reported once all three
// are known and whenever one changes (a moment later, so a burst of
// changes is one report); the same state twice is reported once.
type Bridge = { identity?: { version?: unknown; report?: unknown } } | undefined;
type IdentityState = { workspace: DesktopIdentityWorkspace | null; call: boolean; dnd: boolean };
const state: IdentityState = { workspace: null, call: false, dnd: false };
let sent = "";
let timer: ReturnType<typeof setTimeout> | undefined;

function isIdentityBridge(identity: NonNullable<Bridge>["identity"]): identity is DesktopIdentityBridge {
  return !!identity && identity.version === 1 && identity.report instanceof Function;
}
export function identityBridge(app: Bridge = desktopApp()) {
  const identity = app?.identity;
  return isIdentityBridge(identity) ? identity : null;
}
export const desktopIdentityAvailable = () => !!identityBridge();

export function flushDesktopIdentity(app: Bridge = desktopApp()) {
  clearTimeout(timer);
  timer = undefined;
  const bridge = identityBridge(app);
  if (!bridge || !state.workspace) return false;
  const report: DesktopIdentity = { version: 1, workspace: state.workspace, call: state.call, dnd: state.dnd };
  const key = JSON.stringify(report);
  if (key === sent) return false;
  try {
    bridge.report(report);
    sent = key;
    return true;
  } catch {
    return false;
  }
}
function schedule() {
  if (!identityBridge()) return;
  clearTimeout(timer);
  timer = setTimeout(() => flushDesktopIdentity(), 150);
}
export function setIdentityWorkspace(workspace: DesktopIdentityWorkspace | null) {
  state.workspace = workspace;
  schedule();
}
export function setIdentityCall(on: boolean) {
  state.call = !!on;
  schedule();
}
export function setIdentityDnd(on: boolean) {
  state.dnd = !!on;
  schedule();
}
// For the tests.
export function resetDesktopIdentity() {
  clearTimeout(timer);
  timer = undefined;
  state.workspace = null;
  state.call = state.dnd = false;
  sent = "";
}
