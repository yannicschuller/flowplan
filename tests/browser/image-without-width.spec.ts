import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A document whose stored picture has no width (imports, the API, older
// documents) opens like any other.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const landscape = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));

test("a document with a stored picture without a width opens", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Ohne Breite ${info.project.name}` });
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc.id, file: { name: "landschaft.jpg", mimeType: "image/jpeg", buffer: landscape } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const file = (await upload.json()) as { url: string };
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(`<p>Oben</p><img src="${file.url}"><p>Unten</p>`)).toString("base64") });
  // Where the tab is busy when it hangs (temporary diagnosis).
  const cdp = info.project.name === "desktop" ? await page.context().newCDPSession(page) : null;
  await cdp?.send("Debugger.enable");
  if (cdp)
    await page.addInitScript(() => {
      const w = window as unknown as { __mut: string[]; __trans: number };
      w.__mut = [];
      const Real = window.MutationObserver;
      const describe = (n: Node | null) => {
        const el = n as Element | null;
        if (!el || !el.tagName) return n?.nodeName || "-";
        return `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ").join(".") : ""}${el.getAttribute?.("data-resize-container") !== null && el.getAttribute?.("data-resize-container") !== undefined ? "[container]" : ""}`;
      };
      window.MutationObserver = class extends Real {
        constructor(callback: MutationCallback) {
          super((records, observer) => {
            if (w.__mut.length < 400)
              for (const r of records) if ((r.target as Element).closest?.(".ProseMirror") || r.target.parentElement?.closest?.(".ProseMirror"))
                w.__mut.push(`${r.type}:${r.attributeName || ""}:${describe(r.target)}:+${[...r.addedNodes].map(describe).join(",")}:-${[...r.removedNodes].map(describe).join(",")}:${(r.target as Element).getAttribute?.(r.attributeName || "") ?? ""}`);
            callback(records, observer);
          });
        }
      } as typeof MutationObserver;
    });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  try {
    await expect(editor).toContainText("Unten", { timeout: 15_000 });
  } catch (error) {
    if (cdp) {
      const paused = new Promise<{ callFrames: { functionName: string; url: string; location: { scriptId: string; lineNumber: number; columnNumber: number } }[] }>((done) => cdp.once("Debugger.paused", done as never));
      await cdp.send("Debugger.pause");
      const { callFrames } = await Promise.race([paused, new Promise<never>((_, fail) => setTimeout(() => fail(new Error("no pause")), 10_000))]);
      const lines: string[] = [];
      for (const frame of callFrames.slice(0, 12)) {
        const { scriptSource } = (await cdp.send("Debugger.getScriptSource", { scriptId: frame.location.scriptId })) as { scriptSource: string };
        const line = scriptSource.split("\n")[frame.location.lineNumber] || "";
        const at = frame.location.columnNumber;
        lines.push(`${frame.functionName || "?"} ${frame.url.split("/").pop()}:${frame.location.lineNumber}:${at} …${line.slice(Math.max(0, at - 160), at + 160)}…`);
      }
      console.log(`HANG STACK\n${lines.join("\n")}`);
      const top = callFrames[0];
      const mutations = (await cdp.send("Debugger.evaluateOnCallFrame", { callFrameId: (top as unknown as { callFrameId: string }).callFrameId, expression: "JSON.stringify([...new Set(window.__mut)].slice(0, 60)) + ' total ' + window.__mut.length + ' html ' + (document.querySelector('.ProseMirror')?.innerHTML || '').slice(0, 1500)" })) as { result: { value?: string } };
      console.log(`HANG MUTATIONS ${mutations.result.value}`);
    }
    throw error;
  }
  await expect(editor.locator("img")).toHaveCount(1);
});
