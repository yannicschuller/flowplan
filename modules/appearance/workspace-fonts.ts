// A workspace's look on the server (#196, modules/appearance/workspace-theme.ts): reading
// and saving it (owners), the faces its owners upload, and each person's
// choice of Flowplan's own look or their own colours (users.plain_look,
// users.personal_look, #796).
//
//   workspaces.theme   JSON (accent, background, fonts) or NULL
//   workspace_fonts(id, workspace_id, name, mime, format, variable, data, created_by, created_at)
//     Uploaded faces (WOFF2, WOFF, TrueType, OpenType; at most 5 MB each and
//     20 per workspace), blobs like notebook templates: counted against the
//     workspace quota and the uploader's storage, removed with the workspace.
//     Served to members and guests of the workspace and – for its published
//     pages and forms – through the publication's or form's own address,
//     never to anyone else.
import { z } from "zod";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceFontsTable } from "@/modules/platform/db-schema/workspace-fonts";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { ct } from "@/modules/platform/content-locale";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { sanitizeFileName } from "@/modules/shared/file-name";
import { CUSTOM_PREFIX, FONT_SLOTS } from "./theme-fonts";
import { lookChoiceOf, lookChoiceValue, normalizeTheme, parsePersonalLook, parseTheme, personalLookOf, personalLookPatchSchema, themeCustomFonts, workspaceThemeSchema, type PersonalLook, type ThemeFont, type WorkspaceLook, type WorkspaceTheme } from "./workspace-theme";
import type { Identity } from "@/modules/shared/types";

export const FONT_LIMITS = { bytes: 5 * 1024 * 1024, perWorkspace: 20, nameLength: 60 };
export type FontFormat = ThemeFont["format"];
const MIME = { woff2: "font/woff2", woff: "font/woff", truetype: "font/ttf", opentype: "font/otf" } satisfies Record<FontFormat, string>;
const formatName = z.custom<FontFormat>((value) => z.string().safeParse(value).success && Object.hasOwn(MIME, String(value)));
export const fontMime = (format: FontFormat) => MIME[format];

// ---- What a file is ----

// WOFF2's table directory names known tables by index (WOFF2 spec, 5.1).
const WOFF2_TAGS = "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
  .match(/.{4}\s?/g)!
  .map((t) => t.slice(0, 4));

function woff2Tags(bytes: Buffer) {
  const count = bytes.readUInt16BE(12);
  const tags: string[] = [];
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const b = bytes[at++];
      if (b === undefined || (i === 0 && b === 0x80)) throw new Error("bad");
      value = value * 128 + (b & 0x7f);
      if (!(b & 0x80)) return value;
    }
    throw new Error("bad");
  };
  for (let i = 0; i < count; i++) {
    const flags = bytes[at++];
    if (flags === undefined) throw new Error("bad");
    const index = flags & 0x3f;
    let tag: string;
    if (index === 63) {
      tag = bytes.toString("latin1", at, at + 4);
      at += 4;
    } else tag = WOFF2_TAGS[index];
    const version = (flags >> 6) & 3;
    base128();
    // glyf and loca carry a transform length unless version 3 (null
    // transform); every other table only when its version is not 0.
    if (tag === "glyf" || tag === "loca" ? version === 0 : version !== 0) base128();
    tags.push(tag);
  }
  return tags;
}
function sfntTags(bytes: Buffer, directory: number, entrySize: number, countAt: number) {
  const count = bytes.readUInt16BE(countAt);
  if (directory + count * entrySize > bytes.length) throw new Error("bad");
  return Array.from({ length: count }, (_, i) => bytes.toString("latin1", directory + i * entrySize, directory + i * entrySize + 4));
}

