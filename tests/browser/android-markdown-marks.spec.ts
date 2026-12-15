import { test, expect, type CDPSession, type Page } from "@playwright/test";
import { docChange } from "./frame-signals";

// #918: the Markdown shortcuts for inline formatting with Gboard. The
// closing delimiter often arrives together with the next character ("`,",
// "* ") or at the end of a composition, and the line stayed literal; and
// after a shortcut the keyboard took the word before the caret back into
// its composition, the stored marks were lost and everything typed on was
// formatted too. The keyboard is simulated through the Chrome DevTools
// protocol as in android-ime-chip.spec.ts: words composed letter by letter
// and committed, delimiters and punctuation committed on their own or
// together, the word before the caret taken back into the composition
// (Input.imeSetComposition with a replacement range).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const android =
  "Mozilla/5.0 (Linux; Android 15; 24072PX77G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 FlowplanMobile/1.0";
test.use({ userAgent: android });

function gboard(page: Page, cdp: CDPSession) {
  const key = (type: "rawKeyDown" | "keyUp") =>
    cdp.send("Input.dispatchKeyEvent", { type, key: "Unidentified", code: "", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  return {
    // Text the keyboard commits at once (a delimiter, punctuation, a space).
    commit: async (text: string) => {
      await key("rawKeyDown");
      await cdp.send("Input.insertText", { text });
      await key("keyUp");
      await page.waitForTimeout(60);
    },
    // A word composed letter by letter, then committed.
    compose: async (word: string) => {
      let composed = "";
      for (const letter of word) {
        composed += letter;
        const changed = await docChange(page);
        await key("rawKeyDown");
        await cdp.send("Input.imeSetComposition", { text: composed, selectionStart: composed.length, selectionEnd: composed.length });
        await key("keyUp");
        await changed();
      }
      await cdp.send("Input.insertText", { text: composed });
      await page.waitForTimeout(80);
    },
    // The word before the caret taken back into the composition, then
    // committed with what follows it.
    // The replacement range counts in the editable's plain text as the
    // browser hands it to the keyboard – with the line breaks between
    // paragraphs, which Range.toString() leaves out (one range for the
    // whole editor put it 2 characters early per line above). The
    // selection's text has them; the caret is put back at once.
    recapture: async (after: string) => {
      const at = await page.evaluate(() => {
        const sel = getSelection()!;
        const node = sel.focusNode!;
        const offset = sel.focusOffset;
        const root = (node instanceof Element ? node : node.parentElement)!.closest(".ProseMirror")!;
        sel.setBaseAndExtent(root, 0, node, offset);
        const text = sel.toString();
        sel.collapse(node, offset);
        const word = /[\p{L}\p{N}]+$/u.exec(text)?.[0] ?? "";
        return { word, end: text.length };
      });
      await cdp.send("Input.imeSetComposition", {
        text: at.word,
        selectionStart: at.word.length,
        selectionEnd: at.word.length,
        replacementStart: at.end - at.word.length,
        replacementEnd: at.end,
      });
      await page.waitForTimeout(50);
      await cdp.send("Input.insertText", { text: at.word + after });
      await page.waitForTimeout(80);
    },
  };
}

test("Markdown shortcuts from Gboard format the text and end after the closing delimiter", async ({ page, context }, info) => {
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
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Markdown ${Date.now()}`, kind: "document" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto(`/#page=${(await created.json()).id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await editor.click();
  const { commit, compose, recapture } = gboard(page, await context.newCDPSession(page));
  // A line's HTML without attributes and zero-width spaces.
  const line = (index: number) => ({
    innerHTML: () =>
      editor
        .locator("p")
        .nth(index)
        .evaluate((p) => p.innerHTML.replace(/\s[\w:-]+="[^"]*"/g, "").replace(/​/g, "")),
  });
  const next = async () => {
    await page.keyboard.press("Enter");
    await page.waitForTimeout(80);
  };

  // "**damn** more": the closing "*" committed together with the space.
  await commit("*");
  await commit("*");
  await compose("damn");
  await commit("*");
  await commit("* ");
  await compose("more");
  await expect.poll(() => line(0).innerHTML()).toBe("<strong>damn</strong> more");
  await next();

  // "said `in tone`, said": the closing backtick with the comma.
  await compose("said");
  await commit(" ");
  await commit("`");
  await compose("in");
  await commit(" ");
  await compose("tone");
  await commit("`,");
  await commit(" ");
  await compose("said");
  await expect.poll(() => line(1).innerHTML()).toBe("said <code>in tone</code>, said");
  await next();

  // The backtick on its own; then the keyboard takes "tone" back into its
  // composition and commits it with the comma: the comma and what follows
  // stay outside the code.
  await compose("said");
  await commit(" ");
  await commit("`");
  await compose("in");
  await commit(" ");
  await compose("tone");
  await commit("`");
  await expect.poll(() => line(2).innerHTML()).toBe("said <code>in tone</code>");
  await recapture(",");
  await commit(" ");
  await compose("said");
  await expect.poll(() => line(2).innerHTML()).toBe("said <code>in tone</code>, said");
  await next();

  // Delimiters inside the composed words ("_style", "game_"), and a
  // composition that ends with the delimiter and a comma.
  await compose("_style");
  await commit(" ");
  await compose("game_");
  await commit(" ");
  await compose("x");
  await expect.poll(() => line(3).innerHTML()).toBe("<em>style game</em> x");
  await next();
  await commit("`");
  await compose("in");
  await commit(" ");
  await compose("tone`, ");
  await compose("x");
  await expect.poll(() => line(4).innerHTML()).toBe("<code>in tone</code>, x");
  expect(errors).toEqual([]);
});
