// A picture in a chat message takes its room before it has arrived, so the
// messages below it stand still: in its own proportions, within 320 × 240
// and never larger than it is (app/chat.css .chat-file-image).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mount } from "./helpers/react-page";
import { createElement as h } from "react";

const { ChatMessageItem } = await import("../components/chat/chat-message");

test("pictures in a message keep the room they will take", async () => {
  const file = (id: string, mime: string, size: { width?: number; height?: number } = {}) => ({ id, name: id, mime, size: 1000, url: `/api/files/${id}`, ...size });
  const { host, draw, end } = mount();
  await draw(
    h(ChatMessageItem, {
      m: {
        id: "m1",
        author: { id: "u", name: "Olga" },
        createdAt: 0,
        reactions: [],
        links: [],
        attachments: [
          file("wide", "image/png", { width: 1272, height: 400 }),
          file("tall", "image/jpeg", { width: 1000, height: 2380 }),
          file("small", "image/png", { width: 40, height: 20 }),
          file("older", "image/png"),
        ],
      },
      text: "Bilder",
      refs: { users: {}, pages: {} },
      me: "u",
      people: new Map(),
      pages: new Map(),
      composerPages: [],
      actions: {},
    } as never),
  );
  const room = [...host.querySelectorAll(".chat-file-image img")].map((img) => `${img.getAttribute("width")}×${img.getAttribute("height")}`);
  assert.deepEqual(room, ["318×100", "100×238", "40×20", "null×null"]);
  await end();
});
