// The registry of settings sections (modules/settings-kit/settings-sections.ts): addresses,
// old tab links and the search.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEGACY_SECTIONS, SETTINGS_GROUPS, SETTINGS_SECTIONS, findSection, parseSettingsHash, redirectedSettingsHash, settingsHash } from "../modules/settings-kit/settings-sections";
import { matchesQuery, searchSettings } from "../modules/settings/settings-search";
import { openMobileSettings } from "../modules/ui/native-app";
import { DESKTOP_SETTINGS_SECTIONS, desktopSettingsOpener, openDesktopSettings, type DesktopSettingsSection } from "../modules/ui/desktop-settings";

test("section ids are unique per area and belong to a group of that area", () => {
  for (const area of ["settings", "admin"] as const) {
    const ids = SETTINGS_SECTIONS.filter((s) => s.area === area).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, `duplicate id in ${area}`);
    for (const id of ids) assert.match(id, /^[a-z][a-z0-9-]*$/, `${id} is not a plain address`);
  }
  for (const s of SETTINGS_SECTIONS)
    assert.ok(SETTINGS_GROUPS.some((g) => g.id === s.group && g.area === s.area), `${s.area}/${s.id}: unknown group ${s.group}`);
  for (const g of SETTINGS_GROUPS) assert.ok(SETTINGS_SECTIONS.some((s) => s.group === g.id && s.area === g.area), `empty group ${g.id}`);
});

test("addresses: landing page, section, anchor and back", () => {
  assert.deepEqual(parseSettingsHash("#settings"), { area: "settings", section: null, anchor: null, redirected: false });
  assert.deepEqual(parseSettingsHash("#settings/instance/users"), { area: "admin", section: "users", anchor: null, redirected: false });
  assert.deepEqual(parseSettingsHash("#settings/instance"), { area: "admin", section: null, anchor: null, redirected: false });
  assert.deepEqual(parseSettingsHash("#settings/account/passkeys"), { area: "settings", section: "account", anchor: "passkeys", redirected: false });
  assert.equal(parseSettingsHash("#home"), null);
  assert.equal(parseSettingsHash("#page=abc"), null);
  // Unknown sections open the landing page.
  assert.deepEqual(parseSettingsHash("#settings/nope"), { area: "settings", section: null, anchor: null, redirected: true });
  // Admin sections are not settings sections.
  assert.equal(parseSettingsHash("#settings/monitoring")?.section, null);
  for (const s of SETTINGS_SECTIONS) assert.deepEqual(parseSettingsHash(settingsHash({ area: s.area, section: s.id }))?.section, s.id);
  assert.equal(settingsHash({ area: "admin" }), "#settings/instance");
  assert.equal(settingsHash({ area: "admin", section: "ai", anchor: "quotas" }), "#settings/instance/ai/quotas");
  assert.equal(settingsHash({ area: "settings", section: "account", anchor: "passkeys" }), "#settings/account/passkeys");
});

// #532: settings and administration are one screen; the instance's
// sections have their own addresses, the old ones lead there.
test("the administration's old addresses lead to the instance part of the settings", () => {
  assert.deepEqual(parseSettingsHash("#admin"), { area: "admin", section: null, anchor: null, redirected: true });
  assert.deepEqual(parseSettingsHash("#admin/users"), { area: "admin", section: "users", anchor: null, redirected: true });
  assert.equal(redirectedSettingsHash("#admin"), "#settings/instance");
  assert.equal(redirectedSettingsHash("#admin/monitoring/errors"), "#settings/instance/monitoring/errors");
  assert.equal(redirectedSettingsHash("#admin/operations"), "#settings/instance/monitoring");
  assert.equal(redirectedSettingsHash("#admin/threats/incident/abc"), "#settings/instance/threats/incident/abc");
  assert.equal(redirectedSettingsHash("#settings/instance/threats/incident/abc"), null);
  assert.equal(redirectedSettingsHash("#settings/account"), null);
  assert.equal(redirectedSettingsHash("#home"), null);
  // The ids both areas have (ai, security, extensions) stay apart.
  for (const id of ["ai", "security", "extensions"]) {
    assert.equal(parseSettingsHash(`#settings/${id}`)?.area, "settings");
    assert.equal(parseSettingsHash(`#settings/instance/${id}`)?.area, "admin");
    assert.equal(parseSettingsHash(`#settings/instance/${id}`)?.section, id);
  }
  // "instance" is no personal section (it is the instance's address).
  assert.equal(findSection("settings", "instance"), null);
});

