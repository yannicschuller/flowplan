// Files through MCP (#924, modules/mcp/mcp.ts): upload_file takes a file as base64
// or from a public https address and stores it the way an upload in the
// browser does – the same function as POST /api/upload (acceptUpload,
// modules/databases/upload-request.ts): edit rights on the page, the person's largest
// upload, the workspace's quota and the person's storage (checked again
// with the insert), the type from the content (SVG, HTML and anything a
// browser could run become a plain download, modules/files/upload-safety.ts), a
// clean file name, photos without their location. With asFilePage the file
// becomes a page of its own, as a file dropped on the sidebar (#569).
//
// An address is fetched with safeFetch (modules/platform/safe-fetch.ts), like the
// pictures of the image search: https only, no private or special
// addresses on any hop, at most three redirects, and the download stops
// once it is larger than allowed.
//
// The file arrives inside the JSON-RPC request, whose body the MCP
// endpoint limits (MCP_MAX_BODY): base64 makes it a third larger, so the
// largest file sent as content is about 1.4 MB. Larger files go by url.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { changeablePage } from "./mcp-page-access";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { mimeOf } from "@/modules/import-export/importers/html";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { markdownLink, markdownText } from "@/modules/import-export/markdown";
import { HEAD_BYTES, incomingDir, sweepIncoming } from "@/modules/files/multipart-stream";
import { requirePage } from "@/modules/workspaces/permissions";
import { safeFetch } from "@/modules/platform/safe-fetch";
import { uploadsDir } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { IN_MEMORY_FILE_MB } from "@/modules/instance/upload-limit";
import { fileRow, listFileVersions, requireVersionChange, restoreFileVersion } from "@/modules/file-versions/file-versions";
import { ASK, COLLECT_DEFAULT_DAYS, COLLECT_DEFAULTS, COLLECT_EMAIL_DAYS, COLLECT_LIMITS, COLLECT_TYPES } from "@/modules/collect/collect-config";
import { listCollectLinks } from "@/modules/collect/collect-links";
import { FOLDER_SORTS, listFolder } from "@/modules/folders/folders";
import { acceptUpload, uploadTooLarge, type UploadFields } from "@/modules/databases/upload-request";
import { maxUploadMbFor } from "@/modules/admin/user-limits";

// The body limit of the MCP endpoint (app/api/mcp/handler.ts).
export const MCP_MAX_BODY = 2_000_000;
// The largest file that fits as base64 content, with room for the rest of
// the request (about 1.4 MB).
export const MCP_CONTENT_MAX_BYTES = Math.floor(((MCP_MAX_BODY - 50_000) * 3) / 4);
const contentMb = (MCP_CONTENT_MAX_BYTES / 1024 / 1024).toFixed(1);

const uuid = (what: string) => z.uuid().describe(what);
export const uploadFileInput = z.object({
  pageId: uuid("Page the file belongs to (a document, database or whiteboard you may edit; put the returned markdown into it), or a folder: the file is then in the folder and needs nothing else").optional(),
  content: z
    .string()
    .min(1)
    .max(MCP_MAX_BODY)
    .optional()
    .describe(`The file as base64 (a data: URL works too). At most about ${contentMb} MB of file – the MCP request is limited to ${MCP_MAX_BODY / 1_000_000} MB; use url for larger files`),
  url: z.string().max(2000).optional().describe("Instead of content: a public https address to download the file from"),
  name: z.string().trim().min(1).max(255).optional().describe("File name with extension, e.g. diagram.png (required with content; default with url: from the address)"),
  mime: z.string().trim().max(200).optional().describe("Type, e.g. image/png (default: from the name or the server's answer); it must match the content"),
  alt: z.string().trim().max(500).optional().describe("Alternative text of an image in the returned markdown (default: the name)"),
  asFilePage: z.boolean().optional().describe("Make the file a page of its own (titled with the name, showing the file) in spaceId, below parentId – instead of pageId"),
  spaceId: uuid("asFilePage: the space of the new page (default: the space of parentId)").optional(),
  parentId: uuid("asFilePage: the page the new page goes below (default: top level of the space)").optional(),
});
type UploadFileArgs = z.infer<typeof uploadFileInput>;
export const renameFileInput = z.object({
  fileId: uuid("The file (the id in its address /api/files/<id>)"),
  name: z.string().trim().min(1).max(255).describe("The new name, without the extension or with the file's own; the extension never changes"),
});

