// The curated release notes (#223): one file per released version in
// release-notes/ (release-notes/0.9.4.json), read by the release workflow
// (scripts/release-notes.mjs: GitHub release and CHANGELOG.md) and by the
// server for the "Neu in Flowplan" dialog. A change not released yet adds a
// fragment of its own, release-notes/unreleased/<slug>.json – one item with
// its `section` – so pull requests never edit the same file; the release
// workflow collects them into the version's file and deletes them. Until
// then the server reads the fragments as the notes of the next version (the
// running one's next patch, or the running one when it has no file yet –
// raised ahead in package.json), exactly where a file written ahead used to
// be. The files are part of the build (scripts/package-start.mjs copies them
// into the image), so the server never asks the internet what changed.
import { errorMessage } from "@/modules/platform/error-message";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { buildInfo } from "@/modules/platform/build-info";
import { compareVersions } from "./update-check";
import { RELEASE_NOTE_SECTIONS, type ReleaseNotes, type UpdateNotesLevel } from "@/modules/shared/update-notes-pref";

// "0.9.4", "1.0.0-beta.1" – what a file name may be.
export const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const versionSchema = z.string().regex(VERSION_PATTERN);
export const isVersion = (value: Parameters<typeof versionSchema.safeParse>[0]): value is string => versionSchema.safeParse(value).success;
const isPreRelease = (version: string) => version.includes("-");

// One short line for people using Flowplan: no Markdown, no line breaks.
const text = z
  .string()
  .trim()
  .min(3)
  .max(300)
  .refine((s) => !/[\r\n]/.test(s), "one line");
export const releaseNoteItemSchema = z
  .object({
    de: text,
    en: text,
    fr: text.optional(),
    zh: text.optional(),
    issues: z.array(z.number().int().positive()).max(10).optional(),
  })
  .strict();
const section = z.array(releaseNoteItemSchema).max(60).optional();
export const releaseNotesFileSchema = z
  .object({
    // For editors that read it; not used otherwise.
    $schema: z.string().optional(),
    // The release day, filled in afterwards for older releases.
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    breaking: section,
    security: section,
    features: section,
    improvements: section,
    fixes: section,
  })
  .strict()
  .refine((notes) => RELEASE_NOTE_SECTIONS.some((s) => (notes[s]?.length ?? 0) > 0), "at least one item");

// One fragment of the next release (release-notes/unreleased/<slug>.json):
// an item with the section it belongs in.
export const releaseNoteFragmentSchema = releaseNoteItemSchema
  .extend({ $schema: z.string().optional(), section: z.enum(RELEASE_NOTE_SECTIONS) })
  .strict();
// "branding-logo.json": lower case, digits and dashes.
export const FRAGMENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*\.json$/;

export const RELEASE_NOTES_DIR = join(process.cwd(), "release-notes");
export const UNRELEASED_DIR_NAME = "unreleased";

const nextPatch = (version: string) => {
  const [major, minor, patch] = version.split(/[.-]/).map(Number);
  return `${major}.${minor}.${patch + 1}`;
};

// The version the fragments will be released as, as far as the server can
// tell: the running version while it has no notes of its own (raised ahead,
// not released), otherwise its next patch. A build without a version (some
// development servers) takes the newest file's next patch.
export function unreleasedVersion(released: string[], current: string): string | null {
  const base = isVersion(current) && !isPreRelease(current) ? current : [...released].sort(compareVersions).pop();
  if (!base) return null;
  return released.includes(base) ? nextPatch(base) : base;
}

// The valid fragments of the folder, by file name. A broken one is left
// out (and reported), as a broken version file is.
export function loadFragments(dir = join(RELEASE_NOTES_DIR, UNRELEASED_DIR_NAME)) {
  let names: string[] = [];
  try {
    names = readdirSync(/*turbopackIgnore: true*/ dir)
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch {}
  const list: z.infer<typeof releaseNoteFragmentSchema>[] = [];
  for (const name of names) {
    try {
      list.push(releaseNoteFragmentSchema.parse(JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ dir, name), "utf8"))));
    } catch (e) {
      console.warn(`release-notes/${UNRELEASED_DIR_NAME}/${name} is not valid and is left out: ${(e as Error).message}`);
    }
  }
  return list;
}

// Every valid file of the folder, newest first. A broken file is left out
// (and reported once) rather than taking the dialog down; the tests check
// every file of the repository.
const cache = new Map<string, ReleaseNotes[]>();
export function loadReleaseNotes(dir = RELEASE_NOTES_DIR, current = buildInfo().version): ReleaseNotes[] {
  const key = `${dir}\0${current}`;
  const known = cache.get(key);
  if (known) return known;
  let names: string[] = [];
  try {
    names = readdirSync(/*turbopackIgnore: true*/ dir).filter((name) => name.endsWith(".json"));
  } catch {}
  const list: ReleaseNotes[] = [];
  for (const name of names) {
    const version = name.slice(0, -".json".length);
    if (!isVersion(version)) continue;
    try {
      const parsed = releaseNotesFileSchema.parse(JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ dir, name), "utf8")));
      const notes: ReleaseNotes = { version, ...(!!parsed.date && { date: parsed.date }) };
      for (const s of RELEASE_NOTE_SECTIONS) if (parsed[s]?.length) notes[s] = parsed[s];
      list.push(notes);
    } catch (e) {
      console.warn(`release-notes/${name} is not valid and is left out: ${errorMessage(e) || "Unknown error"}`);
    }
  }
  // The fragments of the next release, added to a file of that version if
  // one exists (written by hand before fragments existed).
  const fragments = loadFragments(join(/*turbopackIgnore: true*/ dir, UNRELEASED_DIR_NAME));
  const next = fragments.length ? unreleasedVersion(list.map((n) => n.version), current) : null;
  if (next) {
    let notes = list.find((n) => n.version === next);
    if (!notes) list.push((notes = { version: next }));
    for (const { section, de, en, fr, zh, issues } of fragments)
      (notes[section] ??= []).push({ de, en, ...(fr ? { fr } : {}), ...(zh ? { zh } : {}), ...(issues ? { issues } : {}) });
  }
  list.sort((a, b) => compareVersions(b.version, a.version));
  // The image's files never change; while developing, edits show at once.
  if (process.env.NODE_ENV === "production") cache.set(key, list);
  return list;
}

// The versions up to the running one, newest first, after `seen` (null: from
// the start). A release build leaves out notes of pre-releases (its own notes
// cover them); a pre-release build shows the pre-releases up to itself.
// Notes of versions later than the running one – the next release, written
// ahead – never show.
export function notesBetween(all: ReleaseNotes[], seen: string | null, current: string): ReleaseNotes[] {
  if (!isVersion(current)) return [];
  const pre = isPreRelease(current);
  return all.filter(
    (n) =>
      compareVersions(n.version, current) <= 0 &&
      (!seen || !isVersion(seen) || compareVersions(n.version, seen) > 0) &&
      (pre || !isPreRelease(n.version)),
  );
}

// What a level lets through: everything, only the breaking changes (and only
// versions that have some), or nothing.
export function notesForLevel(list: ReleaseNotes[], level: UpdateNotesLevel): ReleaseNotes[] {
  if (level === "never") return [];
  if (level === "all") return list;
  return list.filter((n) => n.breaking?.length).map((n) => ({ version: n.version, ...(!!n.date && { date: n.date }), breaking: n.breaking }));
}

// The full changelog on GitHub (the dialog's link).
export const CHANGELOG_URL = "https://github.com/anhdd-kuro/knote/blob/main/CHANGELOG.md";