// The format of a font file from its first bytes (never from its name or
// the browser's type), and whether it is a variable font (an fvar table).
// null for anything else, font collections included.
export function sniffFont(bytes: Buffer): { format: FontFormat; mime: string; variable: boolean } | null {
  if (bytes.length < 64) return null;
  const magic = bytes.toString("latin1", 0, 4);
  let format: FontFormat, tags: string[];
  try {
    if (magic === "wOF2") [format, tags] = ["woff2", woff2Tags(bytes)];
    else if (magic === "wOFF") [format, tags] = ["woff", sfntTags(bytes, 44, 20, 12)];
    else if (magic === "OTTO") [format, tags] = ["opentype", sfntTags(bytes, 12, 16, 4)];
    else if (bytes.readUInt32BE(0) === 0x00010000 || magic === "true") [format, tags] = ["truetype", sfntTags(bytes, 12, 16, 4)];
    else return null;
  } catch {
    return null;
  }
  // A font has at least these tables; random bytes after a magic do not.
  if (!tags.length || !["cmap", "head"].every((t) => tags.includes(t))) return null;
  return { format, mime: MIME[format], variable: tags.includes("fvar") };
}

// ---- The look ----

type FontRow = { id: string; workspace_id: string; name: string; mime: string; format: FontFormat; variable: number; created_by: string | null; created_at: number };
const asThemeFont = (f: Pick<FontRow, "id" | "name" | "format" | "variable">): ThemeFont => ({ id: f.id, name: f.name, format: f.format, variable: !!Number(f.variable) });

const storedFontFormat = z.custom<FontFormat>((value) => z.string().safeParse(value).success);
export async function workspaceFonts(workspaceId: string) {
  const f = workspaceFontsTable;
  const rows = await orm
    .select({ id: f.id, name: f.name, format: f.format, variable: f.variable })
    .from(f)
    .where(eq(f.workspace_id, workspaceId))
    .orderBy(sql`lower(${f.name})`, asc(f.created_at));
  return rows.map((r) => asThemeFont({ ...r, format: storedFontFormat.parse(r.format) }));
}
export async function storedTheme(workspaceId: string) {
  const [workspace] = await orm.select({ theme: workspacesTable.theme }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId));
  return parseTheme(workspace?.theme);
}
// The number of uploaded faces of a workspace.
async function fontCount(workspaceId: string) {
  const [row] = await orm.select({ n: count() }).from(workspaceFontsTable).where(eq(workspaceFontsTable.workspace_id, workspaceId));
  return Number(row?.n ?? 0);
}
async function setStoredTheme(workspaceId: string, theme: WorkspaceTheme | null) {
  await orm.update(workspacesTable).set({ theme: theme ? JSON.stringify(theme) : null }).where(eq(workspacesTable.id, workspaceId));
}
type NewFont = { id: string; workspaceId: string; name: string; sniffed: { mime: string; format: FontFormat; variable: boolean }; data: Uint8Array; createdBy: string };
async function insertFont(font: NewFont) {
  await orm.insert(workspaceFontsTable).values({
    id: font.id,
    workspace_id: font.workspaceId,
    name: font.name,
    mime: font.sniffed.mime,
    format: font.sniffed.format,
    variable: font.sniffed.variable ? 1 : 0,
    data: font.data,
    created_by: font.createdBy,
    created_at: Date.now(),
  });
}
// The look as pages render it: the theme and the uploaded faces it uses
// (`allFonts`: every face of the workspace, for the settings).
export async function workspaceLook(workspaceId: string, allFonts = false): Promise<WorkspaceLook> {
  const theme = await storedTheme(workspaceId);
  const used = new Set(themeCustomFonts(theme));
  const fonts = allFonts || used.size ? (await workspaceFonts(workspaceId)).filter((f) => allFonts || used.has(f.id)) : [];
  return { theme, fonts };
}

