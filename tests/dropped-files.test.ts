// Folders dropped on the page (#799): Chromium – and so the desktop app –
// hands a dropped folder over as a File that cannot be read, and its
// upload failed like a lost connection. A package (a Pages document that is
// a folder on the Mac) is zipped in the browser into "Name.pages.zip", as
// Safari does, and the server reads it; any other folder is refused with a
// message naming it; a file that cannot be read is named as such, never
// "No connection".
import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { resolveDropped, takeDropped, FolderNotUploadable } from "../modules/files/dropped-files";
import { zipPackage, type DirectoryEntryLike, type EntryLike } from "../modules/files/package-zip";
import { ensureReadable, explainFailure, isPackageName, UnreadableFile } from "../modules/ui/unreadable-file";
import { sendWithProgress, postUpload } from "../modules/ui/upload-progress";
import { uploadInParts } from "../modules/ui/chunked-upload-client";
import { crc32, storedZip } from "../modules/import-export/stored-zip";
import { officeKindOf } from "../modules/files/office-files";
import { readPages } from "../modules/files/pages-reader";
import { pagesParts, zipOf, LETTER } from "./helpers/pages-fixture";

// A tree of FileSystemEntry look-alikes: a folder's entries come in
// batches (as readEntries gives them) until an empty one.
type Tree = { [name: string]: Uint8Array | Tree };
function dir(name: string, tree: Tree, batch = 2): DirectoryEntryLike {
  const entries: EntryLike[] = Object.entries(tree).map(([child, value]) =>
    value instanceof Uint8Array
      ? { isFile: true, isDirectory: false, name: child, file: (done: (f: File) => void) => done(new File([new Uint8Array(value)], child)) }
      : dir(child, value, batch),
  );
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let at = 0;
      return {
        readEntries(done: (e: EntryLike[]) => void) {
          const next = entries.slice(at, at + batch);
          at += next.length;
          setTimeout(() => done(next), 0);
        },
      };
    },
  };
}
// Paths below a folder: "Index/Document.iwa" → nested trees.
function treeOf(entries: Record<string, Uint8Array>) {
  const root: Tree = {};
  for (const [path, data] of Object.entries(entries)) {
    const parts = path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const child: Tree | Uint8Array = node[part] ??= {};
      if (child instanceof Uint8Array) throw new Error(`File used as directory: ${part}`);
      node = child;
    }
    node[parts.at(-1)!] = data;
  }
  return root;
}
// The entries of a ZIP: name, method, CRC and data, from the central directory.
function unzip(zip: Uint8Array) {
  const buf = Buffer.from(zip);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out: { name: string; method: number; data: Buffer; crc: number; utf8: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const local = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const raw = buf.subarray(local, local + size);
    out.push({ name, method, crc, utf8: (buf.readUInt16LE(at + 8) & 0x0800) !== 0, data: method === 8 ? inflateRawSync(raw) : Buffer.from(raw) });
    at += 46 + nameLength + extra;
  }
  return out;
}
const bytes = (text: string) => new TextEncoder().encode(text);
// A File the browser cannot read, as Chromium gives a dropped folder.
function unreadable(name: string, size = 4096) {
  const failing = () => Promise.reject(new DOMException("A requested file or directory could not be found.", "NotFoundError"));
  const file = new File([new Uint8Array(size)], name);
  Object.defineProperty(file, "arrayBuffer", { value: failing });
  Object.defineProperty(file, "slice", { value: () => ({ arrayBuffer: failing }) });
  return file;
}

test("package names: Pages, Numbers, Keynote, RTFD", () => {
  for (const name of ["Bericht.pages", "Zahlen.NUMBERS", "Vortrag.key", "Notiz.rtfd", " Brief.pages "]) assert.equal(isPackageName(name), true, name);
  for (const name of ["Bericht.pages.zip", "Fotos", "pages", "Bericht.docx", "key"]) assert.equal(isPackageName(name), false, name);
});

