// A conversation's row says the same in the sidebar and in the overview:
// its unread messages in words, muted or not, and its icon.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConversationIcon, rowState } from "../components/chat/row-state";
import type { ChannelSummary } from "../lib/chat";

const en = (_de: string, text: string) => text;
const channel = (over: Partial<ChannelSummary>) => ({ id: "c", kind: "channel", name: "General", unread: 0, mentions: 0, notify: "mentions", archived: false, private: false, icon: "", ...over }) as ChannelSummary;

test("unread messages in words, for one and for many", () => {
  const words = (over: Partial<ChannelSummary>) => rowState(channel(over), en).stateText;
  assert.equal(words({}), "");
  assert.equal(words({ unread: 3, notify: "all" }), "3 unread");
  assert.equal(words({ unread: 3, mentions: 1 }), "1 mention");
  assert.equal(words({ unread: 3, mentions: 2 }), "2 mentions");
  assert.equal(words({ unread: 3 }), "New messages");
  assert.equal(words({ kind: "direct", unread: 1, mentions: 1 }), "1 unread");
});

test("muted for good, or until a time that has not come", () => {
  const look = (over: Partial<ChannelSummary>) => rowState(channel(over), en).className;
  assert.equal(look({ unread: 3 }), " unread");
  assert.equal(look({ unread: 3, notify: "muted" }), " muted");
  assert.equal(look({ mutedUntil: Date.now() + 60_000 }), " muted");
  assert.equal(look({ mutedUntil: Date.now() - 60_000 }), "");
  // Said as well, its colour alone tells nobody who cannot see it.
  const words = (over: Partial<ChannelSummary>) => rowState(channel(over), en).stateText;
  assert.equal(words({ notify: "muted" }), "Muted");
  assert.equal(words({ kind: "direct", unread: 2, mutedUntil: Date.now() + 60_000 }), "Muted", "no number while muted, for a while as for good (#2099)");
  // The bell in the number's place.
  assert.equal(rowState(channel({ notify: "muted" }), en).muted, true);
  assert.equal(rowState(channel({ unread: 3, mutedUntil: Date.now() + 60_000 }), en).muted, true);
  assert.equal(rowState(channel({ unread: 3 }), en).muted, false);
});

test("a voice room has its own icon, before one that somebody chose", () => {
  const icon = (over: Partial<ChannelSummary>) => renderToStaticMarkup(h(ConversationIcon, { conversation: channel(over), userId: "me" }));
  assert.notEqual(icon({ rules: { voice: true } as ChannelSummary["rules"] }), icon({}));
  assert.equal(icon({ icon: "🎧", rules: { voice: true } as ChannelSummary["rules"] }), icon({ rules: { voice: true } as ChannelSummary["rules"] }));
  assert.match(icon({ icon: "🎧" }), /🎧/);
});