export const uploadFileVersionInput = z.object({
  fileId: uuid("The file that gets the new version (the id in its address /api/files/<id>)"),
  content: uploadFileInput.shape.content,
  url: uploadFileInput.shape.url,
  name: z.string().trim().min(1).max(255).optional().describe("Name of the new content with its extension (default: the file's name). The file keeps its name; only the extension follows a picture or document of another format"),
  mime: uploadFileInput.shape.mime,
  expectedVersion: z.number().int().min(1).optional().describe("Refuse when the file has another version by now (version from list_file_versions)"),
});
export const fileVersionsInput = z.object({ fileId: uuid("The file (the id in its address /api/files/<id>)") });
export const restoreFileVersionInput = z.object({
  fileId: uuid("The file"),
  versionId: uuid("The version (id from list_file_versions)"),
  expectedVersion: z.number().int().min(1).optional().describe("Refuse when the file has another version by now"),
});

export const listFolderInput = z.object({
  pageId: uuid("The folder (a page of the kind folder)"),
  sort: z.enum(FOLDER_SORTS).optional().describe("Default: name"),
  dir: z.enum(["asc", "desc"]).optional().describe("Default: asc"),
  kind: z.enum(["all", "image", "video", "audio", "pdf", "model", "other"]).optional().describe("Only files of this kind"),
  person: z.string().max(100).optional().describe("Only files uploaded by this person (user ID from people)"),
  q: z.string().max(200).optional().describe("Name contains"),
  offset: z.number().int().min(0).optional().describe("For the next window: offset + returned files"),
  limit: z.number().int().min(1).max(500).optional().describe("Files per call (default 100)"),
});
export const createFoldersInput = z.object({
  spaceId: z.uuid().describe("Space ID"),
  parentId: z.uuid().optional().describe("The page the folders go below; without it the space itself"),
  paths: z.array(z.string().min(1).max(10_000)).min(1).max(500).describe("Folders, / between the names"),
});
// Links to collect files (#1661). A password is set in Flowplan, never
// through a conversation.
const collectFields = {
  title: z.string().trim().min(1).max(COLLECT_LIMITS.title).describe("What visitors read as the title. The folder's name is never shown: do not put it here unless the person wants that"),
  intro: z.string().max(COLLECT_LIMITS.intro).optional().describe("A text for the visitors"),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional().describe(`When the link ends, e.g. 2027-02-01T18:00:00+01:00; null: no end (default for a new link: in ${COLLECT_DEFAULT_DAYS} days)`),
  types: z.array(z.enum(COLLECT_TYPES)).optional().describe("Only these kinds of files (default: everything)"),
  files: z.number().int().min(1).max(COLLECT_LIMITS.files).optional().describe(`Files altogether (default ${COLLECT_DEFAULTS.files})`),
  mb: z.number().int().min(1).max(COLLECT_LIMITS.mb).optional().describe(`MB altogether (default ${COLLECT_DEFAULTS.mb})`),
  visitFiles: z.number().int().min(1).max(COLLECT_LIMITS.visitFiles).optional().describe(`Files per visit (default ${COLLECT_DEFAULTS.visitFiles})`),
  visitMb: z.number().int().min(1).max(COLLECT_LIMITS.mb).optional().describe(`MB per visit (default ${COLLECT_DEFAULTS.visitMb})`),
  fileMb: z.number().int().min(1).max(COLLECT_LIMITS.mb).nullable().optional().describe("The largest file in MB (default null: as for the link's owner)"),
  name: z.enum(ASK).optional().describe(`Ask for the visitor's name (default ${COLLECT_DEFAULTS.name})`),
  email: z.enum(ASK).optional().describe(`Ask for an e-mail address (default ${COLLECT_DEFAULTS.email}); it is deleted ${COLLECT_EMAIL_DAYS} days after the last file`),
  subfolders: z.boolean().optional().describe("A subfolder per person (default false)"),
  followers: z.boolean().optional().describe("Notify the folder's followers too, not only the owner of the link (default false)"),
};
const collectFolder = uuid("The folder (a page of the kind folder) you may share publicly");
const listCollectInput = z.object({ pageId: collectFolder });
const createCollectInput = z.object({ pageId: collectFolder, ...collectFields });
const updateCollectInput = z.object({
  pageId: collectFolder,
  linkId: uuid("The link, from list_collect_links"),
  ...collectFields,
  title: collectFields.title.optional(),
  paused: z.boolean().optional().describe("true: takes no files for now; false: takes them again"),
  newAddress: z.boolean().optional().describe("true: a new address; the old one stops working at once"),
});
const deleteCollectInput = z.object({ pageId: collectFolder, linkId: uuid("The link, from list_collect_links") });
const OPTION_KEYS = ["files", "mb", "visitFiles", "visitMb", "fileMb", "types", "name", "email", "subfolders", "followers"] as const;
const collectBody = ({ title, intro, endsAt, ...rest }: Partial<z.infer<typeof createCollectInput>>) => ({
  ...(title === undefined ? {} : { title }),
  ...(intro === undefined ? {} : { intro }),
  ...(endsAt === undefined ? {} : { expiresAt: endsAt === null ? null : Date.parse(endsAt) }),
  options: Object.fromEntries(OPTION_KEYS.filter((key) => rest[key] !== undefined).map((key) => [key, rest[key]])),
});
const folderFilesInput = z.object({
  fileIds: z.array(z.uuid()).min(1).max(500).describe("The files (the id in their address /api/files/<id>)"),
  targetId: uuid("The folder they go into"),
});