// Owners only. Uploaded faces must be the workspace's own.
export async function saveWorkspaceTheme(user: Identity, workspaceId: string, input: z.output<typeof workspaceThemeSchema> | null) {
  await requireMember(user, workspaceId, "owner");
  const theme: WorkspaceTheme | null = input === null ? null : normalizeTheme(input);
  const custom = themeCustomFonts(theme);
  if (custom.length) {
    const own = new Set((await orm.select({ id: workspaceFontsTable.id }).from(workspaceFontsTable).where(eq(workspaceFontsTable.workspace_id, workspaceId))).map((f) => f.id));
    if (custom.some((fid) => !own.has(fid))) throw new HttpError(400, "Unbekannte Schrift.");
  }
  await setStoredTheme(workspaceId, theme);
  await audit(user.id, "workspace.theme", workspaceId);
  return await workspaceLook(workspaceId, true);
}

// Whose look this person sees in every workspace (#796, modules/appearance/workspace-theme.ts
// shownLook): users.plain_look 0 the workspace's, 1 Flowplan's own, 2 their
// own colours (users.personal_look, kept while another choice is active).
export async function userLook(userId: string) {
  const [row] = await orm.select({ plain_look: usersTable.plain_look, personal_look: usersTable.personal_look }).from(usersTable).where(eq(usersTable.id, userId));
  const personalLook = parsePersonalLook(row?.personal_look);
  let lookChoice = lookChoiceOf(row?.plain_look);
  // Own colours chosen but unreadable: Flowplan's own look, not the workspace's.
  if (lookChoice === "own" && !personalLook) lookChoice = "flowplan";
  return { lookChoice, plainLook: lookChoice === "flowplan", personalLook };
}
export async function setPlainLook(user: Identity, plain: boolean) {
  await orm.update(usersTable).set({ plain_look: lookChoiceValue(plain ? "flowplan" : "workspace") }).where(eq(usersTable.id, user.id));
  return { plainLook: plain };
}
// The person's own accent and tint, chosen at once; null forgets them (and
// goes back to the workspace's look if they were in use).
// `patch` (#945): only the colour that changed, merged into the colours as
// they are stored now – a tab no longer puts back an accent changed
// meanwhile in another tab or app when only the background was changed.
// Without stored colours `look` is the base (or the patch names an accent).
export async function setPersonalLook(user: Identity, input: PersonalLook | null | undefined, change?: z.output<typeof personalLookPatchSchema>) {
  if (change !== undefined) {
    const [row] = await orm.select({ personal_look: usersTable.personal_look }).from(usersTable).where(eq(usersTable.id, user.id)).for("update");
    const stored = parsePersonalLook(row?.personal_look);
    const base = stored ?? (input === undefined || input === null ? null : personalLookOf(input));
    const accent = change.accent ?? base?.accent;
    if (!accent) throw new HttpError(400, ct("Bitte eine Akzentfarbe wählen.", "Please choose an accent colour."));
    input = { accent, ...(!!(change.background ?? base?.background) && { background: change.background ?? base?.background }) };
  }
  if (input === null) {
    await orm
      .update(usersTable)
      .set({ personal_look: null, plain_look: sql`case when ${usersTable.plain_look} = 2 then 0 else ${usersTable.plain_look} end` })
      .where(eq(usersTable.id, user.id));
    return await userLook(user.id);
  }
  if (input === undefined) throw new HttpError(400, "Ungültige Eingabe.");
  const look = personalLookOf(input);
  await orm.update(usersTable).set({ personal_look: JSON.stringify(look), plain_look: lookChoiceValue("own") }).where(eq(usersTable.id, user.id));
  return { lookChoice: "own" as const, plainLook: false, personalLook: look };
}

// ---- Uploaded faces ----

