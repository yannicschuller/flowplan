import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type Request, type Route } from "@playwright/test";

// One rule for every editor: what the interface showed as saved is on the
// server afterwards; anything else stays on the device and is sent later, or
// the person was warned where they see it. The disturbances below are the
// same for all of them (dataLossTests); an editor (data-loss-*.spec.ts) says
// how it is opened, written in and read. The two tables are complete by
// type: an editor without an answer to one of them does not compile.

export const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const AFTER = 60_000; // The queues send again after 10 to 30 s.
// The text between the tags, for comparing.
export const betweenTags = (markup: string) =>
  markup
    .split("<")
    .map((part) => part.slice(part.indexOf(">") + 1))
    .join("");

// How somebody ends what they type: `done` leaves the field (Enter, a click
// elsewhere), `open` is still in it.
export type Typed = "done" | "open";
// The server's side, asked by somebody else in a browser of their own.
export type Server = { browser: Browser; context: BrowserContext; request: APIRequestContext; command: (data: Record<string, unknown>) => Promise<{ id: string } & Record<string, unknown>>; boot: { workspace: { id: string }; spaces: { id: string }[] } };
export type Editor = {
  // Which requests carry a change to the server.
  isSave: (request: Request) => boolean;
  // Opens it and waits until one can write.
  open: (page: Page) => Promise<unknown>;
  type: (page: Page, text: string, typed: Typed) => Promise<unknown>;
  // Written here, whether or not it is on the server.
  shows: (page: Page, text: string) => Promise<unknown>;
  // Says that something waits: never "Gespeichert" alone.
  waiting: (page: Page) => Promise<unknown>;
  saved: (page: Page) => Promise<unknown>;
  // On the server, once, seen with other eyes than the page under test.
  arrived: (text: string, timeout: number) => Promise<unknown>;
  // Changes that cannot get out when the tab closes: `kept` on this device
  // and sent with the next visit, or the browser `asks` before it closes.
  unsent: "kept" | "asks";
  // Two people change the same thing at the same time.
  together: (page: Page, other: Page) => Promise<unknown>;
  // Held on this device (or on the server already), where that takes the
  // editor a moment.
  held?: (page: Page) => Promise<unknown>;
  // Another version takes its place while a change could not be sent; `back`
  // gives the line back.
  replaced: (page: Page, text: string, back: () => Promise<unknown>) => Promise<unknown>;
};
type Test = { page: Page; context: BrowserContext; browser: Browser; server: Server; editor: Editor };

export async function signIn(request: APIRequestContext) {
  const response = await request.post(`${origin}/api/auth/demo`, { headers: { origin } });
  expect(response.ok(), await response.text()).toBe(true);
}
async function serverOf(browser: Browser): Promise<Server> {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  await signIn(context.request);
  const command: Server["command"] = async (data) => {
    const response = await context.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { browser, context, request: context.request, command, boot: await (await context.request.get("/api/bootstrap")).json() };
}

// Every question before a page goes, answered with "leave".
export function questions(page: Page) {
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept().catch(() => {});
  });
  return asked;
}
// What happens to the changes on their way: `lose` them (no line), `hold`
// them (a line so slow that nothing arrives), or whatever `answer` does.
export async function saves(context: BrowserContext, editor: Editor, act: "lose" | "hold" | ((route: Route) => Promise<unknown>)) {
  let count = 0;
  const handler = async (route: Route) => {
    if (!editor.isSave(route.request())) return await route.fallback();
    count++;
    if (act === "hold") return;
    if (act === "lose") return await route.abort().catch(() => {});
    await act(route);
  };
  await context.route("**/api/**", handler);
  return {
    tried: (times = 1) => expect.poll(() => count, { timeout: 30_000, message: "a save on its way" }).toBeGreaterThanOrEqual(times),
    back: () => context.unroute("**/api/**", handler),
  };
}
// Everything the page says from now on, also what is gone again at once.
export async function words(page: Page) {
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    new MutationObserver((changes) => {
      for (const { addedNodes, target } of changes) for (const node of addedNodes.length ? addedNodes : [target]) said.push(node.textContent || "");
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said.join("\n"));
}
// Noted on this device – or shown as saved: a slow start of the test may
// leave time for the save itself, which takes the note away again.
export const keptOrSaved = (page: Page, saved: Locator) =>
  expect.poll(async () => (await saved.count()) > 0 || (await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("flowplan:unsent:")))), { timeout: 20_000 }).toBe(true);