test("every tab of the old settings and administration leads to a section", () => {
  const oldSettings = ["account", "workspace", "spaces", "members", "groups", "data", "notifications", "ai", "integrations", "time"];
  const oldAdmin = ["users", "workspaces", "operations", "instance", "ai", "audit"];
  assert.deepEqual(Object.keys(LEGACY_SECTIONS.settings).sort(), [...oldSettings].sort());
  assert.deepEqual(Object.keys(LEGACY_SECTIONS.admin).sort(), [...oldAdmin].sort());
  for (const [area, map] of Object.entries(LEGACY_SECTIONS)) {
    if (area !== "settings" && area !== "admin") throw new Error(`Unexpected settings area ${area}`);
    for (const [old, now] of Object.entries(map)) {
      assert.ok(findSection(area, now), `${area}/${old} → ${now} does not exist`);
      assert.equal(parseSettingsHash(`#${area}/${old}`)?.section, now);
      assert.equal(parseSettingsHash(`${settingsHash({ area })}/${old}`)?.section, now);
    }
  }
  assert.equal(parseSettingsHash("#settings/integrations")?.redirected, true);
  assert.equal(parseSettingsHash("#admin/operations")?.section, "monitoring");
});

test("search: every word in any language, accents ignored", () => {
  assert.ok(matchesQuery(["Konto & Sicherheit", "Account & security", "passwort password"], "pass"));
  assert.ok(matchesQuery(["Benachrichtigungen", "Notifications"], "notif"));
  assert.ok(matchesQuery(["Paramètres de sécurité"], "securite"));
  assert.ok(!matchesQuery(["Konto"], "konto passwort"));
  assert.ok(!matchesQuery(["Konto"], "   "));
});

test("every section is wired to a component", () => {
  // modules/settings/ui/registry.tsx names each id once in its map.
  const registry = readFileSync("modules/settings/ui/registry.tsx", "utf8");
  for (const s of SETTINGS_SECTIONS) {
    const block = registry.slice(registry.indexOf(s.area === "admin" ? "ADMIN_COMPONENTS" : "USER_COMPONENTS"));
    assert.match(block, new RegExp(`\\b${s.id}:`), `${s.area}/${s.id} has no component`);
  }
});

test("search targets of the personal and connection sections exist in their panels", () => {
  // Each anchor is the id of a card (SettingGroup id), a row (SettingRow
  // anchor) or an element of the panel; "new" is the page of a new webhook.
  const sources = [
    "modules/settings/ui/user/account.tsx",
    "modules/auth/ui/account-security.tsx",
    "modules/auth/ui/sign-in-methods.tsx",
    "modules/auth/ui/two-factor.tsx",
    "modules/auth/ui/my-sessions.tsx",
    "modules/auth/ui/e2ee.tsx",
    "modules/auth/ui/emergency-access.tsx",
    "modules/auth/ui/dead-man-switch.tsx",
    "modules/notifications/ui/notification-settings.tsx",
    "modules/notifications/ui/notification-sound-settings.tsx",
    "modules/notifications/ui/messenger-settings.tsx",
    "modules/notifications/ui/weekly-digest-settings.tsx",
    "modules/notifications/ui/push-settings.tsx",
    "modules/offline/ui/offline-settings.tsx",
    "modules/auth/ui/integration-settings.tsx",
    "modules/calendar/ui/calendar-connections.tsx",
    "modules/calendar/ui/caldav-profile.tsx",
    "modules/calendar/ui/device-calendars-settings.tsx",
    "modules/issues/ui/issue-sync-settings.tsx",
    "modules/capture/ui/clipper-settings.tsx",
    "modules/capture/ui/capture-target.tsx",
    "modules/settings/ui/user/about.tsx",
    "modules/settings/ui/user/appearance.tsx",
    "modules/settings/ui/user/toolbar-layout-editor.tsx",
    "modules/settings/ui/user/feature-modules.tsx",
    "modules/settings/ui/user/sidebar-tools-settings.tsx",
    "modules/settings/ui/user/themes.tsx",
    "modules/settings/ui/user/postpone-settings.tsx",
    "modules/settings/ui/user/usage.tsx",
    "modules/settings/ui/user/devices.tsx",
    "modules/settings/ui/user/displays.tsx",
    "modules/settings/ui/user/sharing.tsx",
  ]
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  for (const id of ["usage", "account", "sharing", "appearance", "notifications", "devices", "api", "connections", "clipper", "about"])
    for (const entry of findSection("settings", id)?.entries || [])
      if (entry.anchor) assert.match(sources, new RegExp(`(id|anchor)="${entry.anchor}"`), `settings/${id}/${entry.anchor} has no target`);
  assert.equal(parseSettingsHash("#settings/webhooks/new")?.anchor, "new");
});

