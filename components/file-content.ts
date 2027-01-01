"use client";
// The content of an uploaded file changed under its address (#1659,
// lib/file-versions.ts): what shows it on this page loads it again. Told by
// an upload or a restore on this page (FILE_REPLACED_EVENT) and by the live
// file names (components/file-live-names.ts) for changes made elsewhere.
//
// A new page load needs none of this: the server answers a file with a tag
// and the browser asks again. An open page keeps a picture it has shown,
// so pictures, videos and frames of the file get `v=<mark>` in their
// address – in the DOM, whoever drew them; documents never change. Parts
// that read files themselves (PDFs) take the mark as a dependency
// (useFileContent) or listen (onFileContent).
import { useSyncExternalStore } from "react";
import { fileIdOf } from "@/lib/file-cells";
import { forgetPlaceholder, primePlaceholder, type PlaceholderInfo } from "./image-placeholder";

export const FILE_REPLACED_EVENT = "flowplan:file-replaced";
export type FileReplaced = { id: string; url: string; name: string; version: number; placeholder?: PlaceholderInfo };

const marks = new Map<string, string>();
const listeners = new Set<(id: string) => void>();
let observer: MutationObserver | null = null;
let serial = 0;

const idIn = (address: string) => /^\/api\/files\/([0-9a-f-]{36})(?=[/?#]|$)/i.exec(address)?.[1]?.toLowerCase();
const ATTRIBUTES = ["src", "href", "poster"] as const;
const SELECTOR = 'img[src*="/api/files/"],video[src*="/api/files/"],video[poster*="/api/files/"],audio[src*="/api/files/"],source[src*="/api/files/"],iframe[src*="/api/files/"],image[href*="/api/files/"]';

// The address with the file's mark; unchanged for files that did not
// change while this page was open, and for earlier versions. For pictures
// loaded apart from the document, which get no mark by themselves.
export function markedAddress(address: string): string {
  const id = idIn(address);
  const mark = id && marks.get(id);
  if (!mark || address.includes("fileVersion=")) return address;
  const [rest, hash] = address.split("#");
  const [path, query = ""] = rest.split("?");
  const kept = query.split("&").filter((part) => part && !part.startsWith("v="));
  return `${path}?${[...kept, `v=${mark}`].join("&")}${hash ? `#${hash}` : ""}`;
}

function mark(root: ParentNode | Element) {
  const found = [...root.querySelectorAll<Element>(SELECTOR)];
  if (root instanceof Element && root.matches(SELECTOR)) found.push(root);
  for (const element of found)
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      const next = value && markedAddress(value);
      if (next && next !== value) element.setAttribute(name, next);
    }
}

export function fileContentChanged(id: string, placeholder?: PlaceholderInfo) {
  const key = id.toLowerCase();
  marks.set(key, `${Date.now().toString(36)}${++serial}`);
  if (placeholder) primePlaceholder(`/api/files/${key}`, placeholder);
  else forgetPlaceholder(`/api/files/${key}`);
  mark(document);
  // Drawn from now on (another page, a dialog): with the mark as well.
  if (!observer) {
    observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") mark(record.target as Element);
        for (const node of record.addedNodes) if (node instanceof Element) mark(node);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: [...ATTRIBUTES] });
  }
  for (const listener of [...listeners]) listener(key);
}

// Calls `changed` with the file's id whenever a content changed.
export function onFileContent(changed: (id: string) => void) {
  listeners.add(changed);
  return () => void listeners.delete(changed);
}

const subscribe = (listener: () => void) => onFileContent(listener);
// Changes when the content at `src` does: a dependency of what reads it.
export function useFileContent(src: string | null | undefined): string {
  return useSyncExternalStore(
    subscribe,
    () => (src && !src.includes("fileVersion=") && marks.get(idIn(src) ?? "")) || "",
    () => "",
  );
}

// A new version made on this page (an upload, a restore).
export function fileReplaced(file: FileReplaced) {
  const id = fileIdOf(file.url);
  if (!id) return;
  fileContentChanged(id, file.placeholder);
  window.dispatchEvent(new CustomEvent<FileReplaced>(FILE_REPLACED_EVENT, { detail: file }));
}
export function onFileReplaced(replaced: (file: FileReplaced) => void) {
  const listener = (event: Event) => replaced((event as CustomEvent<FileReplaced>).detail);
  window.addEventListener(FILE_REPLACED_EVENT, listener);
  return () => window.removeEventListener(FILE_REPLACED_EVENT, listener);
}
