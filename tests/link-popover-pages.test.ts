// The editor's link popover (modules/documents/ui/link-popover.tsx): which
// address it links and which pages it lists (modules/documents/link-popover-pages.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkPopoverPages, linkPopoverRows, linkPopoverUrl } from "../modules/documents/link-popover-pages";

test("an address is linked as typed, a bare domain gets https", () => {
  assert.equal(linkPopoverUrl("https://example.org/a?b=1"), "https://example.org/a?b=1");
  assert.equal(linkPopoverUrl("  mailto:a@b.de "), "mailto:a@b.de");
  assert.equal(linkPopoverUrl("/#page=abc"), "/#page=abc");
  assert.equal(linkPopoverUrl("example.com/x"), "https://example.com/x");
  assert.equal(linkPopoverUrl("Meeting notes"), null);
  assert.equal(linkPopoverUrl("//evil.example"), null);
  assert.equal(linkPopoverUrl("javascript:alert(1)"), null);
  assert.equal(linkPopoverUrl(""), null);
});

test("pages: recent first while empty, title prefix before other matches, no trash", () => {
  const pages = [
    { id: "a", title: "Alpha plan", icon: "", updated_at: "2026-12-01" },
    { id: "b", title: "Plan B", icon: "", updated_at: "2026-12-03" },
    { id: "c", title: "Gone plan", icon: "", updated_at: "2026-12-05", deleted_at: "2026-12-06" },
    { id: "d", title: "Über uns", icon: "", updated_at: "2026-12-02" },
  ];
  assert.deepEqual(linkPopoverPages(pages, "").map((p) => p.id), ["b", "d", "a"]);
  assert.deepEqual(linkPopoverPages(pages, "plan").map((p) => p.id), ["b", "a"]);
  assert.deepEqual(linkPopoverPages(pages, "uber").map((p) => p.id), ["d"]);
  assert.deepEqual(linkPopoverPages(pages, "", 1).map((p) => p.id), ["b"]);
});

test("a scheme in capitals is linked in small letters", () => {
  assert.equal(linkPopoverUrl("HTTPS://Example.com/Path"), "https://Example.com/Path");
  assert.equal(linkPopoverUrl("MAILTO:a@example.com"), "mailto:a@example.com");
  assert.equal(linkPopoverUrl("Http://x.de"), "http://x.de");
});

test("a page title that reads as a domain is still found; an exact title comes before the address", () => {
  const pages = [
    { id: "s", title: "spec.md", icon: "", updated_at: "2026-01-01" },
    { id: "o", title: "spec.md notes", icon: "", updated_at: "2026-12-01" },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, title: `Recent ${i}`, icon: "", updated_at: `2026-12-1${i}` })),
  ];
  const url = linkPopoverUrl("spec.md");
  assert.equal(url, "https://spec.md");
  const hits = linkPopoverPages(pages, "spec.md");
  assert.deepEqual(hits.map((p) => p.id), ["s", "o"]);
  const rows = linkPopoverRows(hits, "spec.md", url);
  assert.deepEqual(rows.map((row) => (row.kind === "url" ? "url" : row.page.id)), ["s", "url", "o"]);
  // No exact title: the address first, then the matching pages.
  assert.deepEqual(linkPopoverRows(linkPopoverPages(pages, "spec.m"), "spec.m", "https://spec.m").map((row) => (row.kind === "url" ? "url" : row.page.id)), ["url", "o", "s"]);
  // Nothing matching: only the address, no unrelated recent pages.
  assert.deepEqual(linkPopoverRows(linkPopoverPages(pages, "example.com"), "example.com", "https://example.com").map((row) => row.kind), ["url"]);
});

test("an exact title survives the recent page limit", () => {
  const pages = Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: i ? `spec.md ${i}` : "spec.md", icon: "", updated_at: String(i) }));
  const hits = linkPopoverPages(pages, "spec.md");
  assert.equal(hits.length, 8);
  assert.equal(hits[0].id, "0");
});

test("a different URL path, query or fragment keeps the address first", () => {
  for (const query of ["https://example.org/Path", "example.org/?Q=1", "/#Page", "/café"]) {
    const title = query.toLowerCase().replace("é", "e");
    const hits = linkPopoverPages([{ id: "p", title, icon: "", updated_at: "" }], query);
    assert.deepEqual(linkPopoverRows(hits, query, linkPopoverUrl(query)).map((row) => row.kind), ["url", "page"]);
  }
});

test("a full title ignoring case and accents outranks eight newer prefixes", () => {
  const pages = Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: i ? `Café Notes ${i}` : "Café Notes", icon: "", updated_at: String(i) }));
  const hits = linkPopoverPages(pages, "cafe notes");
  assert.equal(hits[0].id, "0");
  assert.equal(hits.length, 8);
});
