// What differs between the browsers the specs run in: Chromium (browser.yml),
// WebKit and Firefox (other-browsers.yml).
import type { Page } from "@playwright/test";

type Point = { x: number; y: number };
const engine = (page: Page) => page.context().browser()!.browserType().name() as "chromium" | "webkit" | "firefox";

// Playwright's WebKit names itself a Mac in the user agent on every system,
// while "ControlOrMeta" is Control on Linux. The app reads the user agent
// (lib/device-os.ts) and expects ⌘ there, as in Safari.
export const appMod = (page: Page) => (engine(page) === "webkit" ? "Meta" : "ControlOrMeta");

// The text editor (Tiptap) goes by navigator.platform ("Linux …" there), so
// Control stays right, except on a Mac with a touch screen: that is an iPad
// to it, with ⌘.
export const editorMod = async (page: Page) =>
  engine(page) === "webkit" && (await page.evaluate(() => "ontouchend" in document)) ? "Meta" : "ControlOrMeta";
