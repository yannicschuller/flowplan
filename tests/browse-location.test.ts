// The page browser's address (#browse, modules/ui/browse-location.ts), its
// steps in the history (modules/settings-kit/navigation-place.ts) and the
// keys of its tree grid (modules/app-shell/ui/browse/browse-keys.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browseHash, parseBrowseHash } from "../modules/ui/browse-location";
import { stepOf } from "../modules/settings-kit/navigation-place";
import { browseKeyTarget } from "../modules/app-shell/ui/browse/browse-keys";

const SPACE = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("an address of the page browser: all pages, a tab, one space", () => {
  assert.deepEqual(parseBrowseHash("#browse"), { tab: "all", spaceId: null });
  assert.deepEqual(parseBrowseHash("browse/all"), { tab: "all", spaceId: null });
  assert.deepEqual(parseBrowseHash("browse/recents"), { tab: "recents", spaceId: null });
  assert.deepEqual(parseBrowseHash("browse/favorites"), { tab: "favorites", spaceId: null });
  assert.deepEqual(parseBrowseHash(`browse/all/${SPACE.toUpperCase()}`), { tab: "all", spaceId: SPACE });
});

test("no address of the page browser: another screen, an unknown tab, a space where none fits", () => {
  for (const hash of ["", "library", "browser", "browse/", "browse/trash", "browse/all/not-a-space", `browse/recents/${SPACE}`, `browse/all/${SPACE}/more`])
    assert.equal(parseBrowseHash(hash), null, hash);
});

test("the shortest address of each place, read back the same", () => {
  assert.equal(browseHash(), "#browse");
  assert.equal(browseHash({ tab: "all", spaceId: null }), "#browse");
  assert.equal(browseHash({ tab: "recents" }), "#browse/recents");
  assert.equal(browseHash({ tab: "favorites", spaceId: SPACE }), "#browse/favorites");
  assert.equal(browseHash({ tab: "all", spaceId: SPACE.toUpperCase() }), `#browse/all/${SPACE}`);
  for (const place of [{ tab: "all", spaceId: null }, { tab: "recents", spaceId: null }, { tab: "all", spaceId: SPACE }] as const)
    assert.deepEqual(parseBrowseHash(browseHash(place)), place);
});

test("the page browser is a step of the history, in its shortest address", () => {
  assert.equal(stepOf("#browse"), "browse");
  assert.equal(stepOf("#browse/all"), "browse");
  assert.equal(stepOf("#browse/recents"), "browse/recents");
  assert.equal(stepOf(`#browse/all/${SPACE.toUpperCase()}`), `browse/all/${SPACE}`);
  assert.equal(stepOf("#browse/trash"), null);
});

// space (open) › page (open) › child, page (closed), space (closed)
const ROWS = [
  { level: 1, expanded: true },
  { level: 2, expanded: true },
  { level: 3 },
  { level: 2, expanded: false },
  { level: 1, expanded: false },
];

test("the arrows, Home and End move through the rows and stop at the ends", () => {
  assert.equal(browseKeyTarget(ROWS, 0, "ArrowDown"), 1);
  assert.equal(browseKeyTarget(ROWS, 4, "ArrowDown"), null);
  assert.equal(browseKeyTarget(ROWS, 2, "ArrowUp"), 1);
  assert.equal(browseKeyTarget(ROWS, 0, "ArrowUp"), null);
  assert.equal(browseKeyTarget(ROWS, 3, "Home"), 0);
  assert.equal(browseKeyTarget(ROWS, 1, "End"), 4);
  assert.equal(browseKeyTarget(ROWS, 1, "a"), null);
  assert.equal(browseKeyTarget([], 0, "ArrowDown"), null);
});

test("Right goes into an open row, Left from a closed row or a leaf to its parent", () => {
  assert.equal(browseKeyTarget(ROWS, 1, "ArrowRight"), 2);
  assert.equal(browseKeyTarget(ROWS, 3, "ArrowRight"), null);
  assert.equal(browseKeyTarget(ROWS, 2, "ArrowLeft"), 1);
  assert.equal(browseKeyTarget(ROWS, 3, "ArrowLeft"), 0);
  assert.equal(browseKeyTarget(ROWS, 4, "ArrowLeft"), null);
  // An open row closes first (the row does that), the focus stays.
  assert.equal(browseKeyTarget(ROWS, 1, "ArrowLeft"), null);
});