export async function uploadWorkspaceFont(user: Identity, workspaceId: string, input: { name: unknown; file: { name: string; bytes: Buffer } }) {
  await requireMember(user, workspaceId, "owner");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  if (input.file.bytes.length > FONT_LIMITS.bytes) throw new HttpError(413, "Höchstens 5 MB pro Schrift.");
  const sniffed = sniffFont(input.file.bytes);
  if (!sniffed) throw new HttpError(400, "Bitte eine Schriftdatei wählen (WOFF2, WOFF, TTF oder OTF).");
  if ((await fontCount(workspaceId)) >= FONT_LIMITS.perWorkspace) throw new HttpError(409, `Dieser Arbeitsbereich hat schon ${FONT_LIMITS.perWorkspace} eigene Schriften.`);
  await enforceQuota(workspaceId, input.file.bytes.length);
  await enforceUserStorage(user, input.file.bytes.length);
  const fallback = sanitizeFileName(input.file.name, "Schrift").replace(/\.[^.]+$/, "").slice(0, FONT_LIMITS.nameLength) || "Schrift";
  const name = z.string().trim().min(1).max(FONT_LIMITS.nameLength).catch(fallback).parse(input.name);
  const fontId = id();
  await insertFont({ id: fontId, workspaceId, name, sniffed, data: input.file.bytes, createdBy: user.id });
  await audit(user.id, "workspace.font.add", workspaceId, name);
  return asThemeFont({ id: fontId, name, format: sniffed.format, variable: sniffed.variable ? 1 : 0 });
}

// The look stops using a deleted face (its slots go back to the default).
export async function deleteWorkspaceFont(user: Identity, workspaceId: string, key: string) {
  await requireMember(user, workspaceId, "owner");
  const [row] = await orm
    .select({ id: workspaceFontsTable.id, name: workspaceFontsTable.name })
    .from(workspaceFontsTable)
    .where(and(eq(workspaceFontsTable.id, key), eq(workspaceFontsTable.workspace_id, workspaceId)));
  if (!row) throw new HttpError(404, "Schrift nicht gefunden.");
  const theme = await storedTheme(workspaceId);
  if (theme?.fonts && FONT_SLOTS.some((s) => theme.fonts?.[s] === `${CUSTOM_PREFIX}${row.id}`)) {
    const fonts = Object.fromEntries(Object.entries(theme.fonts).filter(([, v]) => v !== `${CUSTOM_PREFIX}${row.id}`));
    const next = normalizeTheme({ ...theme, fonts });
    await setStoredTheme(workspaceId, next);
  }
  await orm.delete(workspaceFontsTable).where(eq(workspaceFontsTable.id, row.id));
  await audit(user.id, "workspace.font.delete", workspaceId, row.name);
  return await workspaceLook(workspaceId, true);
}

export const fontNameSchema = z.string().trim().min(1).max(FONT_LIMITS.nameLength);
export async function renameWorkspaceFont(user: Identity, workspaceId: string, key: string, value: string) {
  await requireMember(user, workspaceId, "owner");
  const renamed = await changes(
    orm
      .update(workspaceFontsTable)
      .set({ name: value })
      .where(and(eq(workspaceFontsTable.id, key), eq(workspaceFontsTable.workspace_id, workspaceId))),
  );
  if (!renamed) throw new HttpError(404, "Schrift nicht gefunden.");
  return await workspaceLook(workspaceId, true);
}

// The bytes of a face for whoever may see the look: the workspace's members
// and guests (`user`), or visitors of one of its publications or forms
// (`workspaceOf`: the workspace the publication or form belongs to,
// checked by the caller). Another workspace's face is "not found".
export async function workspaceFontFile(fontId: string, access: { user: Identity } | { workspaceOf: string }) {
  const key = z.uuid().safeParse(fontId);
  if (!key.success) throw new HttpError(404, "Schrift nicht gefunden.");
  const [row] = await orm.select({ workspace_id: workspaceFontsTable.workspace_id, format: workspaceFontsTable.format, data: workspaceFontsTable.data }).from(workspaceFontsTable).where(eq(workspaceFontsTable.id, key.data));
  if (!row) throw new HttpError(404, "Schrift nicht gefunden.");
  if ("user" in access) {
    try {
      await requireMember(access.user, row.workspace_id);
    } catch {
      throw new HttpError(404, "Schrift nicht gefunden.");
    }
  } else if (access.workspaceOf !== row.workspace_id) throw new HttpError(404, "Schrift nicht gefunden.");
  const format = formatName.safeParse(row.format);
  return { mime: format.success ? MIME[format.data] : "application/octet-stream", data: Buffer.from(row.data) };
}
// Fonts are never changed in place (a new upload is a new id): cached for
// a year, privately (members) or by anyone (publications).
export function fontResponse(file: { mime: string; data: Buffer }, shared = false) {
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.data.length),
      "Cache-Control": `${shared ? "public" : "private"}, max-age=31536000, immutable`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}

