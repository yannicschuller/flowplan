// Presenting and transitions of the presentation editor, and what new office
// files start with, without a page.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Layout, Slide } from "../components/office/slides/model";
import { picturesOf } from "../components/office/slides/presenter-link";

test("the presenter's window gets the pictures of what it shows, and no others", () => {
  const image = (src2: string) => ({ id: src2, kind: "image" as const, src2, z: 1, x: 0, y: 0, w: 1, h: 1 });
  const slide: Slide = { id: "s", layout: "l", notes: "", bg: "url(b:s.bg)", els: [image("m:1"), { id: "g", kind: "group", kids: [image("b:deep")], gx: 0, gy: 0, gw: 1, gh: 1, z: 2, x: 0, y: 0, w: 1, h: 1 }] };
  const layout = { bg: "#ffffff", back: [image("b:logo")] } as unknown as Layout;
  const asked: string[] = [];
  const got = picturesOf([{ slide, layout, number: 1 }, null], (key) => (asked.push(key), key === "m:1" ? undefined : `blob:${key}`));
  assert.deepEqual(got, { "b:s.bg": "blob:b:s.bg", "b:deep": "blob:b:deep", "b:logo": "blob:b:logo" });
  assert.deepEqual(asked.sort(), ["b:deep", "b:logo", "b:s.bg", "m:1"]);
});
