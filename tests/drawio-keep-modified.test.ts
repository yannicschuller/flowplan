// #890: draw.io clears its "modified" flag as soon as it posts "save"; when
// Flowplan then refuses the save, draw.io's own Exit must still ask before
// it throws the edits away. keepmodified=1 keeps the flag through a save.
import { test } from "node:test";
import assert from "node:assert/strict";

const { drawioConfig, drawioEditorUrl } = await import("../modules/document-model/drawio");

test("the editor keeps draw.io's modified flag through a save, so its Exit still asks (#890)", () => {
  for (const address of ["https://drawio.example.com", "https://embed.diagrams.net"]) {
    const url = new URL(drawioEditorUrl(drawioConfig(address)!, { ui: "min" }));
    assert.equal(url.searchParams.get("keepmodified"), "1");
    // Exit stays, Save & exit stays the only save.
    assert.equal(url.searchParams.get("noExitBtn"), "0");
    assert.equal(url.searchParams.get("saveAndExit"), "1");
  }
});
