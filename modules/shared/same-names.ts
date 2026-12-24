// Files on their way into a folder that already has their names (#1659,
// folder.sameNames in modules/file-versions/file-versions.ts): which ones to ask about, and
// what each choice does with the upload queue (modules/files/file-page-uploads.ts).
// Of two files of one drop with the same name only the first is asked about;
// the others come beside it, so neither replaces the other. Pure.
export type SameNameChoice = "version" | "both" | "skip";
export type SameNameFile = { index: number; name: string; fileId: string; annotated: boolean; replaceable: boolean };
type Found = { name: string; file: { id: string; mime: string; name: string; annotated: boolean; replaceable: boolean } };

export function filesToAsk(files: readonly { name: string; type: string }[], found: readonly Found[], sameKind: (current: { name: string; mime: string }, next: { name: string; mime: string }) => boolean): SameNameFile[] {
  const byName = new Map(found.map((f) => [f.name, f.file]));
  const seen = new Set<string>();
  const ask: SameNameFile[] = [];
  files.forEach((file, index) => {
    const there = byName.get(file.name);
    if (!there || seen.has(there.id)) return;
    seen.add(there.id);
    const replaceable = there.replaceable && (!file.type || sameKind(there, { name: file.name, mime: file.type }));
    ask.push({ index, name: file.name, fileId: there.id, annotated: there.annotated, replaceable });
  });
  return ask;
}

// The file each upload becomes a new version of (null: a file of its own).
export function versionTargets(count: number, asked: readonly SameNameFile[], choices: readonly SameNameChoice[]): (string | null)[] {
  const targets: (string | null)[] = Array(count).fill(null);
  asked.forEach((file, i) => {
    if (choices[i] === "version" && file.replaceable) targets[file.index] = file.fileId;
  });
  return targets;
}
// The indexes of the files that stay at home ("Überspringen", #1660).
export const skipped = (asked: readonly SameNameFile[], choices: readonly SameNameChoice[]) => new Set(asked.filter((_, i) => choices[i] === "skip").map((file) => file.index));