export const UPLOAD_FILE_DESCRIPTION =
  "Uploads a file (screenshot, picture, PDF, attachment) to a page, like an upload in K-Note, and returns its address and a ready `markdown` snippet to put into the page with update_page, append_to_page or create_record: `![alt](/api/files/…)` for pictures, a link with the file's name for other files. " +
  "Give the file as base64 `content` with its `name`, or as a public https `url` to download (no internal addresses, at most three redirects). " +
  `The MCP request is limited to ${MCP_MAX_BODY / 1_000_000} MB, so content takes files up to about ${contentMb} MB; use url for larger ones. ` +
  "The same limits as in K-Note apply: your largest upload, your storage and the workspace's quota. The type is checked against the content: SVG, HTML and other types a browser could run are stored as a plain download (not shown as a picture); photos lose their location. " +
  "The file belongs to the page (`pageId`, needs edit rights; not locked or encrypted pages): whoever can read that page can open it, so put the snippet into that page. With a folder as `pageId` (create_page kind folder) the file lies in the folder, under a free name; see list_folder. With asFilePage the file becomes a page of its own (in spaceId and/or below parentId), as when uploading into the sidebar; PDFs, videos and Office files show as a card there.";

// A name from the answer's Content-Disposition, else the address's last part.
function nameFromAnswer(url: string, headers: Record<string, string>) {
  const disposition = headers["content-disposition"] || "";
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)?.[1];
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(disposition)?.[1];
  const part = new URL(url).pathname.split("/").filter(Boolean).pop();
  for (const raw of [star, plain, part])
    if (raw)
      try {
        const name = decodeURIComponent(raw).trim();
        if (name) return name;
      } catch {
        /* not encoded: the next one */
      }
  return "datei";
}

// The base64 content: the bytes and the type a data: URL names.
function decodeContent(content: string) {
  let text = content.trim();
  let type: string | undefined;
  const data = /^data:([^;,]*)(?:;[^,]*)?;base64,/i.exec(text);
  if (data) {
    type = data[1] || undefined;
    text = text.slice(data[0].length);
  }
  text = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(text) || text.length % 4 === 1)
    throw new HttpError(400, "Der Inhalt ist kein gültiges Base64.");
  const bytes = Buffer.from(text, text.includes("-") || text.includes("_") ? "base64url" : "base64");
  if (!bytes.length) throw new HttpError(400, "Die Datei ist leer.");
  return { bytes, type };
}

async function download(user: Identity, raw: string, maxUploadMb: number, allowPrivate: boolean) {
  const limitMb = Math.min(maxUploadMb, IN_MEMORY_FILE_MB);
  let answer;
  try {
    answer = await safeFetch(raw, { maxBytes: limitMb * 1024 * 1024, timeout: 30_000, accept: "*/*", allowPrivate });
  } catch (error) {
    if (error instanceof HttpError && /Antwort zu groß/.test(error.message)) throw uploadTooLarge(limitMb, limitMb === maxUploadMb ? user : undefined);
    throw error;
  }
  if (answer.status < 200 || answer.status >= 300)
    throw new HttpError(502, `Die Adresse hat keine Datei geliefert (Status ${answer.status}).`);
  if (!answer.data.length) throw new HttpError(400, "Die Datei ist leer.");
  return { bytes: answer.data, type: answer.type.split(";")[0].trim().toLowerCase() || undefined, name: nameFromAnswer(answer.url, answer.headers) };
}

