// db-dialect-scan: sqlite-only file – edits the SQLite file of the media instance.
// The website's two team clips (the start page's scroll story, public/demos/
// in flowplan-website): "chat" – a channel, a reaction, a reply in a thread
// and a mention – and "meeting" – plan a meeting, the device check, the call
// with its tiles and the minutes page. Raw 25 fps masters in MEDIA_DIR/raw
// like clips.mjs, then encode.sh makes the WebM, MP4 and WebP poster:
//
//   MEDIA_URL=http://127.0.0.1:3641 MEDIA_DATA=/dev/shm/media node scripts/site-media/team-clips.mjs [name …]
//   MEDIA_DIR=… bash scripts/site-media/encode.sh chat-de chat-de-dark chat-en chat-en-dark meeting-de meeting-de-dark meeting-en meeting-en-dark
//   WEBSITE=../flowplan-website node scripts/site-media/publish.mjs chat-de chat-de-dark chat-en chat-en-dark meeting-de meeting-de-dark meeting-en meeting-en-dark
//
// Names: chat- and meeting- × de|en × "" | -dark, 1280×800 like the other
// clips. Needs seed.mjs: the demo showcase of Lena (German) and Alex
// (English) gets Mia, Jonas and Noah from Mia's team as editors, chat,
// calls and scheduled meetings switched on (all three are opt-in per
// workspace), a fresh channel with a few messages and a meeting that is
// running now, which Jonas and Noah join with their camera off (initial
// tiles). The browser has Chromium's fake camera and microphone – no real
// people, no real devices. Every run starts the same: the channel is made
// anew and the meetings of earlier runs are cancelled.
//
// Not part of the weekly Site media workflow (calls need the fake devices
// and a second and third browser in the call); run it by hand when the
// chat or call UI has changed. The selectors follow the UI by its labels
// (German and English) – a label that changed fails that clip with
// <name>-failed.png in MEDIA_DIR/raw.
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromiumChannel } from "../chromium.mjs";
import { chromium, context, open, ids, sleep, glide, clickOn, center, typeText, record, pointerAt, cmd, get, post, CURSOR, DATA, DIR, PASSWORD } from "./lib.mjs";

