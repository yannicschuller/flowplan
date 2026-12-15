import { z } from "zod";
import { parseLibraryIcon } from "@/modules/ui/icon-library";

// Workspace symbols: an emoji, a library icon ("icon:Name:#color") or a
// small image stored inline (data URL, resized in the browser). An empty
// value or the old single letter shows the first letter of the name.
export const MAX_WORKSPACE_IMAGE = 150_000;
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const workspaceImage = (icon?: string | null) =>
  !!icon && IMAGE.test(icon);
export const workspaceLetterIcon = (icon?: string | null) =>
  !icon || /^[A-Za-z0-9]$/.test(icon);
const iconText = z.string();
export function validWorkspaceIcon(value: Parameters<typeof iconText.safeParse>[0]): string | null {
  const icon = iconText.safeParse(value).data;
  if (icon === undefined) return null;
  if (icon === "") return "";
  if (icon.startsWith("data:"))
    return icon.length <= MAX_WORKSPACE_IMAGE && IMAGE.test(icon) ? icon : null;
  if (icon.startsWith("icon:")) return parseLibraryIcon(icon) ? icon : null;
  // Emoji (including sequences with joiners and skin tones).
  return icon.length <= 16 &&
    /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(icon)
    ? icon
    : null;
}

// A short version of a symbol (FNV-1a, 8 hex digits): the address of an
// uploaded image carries it (/api/workspace-icon/<id>?v=…), so a copy kept
// by the desktop app or the browser is fetched again only when it changed.
export function workspaceIconVersion(icon: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < icon.length; i++) h = Math.imul(h ^ icon.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
// The uploaded image as bytes (GET /api/workspace-icon/<id>, the desktop
// app's instance rail); null for any other symbol.
export function workspaceIconFile(icon?: string | null): { mime: string; data: Buffer } | null {
  if (!workspaceImage(icon) || icon!.length > MAX_WORKSPACE_IMAGE) return null;
  const comma = icon!.indexOf(",");
  return { mime: icon!.slice(5, icon!.indexOf(";")), data: Buffer.from(icon!.slice(comma + 1), "base64") };
}