// Two people wrote the same text at once and `stayed` is there now: the other
// one is told, with their own text to copy, and nobody else.
export async function toldOverwritten(stayed: string, people: [Page, string][]) {
  const told = (page: Page) => page.locator(".toast", { hasText: "Jemand hat gleichzeitig denselben Text geändert" });
  for (const [page, text] of people) {
    if (stayed.includes(text)) continue;
    await expect(told(page)).toContainText(text, { timeout: 20_000 });
    await expect(told(page).getByRole("button", { name: "Kopieren" })).toBeVisible();
  }
  for (const [page, text] of people) if (stayed.includes(text)) await expect(told(page)).toHaveCount(0);
}

// The tab's ✕: the page may ask first.
export async function closeTab(page: Page) {
  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await closed;
}
// The app goes to the background and is ended there, without a word: what a
// phone does.
export async function toBackground(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  });
  await page.close();
}

const DISTURBANCES = {
  "the network goes while typing and comes back": async ({ page, context, editor }: Test) => {
    await editor.open(page);
    await context.setOffline(true);
    await editor.type(page, "Unterwegs", "done");
    await editor.shows(page, "Unterwegs");
    await editor.waiting(page);
    await context.setOffline(false);
    await editor.arrived("Unterwegs", AFTER);
    await editor.saved(page);
    await editor.shows(page, "Unterwegs");
  },
  "the tab is closed right after typing": async ({ page, context, editor }: Test) => {
    questions(page);
    await editor.open(page);
    await editor.type(page, "Zugemacht", "open");
    await closeTab(page);
    await editor.open(await context.newPage());
    await editor.arrived("Zugemacht", AFTER);
  },
  "the tab is closed while the save is on its way": async ({ page, context, editor }: Test) => {
    const asked = questions(page);
    await editor.open(page);
    const line = await saves(context, editor, "hold");
    await editor.type(page, "Langsam", "done");
    await line.tried();
    await closeTab(page);
    await line.back();
    if (editor.unsent === "asks") return expect(asked).toContain("beforeunload");
    await editor.open(await context.newPage());
    await editor.arrived("Langsam", AFTER);
  },
  "the browser is ended right after typing": async ({ editor }: Test) => {
    // A profile on disk: the device keeps its storage.
    const profile = mkdtempSync(join(tmpdir(), "flowplan-data-loss-"));
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
    const start = async () => {
      const context = await chromium.launchPersistentContext(profile, { baseURL: origin, locale: "de-DE", viewport: { width: 1440, height: 1000 }, headless: true, ...(executablePath ? { executablePath } : {}) });
      await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
      await signIn(context.request);
      return context;
    };
    let context = await start();
    try {
      const page = await context.newPage();
      questions(page);
      await editor.open(page);
      await editor.type(page, "Beendet", "done");
      await editor.shows(page, "Beendet");
      await editor.held?.(page);
      await context.close();
      context = await start();
      await editor.open(await context.newPage());
      await editor.arrived("Beendet", AFTER);
    } finally {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
    }
  },
  "a reload right after typing": async ({ page, editor }: Test) => {
    questions(page);
    await editor.open(page);
    await editor.type(page, "Neu geladen", "open");
    await page.reload();
    await editor.open(page);
    await editor.arrived("Neu geladen", AFTER);
    await editor.shows(page, "Neu geladen");
  },
  "the server restarts": async ({ page, context, editor }: Test) => {
    await editor.open(page);
    for (const [text, status, contentType, body] of [
      ["Erster Neustart", 404, "text/plain; charset=utf-8", "404 page not found\n"],
      ["Zweiter Neustart", 502, "text/html", "<html><body>502 Bad Gateway</body></html>"],
    ] as const) {
      let refused = 0;
      const proxy = async (route: Route) => {
        if (editor.isSave(route.request())) refused++;
        await route.fulfill({ status, contentType, body });
      };
      await context.route("**/api/**", proxy);
      await editor.type(page, text, "done");
      await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThan(0);
      await editor.shows(page, text);
      await context.unroute("**/api/**", proxy);
      await editor.arrived(text, AFTER);
      await editor.saved(page);
    }
  },
  "the answer to a save is lost": async ({ page, context, editor }: Test) => {
    await editor.open(page);
    const said = await words(page);
    let lost = 0;
    const line = await saves(context, editor, async (route) => {
      // The server has it, this window never hears of it.
      if (lost++) return await route.fallback();
      await route.fetch();
      await route.abort();
    });
    await editor.type(page, "Einmal", "done");
    // Sent again, there once, and nothing says it was thrown away.
    await line.tried(2);
    await editor.arrived("Einmal", AFTER);
    await editor.saved(page);
    await editor.shows(page, "Einmal");
    expect(await said()).not.toMatch(/verworfen|nicht gesendet werden/);
    await line.back();
  },
  "two people change the same thing at the same time": async ({ page, server, editor }: Test) => {
    const other = await server.context.newPage();
    await Promise.all([editor.open(page), editor.open(other)]);
    await editor.together(page, other);
  },
  "another version takes its place while a change is not sent": async ({ page, context, editor }: Test) => {
    await editor.open(page);
    const line = await saves(context, editor, "lose");
    await editor.type(page, "Vor der Wiederherstellung", "done");
    await line.tried();
    await editor.replaced(page, "Vor der Wiederherstellung", line.back);
  },
} satisfies Record<string, (t: Test) => Promise<unknown>>;
export type Disturbance = keyof typeof DISTURBANCES;

