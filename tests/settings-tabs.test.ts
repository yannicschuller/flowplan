// Tabs inside long settings sections (modules/settings/settings-tabs.ts,
// modules/settings/ui/settings-tabs.tsx): every place of such a section
// that the search, a hint, the docs or another screen links to opens the
// tab that holds it, and choosing a tab never scrolls to a card of the same
// name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SETTINGS_SECTIONS, findSection, parseSettingsHash } from "../modules/settings-kit/settings-sections";
import { SECTION_TABS, isTabAnchor, tabOfAnchor, type SectionTabs } from "../modules/settings/settings-tabs";

const defs: SectionTabs[] = Object.values(SECTION_TABS);

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}
// The fork keeps upstream's lib/ and components/ in modules/<m>/ and
// modules/<m>/ui/: components are the files under a ui/ folder.
const sources = [...files("modules"), ...files("app")].map((path) => ({ path, text: readFileSync(path, "utf8") }));
const components = sources.filter((s) => /^modules\/[^/]+\/ui\//.test(s.path)).map((s) => s.text).join("\n");

// The files that draw each tabbed section.
const OWN_FILES = new Map(Object.entries({
  general: ["modules/settings/ui/admin/general.tsx", "modules/settings/ui/admin/modules-default.tsx", "modules/settings/ui/admin/starter-content.tsx", "modules/settings/ui/admin/toolbar-layout-default.tsx", "modules/settings/ui/admin/calls-media.tsx", "modules/settings/ui/admin/settings-file.tsx"],
  ai: ["modules/ai/ui/ai-settings.tsx", "modules/settings/ui/admin/ai-quotas.tsx", "modules/settings/ui/admin/ai-statistics.tsx"],
  threats: ["modules/settings/ui/admin/security-center.tsx"],
  storage: ["modules/settings/ui/admin/storage.tsx", "modules/settings/ui/admin/sftp-backup.tsx", "modules/settings/ui/admin/instance-move.tsx", "modules/admin/ui/admin-storage.tsx", "modules/settings/ui/previews.tsx"],
  notifications: ["modules/settings/ui/user/notifications.tsx", "modules/notifications/ui/notification-settings.tsx", "modules/notifications/ui/notification-sound-settings.tsx", "modules/notifications/ui/messenger-settings.tsx", "modules/notifications/ui/weekly-digest-settings.tsx", "modules/notifications/ui/push-settings.tsx", "modules/scheduling/ui/freebusy-setting.tsx"],
  appearance: ["modules/settings/ui/user/appearance.tsx", "modules/settings/ui/user/sidebar-tools-settings.tsx", "modules/settings/ui/user/toolbar-layout-editor.tsx"],
}));

test("every tabbed section exists, its tab ids are unique and no tab id is a card of it", () => {
  for (const def of defs) {
    assert.ok(findSection(def.area, def.section), def.section);
    const ids = def.tabs.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length, `${def.section}: unique tab ids`);
    const anchors = def.tabs.flatMap((t) => t.anchors);
    assert.equal(new Set(anchors).size, anchors.length, `${def.section}: every anchor in one tab`);
    for (const id of ids) assert.ok(!anchors.includes(id), `${def.section}: tab id ${id} is also a card`);
    // No card of the section has a tab's id (the settings shell would
    // scroll to it): no id="<tab>" / anchor="<tab>" in its components.
    const files = OWN_FILES.get(def.section);
    if (!files) throw new Error(`Missing source files for ${def.section}`);
    const own = files.map((f) => readFileSync(f, "utf8")).join("\n");
    for (const id of ids) assert.ok(!new RegExp(`(?:id|anchor)="${id}"`).test(own), `${def.section}: tab id ${id} is an element id`);
  }
});