// ---- Archives (modules/import-export/archive.ts) ----

// The look and its uploaded faces for a workspace archive.
export async function exportLook(workspaceId: string) {
  const theme = await storedTheme(workspaceId);
  const f = workspaceFontsTable;
  const fonts = await orm.select({ id: f.id, name: f.name, data: f.data }).from(f).where(eq(f.workspace_id, workspaceId)).orderBy(asc(f.created_at));
  return { theme, fonts: fonts.map((f) => ({ id: f.id, name: f.name, data: Buffer.from(f.data) })) };
}
// An archive's look in the workspace it is imported into: only by an owner
// and only into a workspace that still has Flowplan's own look (an import
// never replaces a look someone chose). Checked like the settings: the
// theme by workspaceThemeSchema, each face like an upload (a real font, at
// most 5 MB, at most 20 per workspace, within the workspace quota and the
// importer's storage). What fails is left out and counted (`droppedTheme`,
// `droppedFonts`), never the whole import. Faces get new ids; a slot whose
// face was left out goes back to the default. `data: null`: a face the
// archive declares larger than allowed (not read at all).
// `replace` (a look the owner chose to apply, from the marketplace):
// replaces the workspace's look instead of only filling an empty one.
export async function importLook(user: Identity, workspaceId: string, look: { theme: unknown; fonts: { id: string; name: string; data: Buffer | null }[] }, options: { replace?: boolean } = {}) {
  const result = { imported: false, droppedTheme: false, droppedFonts: 0 };
  const [member] = await orm.select({ role: membersTable.role }).from(membersTable).where(and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, user.id)));
  if (member?.role !== "owner") return result;
  if (!options.replace && (await storedTheme(workspaceId))) return result;
  const parsed = look.theme === null || look.theme === undefined ? null : workspaceThemeSchema.safeParse(look.theme);
  if (parsed && !parsed.success) result.droppedTheme = true;
  const remap = new Map<string, string>();
  let count = await fontCount(workspaceId);
  for (const font of look.fonts) {
    const sniffed = font.data && font.data.length <= FONT_LIMITS.bytes && count < FONT_LIMITS.perWorkspace ? sniffFont(font.data) : null;
    if (!sniffed || !font.data) {
      result.droppedFonts++;
      continue;
    }
    try {
      await enforceQuota(workspaceId, font.data.length);
      await enforceUserStorage(user, font.data.length);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      result.droppedFonts++;
      continue;
    }
    const fontId = id();
    await insertFont({ id: fontId, workspaceId, name: font.name.trim().slice(0, FONT_LIMITS.nameLength).trim() || "Schrift", sniffed, data: font.data, createdBy: user.id });
    remap.set(font.id, fontId);
    count++;
  }
  const chosen = parsed?.success ? parsed.data : {};
  const fonts: Record<string, string> = {};
  for (const slot of FONT_SLOTS) {
    const ref = chosen.fonts?.[slot];
    if (!ref) continue;
    if (!ref.startsWith(CUSTOM_PREFIX)) fonts[slot] = ref;
    else if (remap.has(ref.slice(CUSTOM_PREFIX.length))) fonts[slot] = `${CUSTOM_PREFIX}${remap.get(ref.slice(CUSTOM_PREFIX.length))}`;
  }
  const theme = normalizeTheme({ ...chosen, fonts });
  if (!theme && !remap.size) return result;
  if (theme) await setStoredTheme(workspaceId, theme);
  if (options.replace) await audit(user.id, "workspace.theme", workspaceId);
  result.imported = true;
  return result;
}