// Every disturbance for one editor. `make` creates a fresh page or file for
// each test.
export function dataLossTests(name: string, make: (server: Server) => Promise<Editor>) {
  for (const [disturbance, run] of Object.entries(DISTURBANCES))
    test(`${name}: ${disturbance}`, async ({ page, context, browser }, info) => {
      test.skip(info.project.name !== "desktop", "The saving is the same on phones; what differs there is a test of its own.");
      test.setTimeout(180_000);
      await signIn(page.request);
      const server = await serverOf(browser);
      try {
        await run({ page, context, browser, server, editor: await make(server) });
      } finally {
        await context.unrouteAll({ behavior: "ignoreErrors" });
        await server.context.close();
      }
    });
}
// A test of its own with the same start.
export function withEditor(name: string, project: "desktop" | "mobile", make: (server: Server) => Promise<Editor>, run: (t: Test) => Promise<unknown>) {
  test(name, async ({ page, context, browser }, info) => {
    test.skip(info.project.name !== project, `For ${project}.`);
    test.setTimeout(180_000);
    await signIn(page.request);
    const server = await serverOf(browser);
    try {
      await run({ page, context, browser, server, editor: await make(server) });
    } finally {
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await server.context.close();
    }
  });
}
export const createPage = (server: Server, kind: string, title: string, more: Record<string, unknown> = {}) =>
  server.command({ action: "page.create", workspaceId: server.boot.workspace.id, spaceId: server.boot.spaces[0].id, kind, title: `${title} ${Date.now()}`, ...more });
export const commandSaves = (...actions: string[]) => (request: Request) =>
  request.url().endsWith("/api/command") && actions.some((action) => (request.postData() || "").includes(`"${action}"`));
// Opened anew also when the address is the same one.
export async function goTo(page: Page, hash: string) {
  if (!page.url().endsWith(`/${hash}`)) await page.goto(`/${hash}`);
}
