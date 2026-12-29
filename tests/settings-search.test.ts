// The everyday words people type into the settings search, each with the
// setting it has to find – first, or among the first three. German and
// English here; the other languages through their catalogues.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SETTINGS_SECTIONS, type Text } from "../lib/settings-sections";
import { searchSettings } from "../lib/settings-search";

const personal = SETTINGS_SECTIONS.filter((s) => s.area === "settings");
const place = (r: { section: { area: string; id: string }; anchor?: string }) => `${r.section.area === "admin" ? "instance/" : ""}${r.section.id}${r.anchor ? `/${r.anchor}` : ""}`;
const places = (query: string, pick: (text: Text) => string, sections = personal) => searchSettings(sections, query, pick).map(place);

// `1`: the first result; else among the first three.
type Expect = [query: string, target: string, first?: 1];
const check = (words: Expect[], pick: (text: Text) => string, sections = personal) => {
  for (const [query, target, first] of words) {
    const found = places(query, pick, sections);
    assert.ok(found.slice(0, first ?? 3).includes(target), `“${query}” finds ${JSON.stringify(found.slice(0, 5))}, not ${target}`);
  }
};

test("everyday words, English", () => {
  check(
    [
      ["dark mode", "appearance/color-theme", 1],
      ["password", "account/password", 1],
      ["language", "appearance/ui-language", 1],
      ["notifications", "notifications", 1],
      ["font size", "appearance/text-size", 1],
      ["bigger text", "appearance/text-size", 1],
      ["delete account", "account/delete-account", 1],
      ["two factor", "account/two-factor", 1],
      ["2fa", "account/two-factor"],
      ["log out", "account/sign-out"],
      ["export", "data/export"],
      ["import", "data/import"],
      ["backup", "data/backups"],
      ["invite", "members/members", 1],
      ["storage", "usage/storage"],
      ["logo", "look/look-branding", 1],
      ["colours", "look/look-colours"],
      ["colors", "look/look-colours"],
      ["start page", "appearance/start-screen", 1],
      ["shortcuts", "appearance/keyboard-shortcuts", 1],
      ["hotkeys", "appearance/keyboard-shortcuts", 1],
      ["calendar", "connections/calendar"],
      ["API key", "api/tokens", 1],
      ["profile picture", "account/profile", 1],
      ["email", "account/email", 1],
      ["trash", "data/trash", 1],
      ["sidebar", "appearance/sidebar-tabs"],
      ["fingerprint", "account/passkeys", 1],
      ["install app", "devices/install-hint"],
      ["rename workspace", "workspace/identity", 1],
      ["version", "about/version", 1],
    ],
    (text) => text.en,
  );
});

test("everyday words, German", () => {
  check(
    [
      ["dark mode", "appearance/color-theme", 1],
      ["Dunkelmodus", "appearance/color-theme", 1],
      ["Passwort", "account/password", 1],
      ["Kennwort", "account/password", 1],
      ["Sprache", "appearance/ui-language", 1],
      ["Benachrichtigungen", "notifications", 1],
      ["Mitteilungen", "notifications"],
      ["Schriftgröße", "appearance/text-size", 1],
      ["Konto löschen", "account/delete-account", 1],
      ["Account löschen", "account/delete-account", 1],
      ["zwei Faktor", "account/two-factor", 1],
      ["ausloggen", "account/sign-out", 1],
      ["exportieren", "data/export"],
      ["importieren", "data/import"],
      ["Backup", "data/backups"],
      ["einladen", "members/members", 1],
      ["Speicher", "usage/storage"],
      ["Logo", "look/look-branding", 1],
      ["Farben", "look/look-colours"],
      ["Startseite", "appearance/start-screen", 1],
      ["Tastenkürzel", "appearance/keyboard-shortcuts", 1],
      ["Shortcuts", "appearance/keyboard-shortcuts", 1],
      ["Kalender", "connections/calendar"],
      ["API-Schlüssel", "api/tokens", 1],
      ["Profilbild", "account/profile", 1],
      ["E-Mail", "account/email", 1],
      ["Papierkorb", "data/trash", 1],
      ["Seitenleiste", "appearance/sidebar-tabs"],
      ["Fingerabdruck", "account/passkeys", 1],
      ["Arbeitsbereich umbenennen", "workspace/identity", 1],
    ],
    (text) => text.de,
  );
});

test("the administration does not push the person's own settings aside", () => {
  check(
    [
      ["password", "account/password", 1],
      ["two-factor", "account/two-factor"],
      ["notifications", "notifications", 1],
      ["users", "instance/users", 1],
      ["smtp", "instance/mail"],
    ],
    (text) => text.en,
    SETTINGS_SECTIONS,
  );
});

test("the best match comes first, whatever only contains the word last", () => {
  const found = places("theme", (text) => text.en);
  assert.equal(found[0], "appearance/color-theme");
  assert.ok(found.indexOf("appearance/themes") < found.indexOf("appearance/workspace-look") || !found.includes("appearance/workspace-look"));
  assert.deepEqual(places("e-mail", (text) => text.en), places("email", (text) => text.en));
  assert.deepEqual(places("xyzzy", (text) => text.en), []);
});

test("other languages find them through their catalogues", () => {
  const words: Record<string, Expect[]> = {
    fr: [["mode sombre", "appearance/color-theme", 1], ["mot de passe", "account/password"], ["langue", "appearance/ui-language", 1], ["supprimer le compte", "account/delete-account", 1], ["clé API", "api/tokens", 1]],
    es: [["modo oscuro", "appearance/color-theme", 1], ["contraseña", "account/password"], ["idioma", "appearance/ui-language", 1], ["clave API", "api/tokens", 1]],
    pt: [["modo escuro", "appearance/color-theme", 1], ["idioma", "appearance/ui-language", 1]],
    pl: [["tryb ciemny", "appearance/color-theme", 1], ["język", "appearance/ui-language", 1]],
    ru: [["тёмная тема", "appearance/color-theme", 1], ["язык", "appearance/ui-language", 1]],
    hi: [["डार्क मोड", "appearance/color-theme", 1], ["भाषा", "appearance/ui-language", 1]],
    ko: [["다크 모드", "appearance/color-theme", 1], ["언어", "appearance/ui-language", 1]],
    zh: [["深色模式", "appearance/color-theme", 1], ["忘记密码", "account/password"], ["语言", "appearance/ui-language", 1]],
    "zh-Hant": [["深色模式", "appearance/color-theme", 1], ["語言", "appearance/ui-language", 1]],
  };
  for (const [locale, list] of Object.entries(words)) {
    const catalogue = JSON.parse(readFileSync(`locales/${locale}.json`, "utf8")) as Record<string, string>;
    check(list, (text) => catalogue[text.en] || text.en);
  }
});
