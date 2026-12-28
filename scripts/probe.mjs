import { firefox } from "@playwright/test";
import { createServer } from "node:http";
const server = createServer((q, r) => r.writeHead(200, { "content-type": "text/html" }).end('<canvas id=c width=60 height=40></canvas><img id=i><button id=w>write</button><div id=e contenteditable style="min-height:50px;border:1px solid"></div>')).listen(4567);
const browser = await firefox.launch({ headless: process.argv[2] !== "headed" });
console.log("version", browser.version(), process.argv[2] || "headless");
const page = await browser.newPage();
await page.goto("http://127.0.0.1:4567/");
await page.evaluate(() => {
  window.seen = [];
  const say = (e) => ({ trusted: e.isTrusted, types: [...(e.clipboardData?.types || [])], files: [...(e.clipboardData?.files || [])].map((f) => f.name + " " + f.type + " " + f.size), items: [...(e.clipboardData?.items || [])].map((i) => i.kind + " " + i.type) });
  document.querySelector("#e").addEventListener("paste", (e) => { window.seen.push(say(e)); e.preventDefault(); });
  const c = document.querySelector("#c"); c.getContext("2d").fillRect(5, 5, 20, 20);
  document.querySelector("#i").src = c.toDataURL();
  document.querySelector("#w").onclick = () => c.toBlob(async (b) => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]); window.wrote = "ok"; } catch (x) { window.wrote = String(x); } });
});
console.log("script", JSON.stringify(await page.evaluate(() => {
  const d = new DataTransfer(); d.items.add(new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" }));
  const e = new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true });
  document.querySelector("#e").dispatchEvent(e);
  return { own: d.files.length, event: e.clipboardData?.files.length, same: e.clipboardData === d, seen: window.seen.splice(0) };
})));
const paste = async (how) => { await page.click("#e"); await page.keyboard.press("Control+v"); await page.waitForTimeout(700); console.log(how, JSON.stringify(await page.evaluate(() => [window.wrote, window.seen.splice(0)]))); };
await page.click("#w"); await page.waitForTimeout(700); await paste("real paste after clipboard.write");
await page.evaluate(() => { const r = document.createRange(); r.selectNode(document.querySelector("#i")); getSelection().removeAllRanges(); getSelection().addRange(r); });
await page.keyboard.press("Control+c"); await paste("real paste after copying the picture");
await browser.close(); server.close(); process.exit(0);