test("every search entry of a tabbed section has its tab", () => {
  for (const def of defs) {
    const section = SETTINGS_SECTIONS.find((s) => s.area === def.area && s.id === def.section)!;
    for (const entry of section.entries ?? []) {
      if (!entry.anchor) continue;
      assert.ok(
        def.tabs.some((t) => t.anchors.includes(entry.anchor!)),
        `${def.section}/${entry.anchor} (${entry.title.en}) belongs to no tab`,
      );
    }
  }
});

test("every anchor of a tab is drawn by some component", () => {
  for (const def of defs)
    for (const tab of def.tabs)
      for (const anchor of tab.anchors) assert.ok(components.includes(`"${anchor}"`), `${def.section}/${tab.id}: "${anchor}" not found in modules/*/ui/`);
});

test("links in the code to a tabbed section name a tab or a card of one", () => {
  // Literal addresses (#settings/notifications/push, #settings/instance/ai/quotas, …).
  const literal = /#(?:settings\/instance|settings|admin)\/[a-z-]+(?:\/[a-z0-9-]+)?/g;
  // settingsHash({ area: …, section: "…", anchor: "…" }) with literal values.
  const call = /settingsHash\(\{\s*area:\s*"(settings|admin)",\s*section:\s*"([a-z-]+)",\s*anchor:\s*"([a-z0-9-]+)"/g;
  const seen: string[] = [];
  for (const { path, text } of sources) {
    if (path === join("modules", "settings", "settings-tabs.ts")) continue;
    for (const m of text.matchAll(literal)) {
      const parsed = parseSettingsHash(m[0]);
      if (!parsed?.section || !parsed.anchor) continue;
      const def = defs.find((d) => d.area === parsed.area && d.section === parsed.section);
      if (!def) continue;
      // An incident's own page (…/threats/incident/<id>) is no tab.
      if (def.section === "threats" && parsed.anchor === "incident") continue;
      seen.push(m[0]);
      assert.ok(isTabAnchor(def, parsed.anchor) || def.tabs.some((t) => t.anchors.includes(parsed.anchor!)), `${path}: ${m[0]} opens no tab`);
    }
    for (const m of text.matchAll(call)) {
      const def = defs.find((d) => d.area === m[1] && d.section === m[2]);
      if (!def) continue;
      seen.push(`${m[2]}/${m[3]}`);
      assert.ok(isTabAnchor(def, m[3]) || def.tabs.some((t) => t.anchors.includes(m[3])), `${path}: ${m[2]}/${m[3]} opens no tab`);
    }
  }
  assert.ok(seen.length >= 10, `found ${seen.length} links`);
});

test("an anchor opens its tab; a tab's id opens that tab; anything else the first", () => {
  assert.equal(tabOfAnchor(SECTION_TABS.ai, "ai-statistics"), "usage");
  assert.equal(tabOfAnchor(SECTION_TABS.ai, "quotas"), "quotas-prices");
  assert.equal(tabOfAnchor(SECTION_TABS.ai, "ai-provider"), "provider");
  assert.equal(tabOfAnchor(SECTION_TABS.storage, "sftp-backup"), "backups");
  assert.equal(tabOfAnchor(SECTION_TABS.storage, "restore"), "move-restore");
  assert.equal(tabOfAnchor(SECTION_TABS.notifications, "push-test"), "channels");
  assert.equal(tabOfAnchor(SECTION_TABS.appearance, "sidebar-tools"), "navigation");
  assert.equal(tabOfAnchor(SECTION_TABS.general, "calls-media"), "calls");
  assert.equal(tabOfAnchor(SECTION_TABS.threats, "setup"), "blocks-rules");
  assert.equal(tabOfAnchor(SECTION_TABS.threats, "blocks-rules"), "blocks-rules");
  assert.equal(tabOfAnchor(SECTION_TABS.general, null), "basics");
  assert.equal(tabOfAnchor(SECTION_TABS.general, "nonsense"), "basics");
  assert.ok(isTabAnchor(SECTION_TABS.appearance, "editing") && !isTabAnchor(SECTION_TABS.appearance, "editor"));
});
