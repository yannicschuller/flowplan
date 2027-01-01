import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NodeIcon } from "../components/workflow/node-icon";
import { NODE_TYPES } from "../lib/workflows/catalog";

// A step whose icon is missing in the map shows an empty circle (#2060).
test("every step of the catalogue has its own icon", () => {
  const drawing = (type: string) => renderToStaticMarkup(createElement(NodeIcon, { type })).replace(/ class="[^"]*"/, "");
  const none = drawing("unknown.step");
  assert.deepEqual(NODE_TYPES.filter((spec) => drawing(spec.type) === none).map((spec) => spec.type), []);
});
