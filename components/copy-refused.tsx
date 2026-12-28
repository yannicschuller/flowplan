"use client";
// One way for everything that copies: components/confirm-button.tsx's
// CopyButton, menu entries and shortcuts. The browser can refuse the
// clipboard (an instance without HTTPS, a denied permission); then the text
// stands in a field to copy by hand – a calm notice in the open dialog, or
// a message at the bottom of the screen.
import { tr } from "@/lib/locale-tag";
import { copyToClipboard } from "./clipboard-fallback";
import { showNotice } from "./ui";

const isLink = (text: string) => /^https?:\/\/\S+$/.test(text.trim());

export function showCopyRefused(text: string) {
  showNotice(isLink(text) ? tr("Kopieren ging nicht. Markiere den Link:", "Copying did not work. Select the link:") : tr("Kopieren ging nicht. Markiere den Text:", "Copying did not work. Select the text:"), text);
}
// Copies the text; true when it is on the clipboard.
export async function copyOrShow(text: string): Promise<boolean> {
  if (await copyToClipboard(text)) return true;
  showCopyRefused(text);
  return false;
}
