import type { Locator, Page, Route } from "@playwright/test";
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
// An entry of the open menu or sheet, wherever it is: rarer ones are one
// level down, under "More" – a level of the sheet, or a submenu. That one is
// opened with the keys: the pointer may lie where the menu opened, and its
// entry would take the focus back.
export async function menuEntry(page: Page, name: string) {
  const open = page.locator('[role="menu"], .phone-action-sheet');
  await open.last().waitFor();
  const entry = open.getByRole("menuitem", { name, exact: true }).or(open.getByRole("button", { name, exact: true }));
  const sub = open.getByRole("menuitem", { name: "More", exact: true });
  if (!(await entry.count())) {
    if (await sub.count()) {
      await page.mouse.move(0, 0);
      await sub.focus();
      await page.keyboard.press("ArrowRight");
    } else await open.getByText("More …", { exact: true }).click();
  }
  await entry.last().click();
}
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

// The workspace's answer to /api/bootstrap for a scene that changes it: whole
// and with its page list, not only what changed in it (lib/page-list.ts).
export async function wholeBootstrap(route: Route) {
  const { "if-none-match": _tag, "x-flowplan-pages-since": _since, ...headers } = route.request().headers();
  return await route.fetch({ url: route.request().url().replace("&pages=slim", ""), headers });
}
