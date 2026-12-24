// Names within a folder (#1658) are unique, ignoring case: a file whose
// name is taken gets a number before its extension – "Scan (2).pdf". Pure.
import { FILE_NAME_MAX, splitFileName } from "@/modules/files/file-rename";

export async function freeFileName(name: string, taken: (name: string) => boolean | Promise<boolean>): Promise<string> {
  if (!(await taken(name))) return name;
  const { base, extension } = splitFileName(name);
  // "Scan (2).pdf" goes on counting instead of "Scan (2) (2).pdf".
  const counted = /^(.*\S) \((\d{1,4})\)$/u.exec(base);
  const stem = counted ? counted[1] : base;
  for (let n = counted ? Number(counted[2]) + 1 : 2; ; n++) {
    const suffix = ` (${n})${extension}`;
    const candidate = [...stem].slice(0, Math.max(1, FILE_NAME_MAX - suffix.length)).join("").slice(0, FILE_NAME_MAX - suffix.length) + suffix;
    if (!(await taken(candidate))) return candidate;
  }
}