test("a dropped package is zipped with its paths, stored, as Name.pages.zip – what Safari uploads", async () => {
  const tree = { Index: { "Document.iwa": bytes("doc"), "Metadata.iwa": bytes("meta") }, Data: { "bild-1.png": bytes("png") }, "preview.jpg": bytes("jpg"), Metadata: {} };
  const file = await zipPackage(dir("Bericht.pages", tree));
  assert.equal(file.name, "Bericht.pages.zip");
  assert.equal(file.type, "application/zip");
  assert.equal(officeKindOf(file.name), "pages");
  const entries = unzip(new Uint8Array(await file.arrayBuffer()));
  assert.deepEqual(
    entries.map((e) => e.name),
    ["Bericht.pages/Index/Document.iwa", "Bericht.pages/Index/Metadata.iwa", "Bericht.pages/Data/bild-1.png", "Bericht.pages/preview.jpg"],
  );
  for (const e of entries) {
    assert.equal(e.method, 0, "stored");
    assert.equal(e.utf8, true);
    assert.equal(e.crc, crc32(new Uint8Array(e.data)));
  }
  assert.equal(entries[0].data.toString(), "doc");
  assert.equal(entries[2].data.toString(), "png");
});

test("the zipped package is read by the server's Pages reader like Safari's", async () => {
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5140000000049454e44ae426082", "hex");
  const { iwa, files } = pagesParts(LETTER, { pictures: { "skizze.png": PNG } });
  // A Pages 5 package: its parts in Index.zip.
  const entries = { "Index.zip": await zipOf(iwa, { compress: false }), ...files, "Metadata/Properties.plist": bytes("bplist00") };
  const zipped = await zipPackage(dir("Brief.pages", treeOf(entries), 3));
  const content = await readPages(Buffer.from(await zipped.arrayBuffer()));
  assert.deepEqual(content.blocks.slice(0, 3), [
    { type: "heading", level: 1, text: "Protokoll der Sitzung" },
    { type: "paragraph", text: "Anwesend waren alle, die eingeladen waren.", level: 0 },
    { type: "heading", level: 2, text: "Beschlüsse" },
  ]);
  assert.deepEqual(content.blocks.at(-1), { type: "image", image: "Brief.pages/Data/skizze-500.png" });
});

test("a package beyond the limits or unreadable gets a message naming it", async () => {
  const big = dir("Gross.pages", { a: new Uint8Array(10), b: new Uint8Array(10) });
  await assert.rejects(zipPackage(big, { files: 10, bytes: 15, depth: 4 }), (e: Error) => !(e instanceof UnreadableFile) && /Gross\.pages/.test(e.message) && /ZIP/.test(e.message));
  await assert.rejects(zipPackage(big, { files: 1, bytes: 1000, depth: 4 }), (e: Error) => /Gross\.pages/.test(e.message));
  const deep = dir("Tief.pages", { a: { b: { c: { "x.iwa": bytes("x") } } } });
  await assert.rejects(zipPackage(deep, { files: 10, bytes: 1000, depth: 1 }), (e: Error) => /Tief\.pages/.test(e.message));
  const broken: DirectoryEntryLike = {
    isFile: false,
    isDirectory: true,
    name: "Kaputt.pages",
    createReader: () => ({ readEntries: (_done, failed) => failed?.(new DOMException("x", "NotReadableError")) }),
  };
  await assert.rejects(zipPackage(broken), (e: Error) => e instanceof UnreadableFile && e.fileName === "Kaputt.pages");
});

test("takeDropped keeps files and folders apart, in order; resolveDropped zips packages and refuses folders", async () => {
  const note = new File([bytes("text")], "notiz.txt");
  const folderAsFile = unreadable("Fotos");
  const packageAsFile = unreadable("Bericht.pages");
  const item = (file: File, entry: DirectoryEntryLike | { isFile: true; isDirectory: false; name: string }) => ({ kind: "file", getAsFile: () => file, webkitGetAsEntry: () => entry });
  const pkg = dir("Bericht.pages", { Index: { "Document.iwa": bytes("doc") } });
  const photos = dir("Fotos", { "a.jpg": bytes("a") });
  const data = {
    files: [note, folderAsFile, packageAsFile],
    items: [
      { kind: "string", getAsFile: () => null },
      item(note, { isFile: true, isDirectory: false, name: "notiz.txt" }),
      item(folderAsFile, photos),
      item(packageAsFile, pkg),
    ],
  };
  const dropped = takeDropped(data);
  assert.equal(dropped.length, 3);
  assert.deepEqual(
    dropped.map((d) => ("file" in d ? d.file.name : `${d.folder.name}/`)),
    ["notiz.txt", "Fotos/", "Bericht.pages/"],
  );
  const { files, errors } = await resolveDropped(dropped);
  assert.deepEqual(
    files.map((f) => f.name),
    ["notiz.txt", "Bericht.pages.zip"],
  );
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof FolderNotUploadable);
  assert.match(errors[0].message, /„Fotos“ ist ein Ordner/);
  // No items (or not one per file), no entries: the files as they are.
  assert.deepEqual(takeDropped({ files: [note] }), [{ file: note }]);
  assert.deepEqual(takeDropped(null), []);
  // A browser whose getAsEntry throws: the file.
  assert.deepEqual(takeDropped({ files: [note], items: [{ kind: "file", getAsFile: () => note, webkitGetAsEntry: () => { throw new Error("no"); } }] }), [{ file: note }]);
});

