import { inflateRawSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import { zipEntries } from "../../modules/office/office-doc-losses";
import { betweenTags, createPage, goTo, origin, type Editor, type Server, type Typed } from "./data-loss";

// What the three office editors share (modules/office/ui/office-screen.tsx):
// a file in a folder of its own, its saving state, a new version from
// outside.
const FILES = {
  document: ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  sheet: ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  slides: ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
} as const;
type Parts = {
  ready: (page: Page) => Promise<unknown>;
  type: (page: Page, text: string, typed: Typed) => Promise<unknown>;
  shows: (page: Page, text: string) => Promise<unknown>;
  together: (page: Page, other: Page) => Promise<unknown>;
};
// Everything written in an office file, as one text.
function words(file: Buffer) {
  return zipEntries(file)
    .filter((e) => /\.xml$/.test(e.name))
    .map((e) => {
      const from = e.at + 30 + file.readUInt16LE(e.at + 26) + file.readUInt16LE(e.at + 28),
        data = file.subarray(from, from + e.size);
      return betweenTags((e.packed ? inflateRawSync(data) : data).toString("utf8"));
    })
    .join("\n");
}
export const officeEditor = (kind: keyof typeof FILES, parts: Parts) => async (server: Server): Promise<Editor> => {
  await server.command({ action: "admin.settings", settings: { officeServerUrl: "" } });
  const folder = await createPage(server, "folder", "Verlust Office", { parentId: null });
  const made = await server.request.post("/api/office/new", { headers: { origin }, data: { pageId: folder.id, kind, name: "Datei" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  const [extension, mimeType] = FILES[kind];
  // Another file with the same content: the ZIP's comment makes it one (the
  // same bytes would be no new version).
  const blank = Buffer.concat([await (await server.request.get(`/api/files/${id}`)).body(), Buffer.from("x")]);
  blank.writeUInt16LE(1, blank.length - 3);
  const state = (page: Page) => page.locator(".office-state");
  const open = async (page: Page) => {
    await goTo(page, `#office/${id}`);
    await parts.ready(page);
  };
  let reader: Page | undefined;
  return {
    // The leaving message (/leave) carries what waits, too.
    isSave: (request) => /\/api\/office\/files\/[^/]+\/(push|leave)\?/.test(request.url()),
    open,
    type: parts.type,
    shows: parts.shows,
    waiting: (page) => expect(state(page)).toContainText("Offline – Änderungen warten", { timeout: 20_000 }),
    saved: (page) => expect(state(page)).toContainText("Gespeichert", { timeout: 40_000 }),
    arrived: async (text, timeout) => {
      if (!reader) await open((reader = await server.context.newPage()));
      await expect(async () => parts.shows(reader!, text)).toPass({ timeout });
    },
    // Nothing of an office file is kept on the device: the browser asks.
    unsent: "asks",
    together: parts.together,
    replaced: async (page, text, back) => {
      const upload = await server.request.post("/api/upload", { headers: { origin }, multipart: { purpose: "version", fileId: id, file: { name: `Datei.${extension}`, mimeType, buffer: blank } } });
      expect(upload.ok(), await upload.text()).toBe(true);
      await expect(page.locator(".office-note[role=alert]")).toContainText("Deine steht jetzt unter ihren Versionen", { timeout: 30_000 });
      await back();
      const { versions } = (await (await server.request.get(`/api/files/${id}/versions`)).json()) as { versions: { url: string; id: string | null }[] };
      const texts = await Promise.all(versions.filter((v) => v.id).map(async (v) => words(await (await server.request.get(v.url)).body())));
      expect(texts.some((all) => all.includes(text)), `${versions.length} versions`).toBe(true);
    },
  };
};
