import { expect, type Locator, type Page } from "@playwright/test";
import { DEFAULT_HIDDEN, DEFAULT_TOOLBAR_ORDER } from "../../lib/toolbar-layout";

const onPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// On a phone the formatting bar shows only while one writes: the caret goes
// into the text, where it was. Elsewhere nothing happens.
export async function startWriting(page: Page, scope: Page | Locator = page) {
  if (!onPhone(page)) return;
  const text = scope.getByLabel("Dokumentinhalt", { exact: true }).first();
  await expect(text).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  await text.focus();
  await expect(scope.getByRole("toolbar", { name: "Textformatierung" })).toBeVisible();
}

// A press as the device does it: with a finger on a phone, with the mouse
// elsewhere. While a field has the focus, a sheet on a phone keeps room for
// "Tastatur ausblenden"; the press takes the focus, the room goes and the sheet
// moves by 56 px. A finger's press, release and click come in one go, before
// that. With click() a busy machine draws the move in between, and the release
// falls beside the button (#1249).
export async function press(target: Locator) {
  await (onPhone(target.page()) ? target.tap() : target.click());
}

// A menu or dialog that slides in as a sheet on a phone, once it has arrived:
// pressed on its way, the press and its release can fall on two entries, which
// chooses none of them. (Two still frames do not say that it stands: a busy
// machine draws none for a while.) Not the animations without an end: a
// loading shimmer, a fade that follows the scrolling.
export async function arrived(sheet: Locator) {
  await sheet.waitFor();
  await sheet.evaluate((el) =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => {
          const moved = (a.effect as KeyframeEffect | null)?.target;
          return moved && (moved.contains(el) || el.contains(moved)) && Number.isFinite(a.effect!.getComputedTiming().endTime);
        })
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  return sheet;
}

// A bar of one's own is not shortened on a phone: every button is on it, as
// on a computer (only "Autoren anzeigen" is hidden, so it is not the
// default). `null` goes back to the default.
export async function wholeBar(page: Page, on: boolean) {
  if (!onPhone(page)) return;
  await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "profile.toolbarLayout", toolbarLayout: on ? { order: DEFAULT_TOOLBAR_ORDER, hidden: [...DEFAULT_HIDDEN, "authors"] } : null },
  });
}