// Where the file goes, checked before anything is downloaded: a page this
// person may change (as the other write tools: no journal PIN, not
// locked, not encrypted), or the place of a new page.
async function target(user: Identity, args: UploadFileArgs): Promise<UploadFields> {
  const fields = new Map<string, string>();
  if (args.asFilePage) {
    if (args.pageId) throw new HttpError(400, "Mit asFilePage gib den Bereich (spaceId) und/oder die übergeordnete Seite (parentId) an, nicht pageId.");
    let spaceId = args.spaceId;
    if (args.parentId) {
      const parent = await requirePage(user, args.parentId, true);
      await requireUnlocked(user, parent);
      spaceId ??= parent.space_id;
      fields.set("parentId", args.parentId);
    }
    if (!spaceId) throw new HttpError(400, "Mit asFilePage gib den Bereich (spaceId) und/oder die übergeordnete Seite (parentId) an, nicht pageId.");
    fields.set("purpose", "page");
    fields.set("spaceId", spaceId);
  } else {
    if (!args.pageId) throw new HttpError(400, "Gib die Seite (pageId) an, zu der die Datei gehört – oder asFilePage für eine eigene Seite.");
    const page = await changeablePage(user, args.pageId);
    fields.set("pageId", page.id);
  }
  return { get: (name) => fields.get(name), has: (name) => fields.has(name) };
}

// The file of a call (its content or address) through the one way in for
// uploads: a temporary file next to the uploads folder, as a streamed
// upload (modules/files/multipart-stream.ts), that acceptUpload moves into place.
async function storeUpload(user: Identity, fields: UploadFields, args: Pick<UploadFileArgs, "content" | "url" | "name" | "mime">, allowPrivate: boolean) {
  const maxUploadMb = await maxUploadMbFor(user);
  let file: { bytes: Buffer; type?: string; name?: string };
  if (args.content) {
    // Refused before decoding when the text alone is too long.
    if (Math.floor((args.content.length * 3) / 4) > maxUploadMb * 1024 * 1024 + 3) throw uploadTooLarge(maxUploadMb, user);
    file = decodeContent(args.content);
  } else file = await download(user, args.url!, maxUploadMb, allowPrivate);
  const name = args.name || file.name || "datei";
  // The claimed type as a browser sends it: given, from the answer or the
  // data: URL, else from the name; checked against the content below.
  const claimed = (args.mime || file.type || mimeOf(name)).toLowerCase();
  const uploads = uploadsDir();
  sweepIncoming(uploads);
  const dir = incomingDir(uploads);
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `${randomBytes(12).toString("hex")}.upload`);
  writeFileSync(path, file.bytes, { flag: "wx", mode: 0o600 });
  const upload = { name, type: claimed, path, size: file.bytes.length, head: Buffer.from(file.bytes.subarray(0, HEAD_BYTES)) };
  try {
    return { stored: await acceptUpload(user, fields, upload), claimed, size: upload.size };
  } finally {
    rmSync(path, { force: true });
  }
}

// `allowPrivate` only for the tests' local server.
export async function uploadFile(user: Identity, args: UploadFileArgs, options: { allowPrivate?: boolean } = {}) {
  if (!args.content === !args.url) throw new HttpError(400, "Gib entweder den Inhalt (content) oder eine Adresse (url) an.");
  if (args.content && !args.name) throw new HttpError(400, "Mit content braucht die Datei einen Namen mit Endung (name).");
  const fields = await target(user, args);
  const { stored, claimed, size } = await storeUpload(user, fields, args, !!options.allowPrivate);
  if (stored.mime === null || stored.name === null) throw new TypeError("Missing upload metadata");
  const page = "page" in stored ? stored.page : undefined;
  const picture = stored.mime.startsWith("image/");
  const alt = args.alt || stored.name.replace(/\.[a-z0-9]{1,8}$/i, "");
  const base = appUrl().replace(/\/$/, "");
  return {
    id: stored.id,
    url: stored.url,
    absoluteUrl: `${base}${stored.url}`,
    name: stored.name,
    mime: stored.mime,
    // After the location was removed from a photo.
    size,
    pageId: page?.id ?? fields.get("pageId"),
    markdown: picture ? `![${markdownText(alt)}](${stored.url})` : markdownLink(stored.name, stored.url),
    ...(!!page && { page: { id: page.id, title: page.title, url: `${base}/#page=${page.id}` } }),
    // The type was not kept (SVG, HTML, or not what the content is).
    ...(stored.mime === "application/octet-stream" && claimed !== stored.mime && {
      note: "Stored as a plain download: its type is not shown in the browser (SVG, HTML and other types that could run code) or did not match the content.",
    }),
  };
}

