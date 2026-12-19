// The editor's link popover (modules/documents/ui/link-popover.tsx): which
// address it links and which pages it lists (modules/documents/link-popover-pages.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkPopoverPages, linkPopoverUrl } from "../modules/documents/link-popover-pages";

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
