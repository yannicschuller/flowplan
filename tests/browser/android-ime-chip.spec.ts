import { test, expect, type CDPSession, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { docChange } from "./frame-signals";

// #916: typing with Gboard right after a page chip repeated the chip's
// title in the text ("GlossaryGlossaryGlossary…"). Android's keyboards read
// the text before the caret from the browser – in Chrome that includes the
// text of an uneditable chip – and take the word there for the one being
// typed: they make it their composition (setComposingRegion) and rewrite it
// with every key. Here the keyboard is simulated through the Chrome DevTools
// protocol: the word before the caret, as the page's text reads, becomes the
// composition (Input.imeSetComposition with a replacement range), then the
// letters follow and the word is committed. With the guards around the chip
// (modules/document-model/ime-guard.ts) there is no word before the caret, and only the typed
// word lands in the text. Backspace from the keyboard (key code 229, the
// browser deleting) takes the chip and then the line's own text, never the
// line below.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const android =
  "Mozilla/5.0 (Linux; Android 15; 24072PX77G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 FlowplanMobile/1.0";
test.use({ userAgent: android });

// Gboard as far as the protocol can play it.
function gboard(page: Page, cdp: CDPSession) {
  const key = (type: "rawKeyDown" | "keyUp", commands?: string[]) =>
    cdp.send("Input.dispatchKeyEvent", { type, key: "Unidentified", code: "", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229, ...(!!commands && { commands }) });
  return {
    // The keyboard's word at the caret: the letters right before it in the
    // editor's text (offsets as the browser counts them for the keyboard).
    wordBeforeCaret: () =>
      page.evaluate(() => {
        const sel = getSelection()!;
        const at = sel.focusNode!;
        const root = (at instanceof Element ? at : at.parentElement)!.closest(".ProseMirror")!;
        const range = document.createRange();
        range.setStart(root, 0);
        range.setEnd(sel.focusNode!, sel.focusOffset);
        const text = range.toString();
        const word = /[\p{L}\p{N}]+$/u.exec(text)?.[0] ?? "";
        return { word, end: text.length };
      }),
    // A word typed letter by letter into the composition, then committed.
    type: async (letters: string) => {
      const before = await gboard(page, cdp).wordBeforeCaret();
      let composed = before.word;
      let first = true;
      for (const letter of letters) {
        composed += letter;
        const changed = await docChange(page);
        await key("rawKeyDown");
        await cdp.send("Input.imeSetComposition", {
          text: composed,
          selectionStart: composed.length,
          selectionEnd: composed.length,
          ...(first && !!before.word && { replacementStart: before.end - before.word.length, replacementEnd: before.end }),
        });
        await key("keyUp");
        first = false;
        await changed();
      }
      await cdp.send("Input.insertText", { text: composed });
      await page.waitForTimeout(150);
      return before.word;
    },
    // Backspace on the on-screen keyboard: key code 229, the browser deletes.
    backspace: async () => {
      await key("rawKeyDown", ["deleteBackward"]);
      await key("keyUp");
      await page.waitForTimeout(200);
    },
  };
}

test("Gboard after a page chip types the word once; Backspace stays in the line", async ({ page, context }, info) => {
  test.skip(info.project.name !== "mobile", "Android keyboards: the mobile project");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await context.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) => {
    const created = await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
    });
    expect(created.ok(), await created.text()).toBe(true);
    return createdResult(await created.json()).id;
  };
  const glossary = await create("Glossary");
  const host = await create(`Tagebuch ${Date.now()}`);
  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await editor.click();
  // "fill up [Glossary]" and a line below, the caret right after the chip.
  await editor.evaluate((root, href) => {
    const data = new DataTransfer();
    data.setData("text/html", `<p>fill up <a href="${href}">Glossary</a></p><p>next line</p>`);
    data.setData("text/plain", "fill up Glossary\nnext line");
    root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, `/#page=${glossary}`);
  const chip = editor.locator("a[data-page-link]");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText("Glossary");
  await chip.evaluate((el) => {
    const range = document.createRange();
    range.setStartAfter(el);
    range.collapse(true);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.waitForTimeout(100);
  // The line's text outside the chip (without the zero-width guards).
  const lineText = (index: number) =>
    editor
      .locator("p")
      .nth(index)
      .evaluate((p) => {
        const copy = p.cloneNode(true);
        if (!(copy instanceof Element)) throw new Error("Missing paragraph clone");
        copy.querySelectorAll("a[data-page-link]").forEach((a) => a.replaceWith("[chip]"));
        return (copy.textContent || "").replace(/​/g, "");
      });

  const keyboard = gboard(page, await context.newCDPSession(page));
  // No word of the chip's before the caret: the keyboard starts a new one.
  expect((await keyboard.wordBeforeCaret()).word).toBe("");
  await keyboard.type("xyz");
  await expect.poll(() => lineText(0)).toBe("fill up [chip]xyz");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText("Glossary");
  expect(await lineText(1)).toBe("next line");

  // Backspace from the keyboard: the word, then the chip – the line below
  // stays as it is.
  for (let i = 0; i < 3; i++) await keyboard.backspace();
  await expect.poll(() => lineText(0)).toBe("fill up [chip]");
  await keyboard.backspace();
  await expect(chip).toHaveCount(0);
  await expect.poll(() => lineText(0)).toBe("fill up ");
  await keyboard.backspace();
  await expect.poll(() => lineText(0)).toBe("fill up");
  expect(await lineText(1)).toBe("next line");
  await expect(editor.locator("p")).toHaveCount(2);
  expect(errors).toEqual([]);
});