test("a file that cannot be read is named, never a lost connection", async () => {
  await ensureReadable(new File([bytes("ok")], "ok.txt"));
  await ensureReadable(new File([], "leer.txt"));
  await assert.rejects(ensureReadable(unreadable("Fotos")), (e: Error) => e instanceof UnreadableFile && /„Fotos“ lässt sich nicht lesen/.test(e.message));
  // A package handed over as a file (pasted, picked): how to upload it.
  await assert.rejects(ensureReadable(unreadable("Bericht.pages")), (e: Error) => /„Bericht\.pages“ ist ein Paket/.test(e.message));
  const offline = new TypeError("Failed to fetch");
  assert.equal(await explainFailure(offline, new File([bytes("ok")], "ok.txt")), offline);
  assert.equal(await explainFailure(offline, null), offline);
  assert.ok((await explainFailure(offline, unreadable("x.pages"))) instanceof UnreadableFile);
});

test("uploads: an unreadable file fails as UnreadableFile – with progress, without, in parts", async () => {
  // XMLHttpRequest fails as without a connection (what Chromium does).
  class RequestEvents extends EventTarget implements XMLHttpRequestEventTarget {
    onabort = null;
    onerror: XMLHttpRequest["onerror"] = null;
    onload = null;
    onprogress: XMLHttpRequest["onprogress"] = null;
    ontimeout = null;
    onloadstart = null;
    onloadend = null;
  }
  class Failing extends RequestEvents implements XMLHttpRequest {
    static readonly UNSENT = 0;
    static readonly OPENED = 1;
    static readonly HEADERS_RECEIVED = 2;
    static readonly LOADING = 3;
    static readonly DONE = 4;
    readonly UNSENT = Failing.UNSENT;
    readonly OPENED = Failing.OPENED;
    readonly HEADERS_RECEIVED = Failing.HEADERS_RECEIVED;
    readonly LOADING = Failing.LOADING;
    readonly DONE = Failing.DONE;
    upload = new RequestEvents();
    onreadystatechange = null;
    readyState = 0;
    response = null;
    responseText = "";
    responseType: XMLHttpRequestResponseType = "";
    responseURL = "";
    responseXML = null;
    status = 0;
    statusText = "";
    timeout = 0;
    withCredentials = false;
    getAllResponseHeaders() { return ""; }
    getResponseHeader() { return null; }
    overrideMimeType() {}
    open() {}
    setRequestHeader() {}
    send() {
      setTimeout(() => this.onerror?.(Object.assign(new Event("error"), { loaded: 0, total: 0, lengthComputable: false })), 0);
    }
    abort() {}
  }
  const form = new FormData();
  form.set("pageId", "p1");
  form.set("file", unreadable("Bericht.pages"));
  const sent = sendWithProgress("/api/upload", form, { Request: Failing });
  await assert.rejects(sent.done, (e: Error) => e instanceof UnreadableFile && e.fileName === "Bericht.pages");
  // A readable file and no connection: still the TypeError.
  const fine = new FormData();
  fine.set("file", new File([bytes("ok")], "ok.txt"));
  await assert.rejects(sendWithProgress("/api/upload", fine, { Request: Failing }).done, TypeError);

  await assert.rejects(postUpload(form), (e: Error) => e instanceof UnreadableFile);
  await assert.rejects(postUpload(fine), TypeError);
  let calls = 0;
  await assert.rejects(
    uploadInParts(unreadable("Gross.pages", 100), { purpose: "upload", fields: {}, storage: null, fetch: async () => (calls++, new Response("{}")) }),
    (e: Error) => e instanceof UnreadableFile,
  );
  assert.equal(calls, 0, "nothing sent");
});

test("storedZip without paths still flattens names (the GoodNotes import)", () => {
  const names = unzip(storedZip([{ name: "a/b.pdf", data: bytes("1") }, { name: "c/b.pdf", data: bytes("2") }, { name: "../x.pdf", data: bytes("3") }])).map((e) => e.name);
  assert.deepEqual(names, ["b.pdf", "b (2).pdf", "x.pdf"]);
});