test("search targets of the limits section exist in its panel", () => {
  // Administration → Grenzen & Aufbewahrung, with the workflow limits (#168)
  // and the export / import of the limits.
  const sources = ["modules/settings/ui/admin/limits.tsx", "modules/settings/ui/admin/workflow-limits.tsx", "modules/settings/ui/admin/limits-file.tsx"].map((file) => readFileSync(file, "utf8")).join("\n");
  const entries = findSection("admin", "limits")?.entries || [];
  assert.ok(entries.some((e) => e.anchor === "workflows"));
  for (const entry of entries) if (entry.anchor) assert.match(sources, new RegExp(`(?:id|anchor)="${entry.anchor}"`), `admin/limits/${entry.anchor} has no target`);
});

test("desktop app settings: found only inside the app, each opens a section the app knows (#1191)", () => {
  const pick = (text: { de: string; en: string }) => text.en;
  const titles = (desktop: boolean, query: string) => searchSettings(SETTINGS_SECTIONS, query, pick, { desktop }).map((r) => (r.entry ? r.entry.title.en : r.section.title.en));
  // "Leiste" finds the instance rail – only in the desktop app.
  assert.ok(titles(true, "Leiste").includes("Instance rail"));
  assert.ok(!titles(false, "Leiste").includes("Instance rail"));
  assert.ok(titles(true, "Desktop-App").includes("Desktop app"));
  assert.ok(!titles(false, "Desktop-App").includes("Desktop app"), "the card exists only in the app");
  const desktop = SETTINGS_SECTIONS.flatMap((s) => (s.entries || []).filter((e) => e.desktop || e.desktopOnly));
  assert.deepEqual(
    desktop.filter((e) => e.desktop).map((e) => e.desktop).sort(),
    ["capture", "data", "offline", "rail", "start", "tray", "updates"],
  );
  for (const e of desktop) {
    if (e.desktop) assert.ok(DESKTOP_SETTINGS_SECTIONS.some((section) => section === e.desktop), e.desktop);
    // Without the app's function the address shows the card.
    assert.equal(e.anchor, "desktop-app");
  }
});

test("desktop app settings: only through the app's own function (#1191)", () => {
  assert.equal(desktopSettingsOpener(undefined), null);
  assert.equal(desktopSettingsOpener({}), null);
  assert.equal(desktopSettingsOpener({ FlowplanDesktop: { openAppSettings: "no" } }), null);
  const calls: (string | undefined)[] = [];
  const host = {
    FlowplanDesktop: {
      openAppSettings: (section?: string) => {
        calls.push(section);
      },
    },
  };
  assert.equal(openDesktopSettings("rail", host), true);
  assert.equal(openDesktopSettings(undefined, host), true);
  const stale: DesktopSettingsSection = JSON.parse('"nope"');
  assert.equal(openDesktopSettings(stale, host), true, "an unknown section opens the settings as they are");
  assert.deepEqual(calls, ["rail", undefined, undefined]);
  assert.equal(openDesktopSettings("rail", {}), false, "outside the app");
  const throwing = { FlowplanDesktop: { openAppSettings: () => { throw new Error("x"); } } };
  assert.equal(openDesktopSettings("rail", throwing), false);
});

test("phone app settings: found only inside the app, each leads to its row (#1756)", () => {
  const titles = (mobile: boolean, query: string) => searchSettings(SETTINGS_SECTIONS, query, (text) => text.en, { mobile }).flatMap((r) => (r.anchor === "mobile-app" ? [r.entry!.title.en] : []));
  for (const [query, title] of [["Gerätekalender", "Device calendars"], ["Face ID", "App lock"], ["Widgets", "Widgets and watch"], ["App settings", "App settings"]]) {
    assert.ok(titles(true, query).includes(title), query);
    assert.deepEqual(titles(false, query), [], query);
  }
  for (const e of SETTINGS_SECTIONS.flatMap((s) => s.entries || [])) if (e.mobile || e.mobileOnly) assert.equal(e.anchor, "mobile-app");
  let opened = 0;
  assert.equal(openMobileSettings({ platform: "ios", version: "1.6.1", openSettings: () => { opened++; } }), true);
  assert.equal(opened, 1);
  assert.equal(openMobileSettings({ platform: "ios", version: "1.6.1" }), false);
  assert.equal(openMobileSettings(undefined), false);
});
