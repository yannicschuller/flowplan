import type { Locator, Page } from "@playwright/test";
import type { SceneContext } from "./types";

// What the scenes of scenes.ts and scenes/*.ts share: the ways to dialogs,
// menus and buttons, waiting until a page has loaded, a chat channel, the
// items of a whiteboard.

export const dialog = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name, exact: typeof name === "string" });
export const waitDialog = (page: Page, name: string | RegExp) => dialog(page, name).first().waitFor();
// An open record; the dialog carries the record's title.
export const RECORD = /^Record “/;
export const menu = (page: Page) => page.getByRole("menu").last();
// An entry of a context menu with a second level (beside it, a level of the sheet on phones).
export const secondLevel = (page: Page, name = "More") => page.getByRole("menuitem", { name: new RegExp(`^${name}( …)?$`) }).click();
export const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: typeof name === "string" });
export const editor = (page: Page) => page.getByLabel("Document content", { exact: true });
// Until no part of the page is still loading – no "Opening document …" or
// "Opening whiteboard …" (the skeleton) left on screen.
export async function loaded(page: Page) {
  await page.waitForFunction(() => !document.querySelector(".page-skeleton"), undefined, { timeout: 20_000 });
}
// A document's editor, ready.
export async function documentReady(page: Page) {
  await editor(page).waitFor({ timeout: 20_000 });
  await loaded(page);
}

// A chat channel by its name, with what belongs in it: the first scene or
// variant that asks makes it, the others wait for that one instead of
// making it a second time.
const channelsMade = new Map<string, Promise<{ id: string }>>();
export async function chatChannel(ctx: SceneContext, name: string, topic?: string, fill?: (id: string) => Promise<unknown>) {
  await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
  const known = channelsMade.get(name);
  if (known) return known;
  const make = async () => {
    const { channels } = (await (await ctx.api.get(`/api/chat/channels?workspace=${ctx.ids.workspaceId}`)).json()) as { channels: { id: string; name: string | null }[] };
    const there = channels.find((c) => c.name === name);
    if (there) return { id: there.id };
    const { id } = (await ctx.command({ action: "chat.channel.create", spaceId: ctx.ids.spaceId, name, topic })) as { id: string };
    await fill?.(id);
    return { id };
  };
  const made = make();
  channelsMade.set(name, made);
  return made;
}

// Elements put on a whiteboard.
export async function boardItems(ctx: SceneContext, id: string, items: Record<string, Record<string, unknown>>) {
  const Y = await import("yjs");
  const data = await (await ctx.api.get(`/api/pages/${id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  for (const [key, props] of Object.entries(items)) doc.getMap("items").set(key, new Y.Map<unknown>(Object.entries(props)));
  await ctx.command({ action: "whiteboard.sync", pageId: id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
}
