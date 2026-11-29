// The whiteboard's right-docked panels are mutually exclusive (#722): the
// one opened last stays, the others close.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagramDock, dockToKeep } from "../lib/whiteboard-dock";

test("the panel opened last stays", () => {
  assert.equal(dockToKeep(["frames"], ["frames", "library"]), "library");
  assert.equal(dockToKeep(["library"], ["frames", "library"]), "frames");
  assert.equal(dockToKeep(["frames"], ["frames", "poker"]), "poker");
  assert.equal(dockToKeep(["poker"], ["frames", "poker"]), "frames");
  assert.equal(dockToKeep(["racks"], ["racks", "poker"]), "poker");
});

test("nothing to close when a single panel opens, one closes or nothing changes", () => {
  assert.equal(dockToKeep([], ["frames"]), null);
  assert.equal(dockToKeep(["frames", "library"], ["library"]), null);
  assert.equal(dockToKeep(["frames"], ["frames"]), null);
  assert.equal(dockToKeep([], []), null);
});

test("only the libraries dock at the right edge, dialogs do not", () => {
  assert.equal(diagramDock("library"), "library");
  assert.equal(diagramDock("racks"), "racks");
  for (const kind of ["import", "timeline", "player", "rack-ports", "rack-netbox", "rack-details", null, undefined]) assert.equal(diagramDock(kind), null);
});
