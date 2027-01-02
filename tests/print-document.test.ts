// The combined print view on iPhone and iPad (components/print-page.ts):
// Safari prints only while a tap still counts, and the server may take
// longer than that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { win } from "./helpers/react-page";

const activation = { isActive: false };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", platform: "iPhone", maxTouchPoints: 5, userActivation: activation } });
const printed: string[] = [];
Object.assign(win, { print: () => printed.push(document.querySelector(".print-copy")?.textContent ?? "") });
const { printDocument } = await import("../components/print-page");
const { currentToast } = await import("../components/toast");
const moment = () => new Promise((done) => setTimeout(done, 200));

test("ready after the tap has passed: a message prints it with the next one", async () => {
  printDocument("<html><head></head><body><p>Bereich</p></body></html>");
  await moment();
  assert.deepEqual(printed, []);
  activation.isActive = true;
  currentToast()!.action!.run();
  await moment();
  assert.deepEqual(printed, ["Bereich"]);
});