if (!DATA) throw new Error("MEDIA_DATA: the instance's FLOWPLAN_DATA_DIR");
const require = createRequire(new URL("../../package.json", import.meta.url));
const { DatabaseSync } = require("node:sqlite");
const I = ids();
const only = process.argv.slice(2);
const sql = (fn) => {
  const db = new DatabaseSync(join(DATA, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=10000");
  try {
    return fn(db);
  } finally {
    db.close();
  }
};
const main = (page) => page.locator("main");
const tr = (lang) => (de, en) => (lang === "de" ? de : en);
const exact = (de, en) => new RegExp(`^(${de}|${en})$`);

// Chromium's fake camera (a moving test pattern) and microphone, allowed
// without asking.
const browser = await chromium.launch({
  channel: chromiumChannel,
  ...(!!process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }),
  args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const MEDIA = { extra: { permissions: ["camera", "microphone"] } };

// The showcase account of a language and its workspace.
const OWNER = { de: "lena", en: "alex" };
const TEAM = ["Mia", "Jonas", "Noah"];

// Mia's team as editors of the showcase workspace, chat, calls and
// scheduled meetings on. Once per language (repeats change nothing).
async function prepareWorkspace(page, lang) {
  const { workspace } = I[OWNER[lang]];
  sql((db) => {
    const add = db.prepare("INSERT OR IGNORE INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')");
    for (const name of TEAM) add.run(workspace, I.people[name]);
  });
  await cmd(page, { action: "workspace.modules", workspaceId: workspace, turnOn: ["chat", "calls", "scheduling"] });
  const space = sql((db) => db.prepare("SELECT space_id FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL LIMIT 1").get(workspace).space_id);
  return { workspace, space };
}

// A signed-in page of one of Mia's team (the team is not in ids.json's
// browser states; seed.mjs gave everyone PASSWORD).
async function teammate(name, lang, dark) {
  const ctx = await context(browser, { lang, dark, ...MEDIA });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120_000);
  await post(page, "auth/password", { email: `${name.toLowerCase()}@example.org`, password: PASSWORD });
  return { ctx, page };
}

// ---------------------------------------------------------------- chat
const CHANNEL = { de: "website-start", en: "website-launch" };

async function freshChannel(owner, lang, space) {
  const t = tr(lang);
  // The channel of an earlier run goes, so every variant starts the same.
  const old = sql((db) => db.prepare("SELECT id FROM chat_channels WHERE space_id=? AND name=?").all(space, CHANNEL[lang]));
  for (const { id } of old) await cmd(owner, { action: "chat.channel.delete", channelId: id }).catch((e) => console.warn("channel.delete", e.message));
  const { id } = await cmd(owner, { action: "chat.channel.create", spaceId: space, name: CHANNEL[lang], topic: t("Alles zum Start der neuen Website", "Everything about the new website's launch") });
  const jonas = await teammate("Jonas", lang, false);
  const noah = await teammate("Noah", lang, false);
  const mia = await teammate("Mia", lang, false);
  const send = async (who, text) => (await cmd(who.page, { action: "chat.send", channelId: id, text })).message.id;
  try {
    const first = await send(jonas, t("Die neue Startseite ist auf der Beta – schaut gern drüber 👀", "The new landing page is on the beta – take a look 👀"));
    await sleep(400);
    await send(noah, t("Pressemappe ist fertig, die Screenshots kommen heute Nachmittag.", "The press kit is ready, the screenshots follow this afternoon."));
    await sleep(400);
    const go = await send(mia, t("Super! Das Go/No-Go morgen um 10 bleibt.", "Great! The go/no-go tomorrow at 10 stays."));
    await cmd(jonas.page, { action: "chat.react", messageId: go, emoji: "👍" });
    await cmd(noah.page, { action: "chat.react", messageId: go, emoji: "👍" });
    return { id, first };
  } finally {
    await Promise.all([jonas.ctx.close(), noah.ctx.close(), mia.ctx.close()]);
  }
}

async function chatScene(page, lang) {
  const t = tr(lang);
  const { space } = await prepareWorkspace(page, lang);
  const { id } = await freshChannel(page, lang, space);
  await open(page, `chat/${id}`, 3000);
  const conversation = main(page);
  const message = (re) => conversation.locator(".chat-message").filter({ hasText: re }).first();
  const composer = conversation.locator(`textarea:not([aria-label="${t("Antworten", "Reply")}"])`).first();
  await composer.waitFor();
  return async () => {
    await sleep(900);
    // A reaction on Jonas's message.
    const jonas = message(/Beta|beta/);
    let c = await center(jonas);
    await glide(page, c.x + 120, c.y, 700);
    await sleep(350);
    await clickOn(page, jonas.getByRole("button", { name: exact("Reagieren", "React") }), 450);
    await sleep(350);
    await clickOn(page, page.getByRole("button", { name: exact("Mit 🎉 reagieren", "React with 🎉") }).first(), 450);
    await sleep(800);
    // A reply in its thread.
    c = await center(jonas);
    await glide(page, c.x + 160, c.y, 500);
    await sleep(300);
    await clickOn(page, jonas.getByRole("button", { name: exact("Im Thread antworten", "Reply in thread") }), 450);
    await sleep(900);
    // The composer is a combobox (its @ and # suggestions).
    const reply = page.getByRole("combobox", { name: exact("Antworten", "Reply") }).first();
    await clickOn(page, reply, 500);
    await typeText(page, t("Sieht richtig gut aus – zwei Kleinigkeiten notiere ich dir hier.", "Looks really good – I'll note two small things here."), 1500);
    await sleep(300);
    await page.keyboard.press("Enter");
    await sleep(1200);
    // A mention in the channel.
    await clickOn(page, composer, 600);
    await typeText(page, "@No", 350);
    await sleep(700);
    await page.keyboard.press("Enter");
    await sleep(250);
    await typeText(page, t(" kannst du die Pressemappe noch auf die neue Seite verlinken?", " could you link the press kit from the new page too?"), 1700);
    await sleep(350);
    await page.keyboard.press("Enter");
    await sleep(1500);
    await glide(page, 1150, 740, 600);
    // Long enough to read the result.
    await sleep(1500);
  };
}

// ---------------------------------------------------------------- meeting
const RUNNING = { de: "Launch-Abstimmung", en: "Launch sync" };
const PLANNED = { de: "Retro nach dem Launch", en: "Post-launch retro" };

// Local wall time in Berlin, as scheduling.create wants it (YYYY-MM-DDTHH:MM).
function berlin(ms) {
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
  return parts.replace(" ", "T");
}

async function cancelEarlier(page, workspace) {
  const now = Date.now();
  const list = await get(page, `scheduling/meetings?workspace=${workspace}&from=${now - 7 * 86_400_000}&to=${now + 60 * 86_400_000}`).catch(() => []);
  const meetings = Array.isArray(list) ? list : (list?.meetings ?? []);
  const ours = new Set([...Object.values(RUNNING), ...Object.values(PLANNED)]);
  for (const m of meetings) if (ours.has(m.title)) await cmd(page, { action: "scheduling.cancel", meetingId: m.id }).catch((e) => console.warn("cancel", e.message));
}

// The teammates join the running meeting's call with the camera off and
// stay in it while the clip is recorded.
async function joinWithoutCamera(name, lang, dark, meetingId) {
  const who = await teammate(name, lang, dark);
  await open(who.page, `meeting/${meetingId}`, 2500);
  await who.page.getByRole("button", { name: exact("Beitreten", "Join") }).first().click();
  const check = who.page.getByRole("region", { name: exact("Gerätetest", "Device check") });
  await check.waitFor();
  for (const label of [exact("Mit Kamera", "With camera"), exact("Mit Mikrofon", "With microphone")]) {
    const on = check.getByRole("button", { name: label });
    if (await on.count()) await on.click();
  }
  await check.getByRole("button", { name: exact("Beitreten", "Join") }).click();
  await who.page.getByRole("button", { name: exact("Auflegen", "Leave") }).first().waitFor({ timeout: 60_000 });
  return who;
}

let inCall = [];
async function meetingScene(page, lang, dark) {
  const t = tr(lang);
  const { workspace, space } = await prepareWorkspace(page, lang);
  await cancelEarlier(page, workspace);
  const start = Date.now() - 5 * 60_000;
  const running = await cmd(page, {
    action: "scheduling.create",
    workspaceId: workspace,
    spaceId: space,
    title: RUNNING[lang],
    agenda: t("Stand der Beta\nPressemappe\nGo/No-Go", "Beta status\nPress kit\nGo/no-go"),
    start: berlin(start - (start % 300_000)),
    timeZone: "Europe/Berlin",
    duration: 45,
    members: [I.people.Jonas, I.people.Noah],
    remindMin: 0,
  });
  inCall = [await joinWithoutCamera("Jonas", lang, dark, running.id), await joinWithoutCamera("Noah", lang, dark, running.id)];
  await open(page, "meetings", 3000);
  // The meeting dialog's code once, so the recording does not wait for it.
  await page.getByRole("button", { name: exact("Meeting planen", "Plan a meeting") }).first().click();
  await sleep(1500);
  await page.keyboard.press("Escape");
  await sleep(800);
  const act = async () => {
    await sleep(800);
    // Plan the retro: title, the team, invite.
    await clickOn(page, page.getByRole("button", { name: exact("Meeting planen", "Plan a meeting") }).first(), 600);
    await sleep(700);
    const dialog = page.getByRole("dialog");
    await clickOn(page, dialog.getByRole("textbox", { name: exact("Titel", "Title") }), 450);
    await typeText(page, PLANNED[lang], 900);
    await sleep(300);
    // The steps (modules/scheduling/ui/meeting-wizard.tsx): on to "Wer".
    await clickOn(page, dialog.getByRole("button", { name: exact("Weiter einrichten", "Continue setting up") }), 450);
    await sleep(400);
    await clickOn(page, dialog.getByRole("button", { name: exact("Weiter", "Next") }), 450);
    await sleep(400);
    const invited = dialog.getByRole("combobox", { name: exact("Eingeladen", "Invited") }).or(dialog.getByRole("textbox", { name: exact("Eingeladen", "Invited") })).first();
    if (await invited.count()) {
      await clickOn(page, invited, 450);
      await typeText(page, "Jon", 300);
      await sleep(600);
      await page.keyboard.press("Enter");
      await sleep(500);
    }
    await clickOn(page, dialog.getByRole("button", { name: exact("Jetzt planen", "Plan now") }), 600);
    await sleep(1600);
    // Into the running meeting: its page, then the device check.
    await clickOn(page, main(page).getByText(RUNNING[lang], { exact: true }).first(), 600);
    await sleep(1300);
    await clickOn(page, main(page).getByRole("button", { name: exact("Beitreten", "Join") }).first(), 600);
    const check = page.getByRole("region", { name: exact("Gerätetest", "Device check") });
    await check.waitFor();
    await sleep(2200);
    await clickOn(page, check.getByRole("button", { name: exact("Beitreten", "Join") }), 600);
    // The call: the fake camera beside Jonas's and Noah's initials.
    await page.getByRole("button", { name: exact("Auflegen", "Leave") }).first().waitFor({ timeout: 60_000 });
    await sleep(3500);
    // The minutes page, with the call still running.
    const minutes = page.getByRole("button", { name: exact("Protokoll", "Minutes") }).first();
    if (await minutes.isVisible().catch(() => false)) {
      await clickOn(page, minutes, 700);
      await sleep(2500);
    }
    await glide(page, 1150, 740, 600);
    await sleep(1200);
  };
  act.after = async () => {
    await Promise.allSettled([page.getByRole("button", { name: exact("Auflegen", "Leave") }).first().click()]);
    await sleep(1000);
  };
  return act;
}

const SCENES = { chat: chatScene, meeting: meetingScene };
const NAMES = Object.keys(SCENES).flatMap((s) =>
  ["de", "en"].flatMap((lang) => [false, true].map((dark) => ({ name: `${s}-${lang}${dark ? "-dark" : ""}`, who: OWNER[lang], lang, dark, scene: SCENES[s] }))),
);

for (const c of NAMES) {
  if (only.length && !only.includes(c.name)) continue;
  const ctx = await context(browser, { who: c.who, lang: c.lang, dark: c.dark, ...MEDIA });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.setDefaultTimeout(120_000);
  try {
    const act = await c.scene(page, c.lang, c.dark);
    pointerAt(page, 1100, 700);
    await page.mouse.move(1100, 700);
    await record(page, c.name, act);
    await act.after?.();
  } catch (e) {
    console.error(c.name, e.message.split("\n")[0]);
    await Promise.allSettled([page.screenshot({ path: join(DIR, "raw", `${c.name}-failed.png`) })]);
  }
  for (const who of inCall) await Promise.allSettled([who.ctx.close()]);
  inCall = [];
  await ctx.close();
}
await browser.close();
