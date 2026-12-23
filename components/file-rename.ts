"use client";
// "Umbenennen" for an uploaded file (#1138, lib/file-rename-server.ts): the
// name in a field, its extension fixed beside it; Enter renames, Escape
// cancels. Used by the file block's menu, the Files property, the viewers
// and the media library. Afterwards FILE_RENAMED_EVENT tells everything on
// this page that shows the file; other tabs and collaborators get the new
// name through the live signal (the server names the pages).
import { FILE_NAME_MAX, fileNameProblem, fileNameProblemText, splitFileName } from "@/lib/file-rename";
import { fileIdOf } from "@/lib/file-cells";
import { promptText } from "./confirm-dialog";
import { useEffect, useState } from "react";
import { api, reportError } from "./ui";

export const FILE_RENAMED_EVENT = "flowplan:file-renamed";
export type FileRenamed = { id: string; url: string; name: string };

// The file id of an address of an uploaded file (/api/files/<id>), or
// undefined for anything else (external links, share addresses).
export const renamableFileId = (url: unknown) => (typeof url === "string" ? fileIdOf(url) : undefined);

// Asks for the new name and renames; the stored name, or null (cancelled,
// unchanged or refused – a refusal is shown as an error).
export async function renameFileAsk(file: { id: string; name: string }, t: (de: string, en: string) => string): Promise<string | null> {
  const { base, extension } = splitFileName(file.name);
  const typed = await promptText(t("Neuer Name der Datei:", "New name of the file:"), {
    value: base,
    confirm: t("Umbenennen", "Rename"),
    suffix: extension || undefined,
    maxLength: FILE_NAME_MAX,
    check: (value) => {
      const problem = fileNameProblem(value, extension);
      return problem ? fileNameProblemText(problem, t) : null;
    },
  });
  if (!typed || typed === base) return null;
  try {
    const answer = await api<FileRenamed>("/api/command", { action: "file.rename", fileId: file.id, name: typed });
    window.dispatchEvent(new CustomEvent<FileRenamed>(FILE_RENAMED_EVENT, { detail: { id: answer.id, url: answer.url, name: answer.name } }));
    return answer.name;
  } catch (error) {
    reportError(error);
    return null;
  }
}

// The stored name of an uploaded file and whether this person may rename
// it (GET /api/files/<id>/name); null when it cannot be read.
export type FileNameState = { id: string; name: string; mime?: string; canRename: boolean; blocked?: string; canVersion?: boolean };
export async function fileNameState(url: string): Promise<FileNameState | null> {
  const id = renamableFileId(url);
  if (!id) return null;
  try {
    return await api<FileNameState>(`/api/files/${id}/name`);
  } catch {
    return null;
  }
}

// Renames the uploaded file at `url` (a block): asks with its stored name
// (a block's title may be a label of its own).
export async function renameFileAt(url: string, shownName: string, t: (de: string, en: string) => string) {
  const id = renamableFileId(url);
  if (!id) return null;
  const state = await fileNameState(url);
  return await renameFileAsk({ id, name: state?.name || shownName }, t);
}

// For a viewer: the file's stored name and whether "Umbenennen" is offered,
// kept current when it is renamed on this page.
export function useFileRename(url: string | null | undefined) {
  const [state, setState] = useState<FileNameState | null>(null);
  useEffect(() => {
    setState(null);
    if (!url || !renamableFileId(url)) return;
    let live = true;
    void fileNameState(url).then((answer) => live && setState(answer));
    const stop = onFileRenamed((file) => {
      if (file.url === url) setState((current) => (current ? { ...current, name: file.name } : current));
    });
    return () => {
      live = false;
      stop();
    };
  }, [url]);
  return state;
}

// Calls `renamed` whenever a file is renamed on this page.
export function onFileRenamed(renamed: (file: FileRenamed) => void) {
  const listener = (event: Event) => renamed((event as CustomEvent<FileRenamed>).detail);
  window.addEventListener(FILE_RENAMED_EVENT, listener);
  return () => window.removeEventListener(FILE_RENAMED_EVENT, listener);
}
