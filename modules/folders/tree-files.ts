// A folder from the computer with everything in it (#1660): dropped (its
// entries, modules/files/dropped-files.ts) or picked ("Ordner hochladen …", a list of
// files with their paths) – as folders and files with cleaned paths, the
// system's own files left out (modules/folders/folder-paths.ts). What cannot go up is
// named, never dropped silently. A package (a Pages document that is a
// folder) is one file, zipped when its turn comes. Free of React and the
// DOM; loaded with the first folder.
import type { Dropped } from "@/modules/files/dropped-files";
import { cleanFolderName, folderKey, isSystemFile, isSystemFolder, TREE_LIMITS } from "./folder-paths";
import type { DirectoryEntryLike, EntryLike, FileEntryLike } from "@/modules/files/package-zip";
import { isPackageName } from "@/modules/ui/unreadable-file";

export type TreeFile = {
  // The folder it goes into, "" for the target itself.
  path: string;
  name: string;
  // null: a package, known once it is zipped.
  size: number | null;
  type: string;
  load: () => Promise<File>;
};
export type LocalTree = {
  // Every folder, also those without files, each after the one above it.
  folders: string[];
  files: TreeFile[];
  // Left out: system files (counted), folders too deep or without a usable
  // name, and what the browser could not read – by their paths.
  system: number;
  deep: string[];
  unnamed: string[];
  unreadable: string[];
};
export class TreeTooLarge extends Error {}

export async function readTree(items: Dropped, { signal, onRead, limits = TREE_LIMITS }: { signal?: AbortSignal; onRead?: (files: number) => void; limits?: { depth: number; folders: number; files: number } } = {}): Promise<LocalTree> {
  const tree: LocalTree = { folders: [], files: [], system: 0, deep: [], unnamed: [], unreadable: [] };
  // Two folders whose cleaned names are the same are one.
  const paths = new Map<string, string>();
  const add = (file: TreeFile) => {
    if (tree.files.length >= limits.files) throw new TreeTooLarge();
    tree.files.push(file);
    onRead?.(tree.files.length);
  };
  const addFile = (path: string, file: File) => add({ path, name: file.name, size: file.size, type: file.type, load: async () => file });
  const addPackage = (path: string, folder: DirectoryEntryLike) =>
    add({ path, name: `${folder.name}.zip`, size: null, type: "application/zip", load: async () => (await import("@/modules/files/package-zip")).zipPackage(folder) });
  const walk = async (folder: DirectoryEntryLike, parent: string, depth: number): Promise<void> => {
    signal?.throwIfAborted();
    const shown = parent ? `${parent}/${folder.name}` : folder.name;
    if (isSystemFolder(folder.name)) {
      tree.system++;
      return;
    }
    if (isPackageName(folder.name)) return addPackage(parent, folder);
    const name = cleanFolderName(folder.name);
    if (!name) {
      tree.unnamed.push(shown);
      return;
    }
    if (depth > limits.depth) {
      tree.deep.push(shown);
      return;
    }
    const wanted = parent ? `${parent}/${name}` : name;
    const key = folderKey(wanted);
    const path = paths.get(key) ?? wanted;
    if (!paths.has(key)) {
      paths.set(key, path);
      if (tree.folders.length >= limits.folders) throw new TreeTooLarge();
      tree.folders.push(path);
    }
    let entries: EntryLike[];
    try {
      entries = await entriesOf(folder);
    } catch {
      tree.unreadable.push(shown);
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const files = entries.filter((e): e is FileEntryLike => e.isFile);
    // The files of a folder at once, in small groups.
    for (let i = 0; i < files.length; i += 100) {
      signal?.throwIfAborted();
      const group = files.slice(i, i + 100).filter((entry) => !(isSystemFile(entry.name) && ++tree.system));
      const read = await Promise.allSettled(group.map((entry) => new Promise<File>((done, failed) => entry.file(done, failed))));
      read.forEach((file, j) => (file.status === "fulfilled" ? addFile(path, file.value) : tree.unreadable.push(`${path}/${group[j].name}`)));
    }
    for (const entry of entries) if (entry.isDirectory) await walk(entry, path, depth + 1);
  };
  for (const item of items) {
    if ("folder" in item) await walk(item.folder, "", 1);
    else if (isSystemFile(item.file.name)) tree.system++;
    else addFile("", item.file);
  }
  // Folders that only lead to one too deep would stay empty: left out too.
  if (tree.deep.length) {
    const up = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const used = new Set(tree.files.map((file) => file.path));
    const cut = new Set(tree.deep.map(up));
    for (const path of [...tree.folders].reverse())
      if (used.has(path)) used.add(up(path));
      else if (cut.has(path)) cut.add(up(path));
      else used.add(path).add(up(path));
    tree.folders = tree.folders.filter((path) => used.has(path));
  }
  return tree;
}

// readEntries gives them in batches until it gives none.
async function entriesOf(folder: DirectoryEntryLike) {
  const reader = folder.createReader();
  const all: EntryLike[] = [];
  for (;;) {
    const batch = await new Promise<EntryLike[]>((done, failed) => reader.readEntries(done, failed));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

// The files of a folder chosen in the browser's folder picker
// (webkitRelativePath "Fotos/2026/a.jpg") as the entries a drop has.
export function pickedTree(files: readonly File[]): Dropped {
  type Node = { folders: Map<string, Node>; files: File[] };
  const node = (): Node => ({ folders: new Map(), files: [] });
  const root = node();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split("/").filter(Boolean);
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = node()));
      at = next;
    }
    at.files.push(file);
  }
  const entry = (name: string, content: Node): DirectoryEntryLike => ({
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let batch: EntryLike[] | null = [
        ...content.files.map((file): FileEntryLike => ({ isFile: true, isDirectory: false, name: file.name, file: (done) => done(file) })),
        ...[...content.folders].map(([below, c]) => entry(below, c)),
      ];
      return {
        readEntries(done) {
          const now = batch ?? [];
          batch = null;
          done(now);
        },
      };
    },
  });
  return [...root.files.map((file) => ({ file })), ...[...root.folders].map(([name, content]) => ({ folder: entry(name, content) }))];
}