export type FileTool<Result = unknown> = { name: string; title: string; description: string; input: z.ZodObject; write: boolean; openWorld?: boolean; destructive?: boolean; run: (user: Identity, args: never) => Result };

// A new version of a file (#1659, modules/file-versions/file-versions.ts).
const storedVersion = z.object({ id: z.string(), url: z.string(), name: z.string(), mime: z.string(), size: z.number(), version: z.number(), unchanged: z.boolean().optional() });
export async function uploadFileVersion(user: Identity, args: z.infer<typeof uploadFileVersionInput>, options: { allowPrivate?: boolean } = {}) {
  if (!args.content === !args.url) throw new HttpError(400, "Gib entweder den Inhalt (content) oder eine Adresse (url) an.");
  // Refused before anything is downloaded.
  await requireVersionChange(user, args.fileId);
  const file = await fileRow(args.fileId);
  const map = new Map([["purpose", "version"], ["fileId", args.fileId]]);
  if (args.expectedVersion) map.set("expectedVersion", String(args.expectedVersion));
  const fields: UploadFields = { get: (name) => map.get(name), has: (name) => map.has(name) };
  const { stored } = await storeUpload(user, fields, { ...args, name: args.name || file?.name }, !!options.allowPrivate);
  const { unchanged, ...version } = storedVersion.parse(stored);
  return { ...version, ...(!!unchanged && { unchanged: true, note: "The file already has this content." }) };
}

