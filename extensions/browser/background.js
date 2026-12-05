// Flowplan web clipper – background: the context menus "In Flowplan
// markieren" (selected text) and "Seite in Flowplan speichern" (the whole
// page), and the keyboard shortcut for highlights. Both go to the target and
// with the tags chosen last in the popup: selected text as a quote with a
// link to the page. Every result is shown in the page itself (and on the
// toolbar icon), errors as well (#913).
// Chromium runs this as a service worker (api.js via importScripts), Firefox
// as an event page (api.js listed before it in the manifest).
if (typeof importScripts === "function" && typeof FlowplanApi === "undefined") importScripts("api.js");
/* global FlowplanApi */
const { ext, msg, collect, save, choice, savedText, toast } = FlowplanApi;

// Created again on every install and update, so an update adds new entries.
async function createMenus() {
  try {
    await ext.contextMenus.removeAll();
  } catch {}
  ext.contextMenus.create({ id: "flowplan-highlight", title: msg("menuHighlight"), contexts: ["selection"] });
  ext.contextMenus.create({ id: "flowplan-save-page", title: msg("menuSavePage"), contexts: ["page"] });
}
ext.runtime.onInstalled.addListener(() => void createMenus());

async function badge(text, color) {
  try {
    await ext.action.setBadgeBackgroundColor({ color });
    await ext.action.setBadgeText({ text });
    setTimeout(() => void ext.action.setBadgeText({ text: "" }), 3000);
  } catch {}
}

async function done(tab, mode, result) {
  await badge(result && result.duplicate ? "=" : "✓", "#2f855a");
  await toast(tab, savedText(mode, result), "ok", result && result.url);
}

async function failed(tab, error) {
  console.warn("Flowplan:", error && error.message);
  await badge("!", "#c53030");
  let text = (error && error.message) || msg("errorNetwork");
  // A token that is invalid, expired or revoked (401) or may only read (403).
  if (error && (error.status === 401 || error.status === 403)) text = `${text} ${msg("errorSignInAgain")}`;
  await toast(tab, text, "error");
}

// Without a connection or a target the popup is where to choose one: it
// opens where the browser allows that, and the page says so in any case.
async function chosenTarget() {
  const stored = await ext.storage.local.get(["instance", "token"]);
  const { target, tags } = await choice();
  if (stored.instance && stored.token && target) return { target, tags };
  try {
    await ext.action.openPopup();
  } catch {}
  throw new Error(msg(stored.instance && stored.token ? "errorNoTargetMenu" : "errorNotConnectedMenu"));
}

async function highlight(tab, fallbackText) {
  try {
    const { target, tags } = await chosenTarget();
    let data;
    try {
      data = await collect(tab, "highlight");
    } catch {
      data = { url: tab.url, title: tab.title, html: "", text: fallbackText || "" };
    }
    if (!data.html && !data.text && fallbackText) data.text = fallbackText;
    if (!data.html && !data.text) throw new Error(msg("errorNoSelection"));
    await done(tab, "highlight", await save("highlight", data, target, { tags }));
  } catch (error) {
    await failed(tab, error);
  }
}

async function savePage(tab) {
  try {
    const { target, tags } = await chosenTarget();
    const data = await collect(tab, "page");
    await done(tab, "page", await save("page", data, target, { tags }));
  } catch (error) {
    await failed(tab, error);
  }
}

ext.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === "flowplan-highlight") void highlight(tab, info.selectionText);
  if (info.menuItemId === "flowplan-save-page") void savePage(tab);
});

ext.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "highlight-selection") return;
  const active = tab || (await ext.tabs.query({ active: true, currentWindow: true }))[0];
  if (active) void highlight(active);
});
