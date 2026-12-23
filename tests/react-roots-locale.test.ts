// A React root of its own has none of the app's context: without a
// LocaleProvider its texts are German for everyone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Only draw a symbol, no texts.
const SYMBOLS_ONLY = ["modules/app-shell/ui/desktop-identity.tsx", "modules/editor-kit/ui/page-link-icons-store.tsx", "modules/documents/ui/tag-mention-view.tsx"];

test("every separate React root gives its content the reader's language", () => {
  const files = readdirSync("components", { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join("components", f));
  const roots = files.filter((f) => /\bcreateRoot\(/.test(readFileSync(f, "utf8")));
  assert.ok(roots.length > 5);
  const missing = roots.filter((f) => !SYMBOLS_ONLY.includes(f) && !readFileSync(f, "utf8").includes("<LocaleProvider"));
  assert.deepEqual(missing, []);
});
