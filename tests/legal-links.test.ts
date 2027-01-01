import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { legalLinks } from "../lib/legal-links";

test("legal links appear only when set, and only as web addresses", () => {
  delete process.env.IMPRINT_URL;
  delete process.env.PRIVACY_URL;
  assert.deepEqual(legalLinks(), {});
  process.env.IMPRINT_URL = "https://example.com/impressum";
  assert.deepEqual(legalLinks(), { imprint: "https://example.com/impressum" });
  process.env.PRIVACY_URL = "javascript:alert(1)";
  assert.deepEqual(legalLinks(), { imprint: "https://example.com/impressum" });
  process.env.PRIVACY_URL = " https://example.com/datenschutz ";
  assert.deepEqual(legalLinks(), { imprint: "https://example.com/impressum", privacy: "https://example.com/datenschutz" });
  delete process.env.IMPRINT_URL;
  delete process.env.PRIVACY_URL;
});

test("every page for people without an account has them", () => {
  const pages = ["forms", "ticket", "report", "templates", "meet", "book", "collect", "share-screen"].flatMap((dir) => globSync(`app/${dir}/**/{page,not-found}.tsx`));
  assert.ok(pages.length >= 12, pages.join(", "));
  assert.deepEqual(
    pages.filter((file) => !readFileSync(file, "utf8").includes("<PublicLegalFooter")),
    [],
  );
  // Every page a file returns, not only the last one: a head of its own means a footer of its own.
  for (const file of pages) {
    const source = readFileSync(file, "utf8");
    const heads = source.split('<main className="public-page').length - 1;
    assert.ok(source.split("<PublicLegalFooter").length - 1 >= heads, file);
  }
});
