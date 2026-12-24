// Settings → Über K-Note (modules/instance/about.ts): the source link (FLOWPLAN_SOURCE_URL)
// and the search entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GITHUB_URL, aboutInfo, releaseChannel, sourceUrl } from "../modules/instance/about";
import { SETTINGS_SECTIONS, findSection } from "../modules/settings-kit/settings-sections";
import { matchesQuery } from "../modules/settings/settings-search";

test("the source link: the official repository unless FLOWPLAN_SOURCE_URL names another", () => {
  assert.equal(sourceUrl({}), "https://github.com/anhdd-kuro/knote");
  assert.equal(aboutInfo({}).customSource, false);
  const custom = aboutInfo({ FLOWPLAN_SOURCE_URL: " https://git.example.org/team/flowplan-fork/ " });
  assert.equal(custom.sourceUrl, "https://git.example.org/team/flowplan-fork");
  assert.equal(custom.customSource, true);
  // The official commit link would point to the wrong code.
  assert.equal(custom.commitUrl, "");
  // Only http(s) addresses count; anything else falls back.
  for (const bad of ["javascript:alert(1)", "git@example.org:a/b.git", "ftp://example.org", "https://exa mple.org", "https://example.org/\"onmouseover"])
    assert.equal(sourceUrl({ FLOWPLAN_SOURCE_URL: bad }), GITHUB_URL, bad);
});

test("the release channel of the image", () => {
  assert.equal(releaseChannel("beta"), "beta");
  assert.equal(releaseChannel(" Release "), "release");
  assert.equal(releaseChannel(""), "");
  assert.equal(releaseChannel(undefined), "");
  assert.equal(releaseChannel("nightly"), "");
  assert.equal(aboutInfo({ FLOWPLAN_CHANNEL: "beta" }).channel, "beta");
});

test("settings search finds Über K-Note", () => {
  const about = findSection("settings", "about");
  assert.ok(about, "settings/about exists");
  assert.equal(about.group, "help");
  const texts = [about.title.de, about.title.en, about.description.de, about.keywords.de, about.keywords.en];
  for (const query of ["Über", "uber", "About", "Version", "Lizenz", "Licence", "Quellcode", "Source", "AGPL", "Discord"]) assert.ok(matchesQuery(texts, query), query);
  // Entries lead to the cards of the page.
  const anchors = (about.entries || []).map((e) => e.anchor);
  for (const anchor of ["version", "licence", "bug"]) assert.ok(anchors.includes(anchor), anchor);
  // It is a settings section, not one of the administration.
  assert.equal(SETTINGS_SECTIONS.filter((s) => s.id === "about").length, 1);
});