export const fileTools: FileTool[] = [
  {
    name: "upload_file",
    title: "Upload a file",
    description: UPLOAD_FILE_DESCRIPTION,
    input: uploadFileInput,
    write: true,
    // A url is downloaded from outside Flowplan.
    openWorld: true,
    run: (async (user: Identity, args: UploadFileArgs) => await uploadFile(user, args)),
  },
  // A new stored name, the extension kept (#1138, modules/databases/file-rename-server.ts).
  {
    name: "rename_file",
    title: "Rename a file",
    description:
      "Renames an uploaded file (as Rename in K-Note): downloads, the media library, search, file cards and exports show the new name. The extension stays – give the name without it, or with the file's own extension (`Booking confirmation` or `Booking confirmation.pdf` for a PDF). Content, id, address and links do not change. Needs edit rights on the file's page (not locked, not encrypted). The file's id is the uuid in its address /api/files/<id>.",
    input: renameFileInput,
    write: true,
    run: async (user: Identity, args: z.infer<typeof renameFileInput>) =>
      await registeredCommandRunner()(user, { action: "file.rename", fileId: args.fileId, name: args.name }),
  },
  // Versions (#1659, modules/file-versions/file-versions.ts).
  {
    name: "upload_file_version",
    title: "Upload a new version of a file",
    description:
      "Replaces the content of an uploaded file with a new version: its address stays, every page that shows it shows the new content, and the earlier one stays in its versions (list_file_versions). Use it instead of upload_file when a file already exists. Give base64 `content` or a public https `url`, as for upload_file. The kind must stay (a PDF for a PDF, any picture for a picture). Handwriting and highlights on a PDF stay with the earlier version. Needs edit rights on the file's page; not for files of chats, comments, recordings, notebooks and encrypted spaces.",
    input: uploadFileVersionInput,
    write: true,
    openWorld: true,
    run: async (user: Identity, args: z.infer<typeof uploadFileVersionInput>) => await uploadFileVersion(user, args),
  },
  {
    name: "list_file_versions",
    title: "List the versions of a file",
    description: "The current and the earlier versions of a file, newest first: who, when, size, and the address to download each. Only for people who may change the file.",
    input: fileVersionsInput,
    write: false,
    run: async (user: Identity, { fileId }: z.infer<typeof fileVersionsInput>) => await listFileVersions(user, fileId),
  },
  {
    name: "restore_file_version",
    title: "Restore a version of a file",
    description: "Makes an earlier version of a file (from list_file_versions) the current one again, as a new version: the content until now stays in the list.",
    input: restoreFileVersionInput,
    write: true,
    run: async (user: Identity, args: z.infer<typeof restoreFileVersionInput>) => await restoreFileVersion(user, args.fileId, args.versionId, args.expectedVersion),
  },
  // Folders (#1658, modules/folders/folders.ts).
  {
    name: "list_folder",
    title: "List a folder",
    description:
      "The files of a folder (a page of the kind folder) with id, name, type, size, date and uploader, and the pages directly below it that you may read. Sorted, filtered and paged: `total` files match, call again with offset for more.",
    input: listFolderInput,
    write: false,
    run: async (user: Identity, { pageId, ...query }: z.infer<typeof listFolderInput>) => await listFolder(user, pageId, query),
  },
  {
    name: "create_folders",
    title: "Create folders",
    description:
      "Creates folders with their subfolders in one step, from paths such as Photos/2026/July, in a space or below a page (usually a folder) you may edit. A folder that is there already is used instead of made again. Returns the page ID of each path; put files into them with upload_file.",
    input: createFoldersInput,
    write: true,
    run: async (user: Identity, args: z.infer<typeof createFoldersInput>) => await registeredCommandRunner()(user, { action: "folder.createTree", ...args }),
  },
  // Links to collect files (#1661, modules/collect/collect-links.ts).
  {
    name: "list_collect_links",
    title: "List links to collect files",
    description: "The links through which people without an account send files into a folder: address, whether each takes files, its limits and how much has arrived. Only for those who may share the folder publicly.",
    input: listCollectInput,
    write: false,
    run: async (user: Identity, { pageId }: z.infer<typeof listCollectInput>) => await listCollectLinks(user, pageId),
  },
  {
    name: "create_collect_link",
    title: "Make a link to collect files",
    description:
      "Makes a public link through which anybody who has it can send files into a folder without an account, and returns its address. Visitors never see the folder, only the title, the text and what they send. The files count against the storage of the person you act for. Make one only when the person asked for it. A password can only be set in K-Note.",
    input: createCollectInput,
    write: true,
    run: async (user: Identity, { pageId, ...args }: z.infer<typeof createCollectInput>) => await registeredCommandRunner()(user, { action: "collect.create", pageId, ...collectBody(args) }),
  },
  {
    name: "update_collect_link",
    title: "Change a link to collect files",
    description: "Changes the title, text, end or limits of a link to collect files, pauses it or takes files again, or gives it a new address. What is not named stays.",
    input: updateCollectInput,
    write: true,
    run: async (user: Identity, { pageId, linkId, paused, newAddress, ...args }: z.infer<typeof updateCollectInput>) => {
      const changed = await registeredCommandRunner()(user, { action: "collect.update", pageId, id: linkId, ...(paused === undefined ? {} : { enabled: !paused }), ...collectBody(args) });
      return newAddress ? await registeredCommandRunner()(user, { action: "collect.renew", pageId, id: linkId }) : changed;
    },
  },
  {
    name: "delete_collect_link",
    title: "Delete a link to collect files",
    description: "Deletes a link to collect files: nobody can send files through it any more. What has arrived stays in the folder.",
    input: deleteCollectInput,
    write: true,
    destructive: true,
    run: async (user: Identity, { pageId, linkId }: z.infer<typeof deleteCollectInput>) => await registeredCommandRunner()(user, { action: "collect.delete", pageId, id: linkId }),
  },
  {
    name: "move_files",
    title: "Move files to a folder",
    description:
      "Moves files of folders into another folder of the same workspace, all or none. Needs edit rights on both folders. Addresses and links stay the same; from then on the target folder decides who can open the files. A taken name gets a number. Files of documents and other pages cannot be moved: use copy_files.",
    input: folderFilesInput,
    write: true,
    run: async (user: Identity, args: z.infer<typeof folderFilesInput>) => await registeredCommandRunner()(user, { action: "file.move", ...args }),
  },
  {
    name: "copy_files",
    title: "Copy files to a folder",
    description:
      "Copies files you may read (of folders, documents or other pages) into a folder of the same workspace you may edit. Each copy has its own address and counts against the storage; the originals stay.",
    input: folderFilesInput,
    write: true,
    run: async (user: Identity, args: z.infer<typeof folderFilesInput>) => await registeredCommandRunner()(user, { action: "file.copy", ...args }),
  },
] satisfies FileTool<Promise<unknown>>[];
