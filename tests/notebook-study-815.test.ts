// #815: paper sizes and colours, pen styles, scratch-out, reading cards
// aloud and FSRS load balancing / easy days. Pure functions only.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as paper from "../modules/shared/notebook-paper";
import { isScratchOut, scratchOut, scratchedItems, styledPressures } from "../modules/notebooks/ink/pen-gestures";
import { cleanFavorite, sameFavorite } from "../modules/notebooks/ink/favorites";
import type { InkItem } from "../modules/shared/ink/model";
import { balanceDays, balanceMemory, balanceWindow, keepLoggedDue, pickDay, seededUnit, weekdayOf } from "../modules/study/fsrs/balance";
import { defaultParams, fsrsCardId, replay, schedule, type Memory } from "../modules/study/fsrs";
import { foldCard } from "../modules/study/study-actions";
import { addDays, daysBetween, studyDay, studyDayStart } from "../modules/study/study-day";
import { DEFAULT_DECK_OPTIONS, deckOptions, ownOptions, studyPrefsInput, studySettingsSchema } from "../modules/shared/study-schema";
import { pickVoice, speaksAuto, speechLang, speechText } from "../modules/study/study-speech";

// ---- Paper ----

test("paper: new sizes, own size and colours", () => {
  assert.deepEqual(paper.paperSize({ size: "a5", orientation: "portrait" }), { width: 419.53, height: 595.28 });
  assert.deepEqual(paper.paperSize({ size: "widescreen", orientation: "landscape" }), { width: 960, height: 540 });
  const square = paper.paperSize({ size: "square", orientation: "portrait" });
  assert.equal(square.width, square.height);
  const b5 = paper.paperSize({ size: "b5", orientation: "portrait" });
  assert.ok(Math.abs(b5.width / paper.MM - 176) < 0.1 && Math.abs(b5.height / paper.MM - 250) < 0.1);
  // Own size: kept with its measures, clamped; without them the size goes.
  assert.deepEqual(paper.cleanPaper({ size: "custom", custom: { width: 300, height: 99999 } }), { size: "custom", custom: { width: 300, height: 2880 } });
  assert.deepEqual(paper.cleanPaper({ size: "custom" }), {});
  assert.deepEqual(paper.paperSize({ size: "custom", orientation: "landscape", custom: { width: 300, height: 400 } }), { width: 400, height: 300 });
  assert.deepEqual(paper.paperSize({ size: "custom", orientation: "portrait" }), paper.SHEET_SIZES.a4);
  // A sheet of another size drops the notebook's own measures.
  const notebook = { ...paper.DEFAULT_PAPER, size: "custom" as const, custom: { width: 300, height: 400 } };
  assert.equal(paper.effectivePaper(notebook, { size: "a5" }).custom, undefined);
  assert.deepEqual(paper.effectivePaper(notebook, {}).custom, { width: 300, height: 400 });
  // Every colour has its tones; the layout keeps its geometry.
  for (const color of paper.PAPER_COLORS) {
    const layout = paper.paperLayout({ ...paper.DEFAULT_PAPER, color });
    assert.equal(layout.background, paper.PAPER_TONES[color].background);
    assert.equal(layout.marks.length, paper.paperLayout(paper.DEFAULT_PAPER).marks.length);
  }
  assert.deepEqual(paper.cleanPaper({ color: "cream", size: "a5" }), { color: "cream", size: "a5" });
  assert.deepEqual(paper.cleanPaper({ color: "pink" }), {});
});

// ---- Pen styles ----

const line = (n: number, p = 0.5) => Array.from({ length: n }, (_, i) => ({ x: i * 2, y: 0, p }));

test("pen styles: ballpoint one width, brush tapers, fountain unchanged", () => {
  const pts = line(30).map((pt, i) => ({ ...pt, p: 0.2 + (i % 5) * 0.15 }));
  assert.equal(styledPressures(pts, "fountain", 1.6), pts);
  assert.ok(styledPressures(pts, "ball", 1.6).every((p) => p.p === 0.5));
  const brush = styledPressures(line(40), "brush", 1.6);
  assert.ok(brush[0].p < 0.2 && brush[brush.length - 1].p < 0.2, "the ends taper");
  assert.equal(brush[20].p, 0.5, "the middle keeps an even pressure");
  // Pressure counts more with a brush.
  const hard = styledPressures(line(40, 0.8), "brush", 1.6)[20].p;
  assert.ok(hard > 0.8);
  // Favourites keep the style of a pen.
  const fav = cleanFavorite({ type: "pen", color: "#1f1f1f", width: 1.6, pen: "brush" });
  assert.equal(fav?.pen, "brush");
  assert.equal(cleanFavorite({ type: "highlighter", color: "#ffd43b", width: 14, pen: "brush" })?.pen, undefined);
  assert.equal(cleanFavorite({ type: "pen", color: "#1f1f1f", width: 1.6, pen: "fountain" })?.pen, undefined);
  assert.equal(sameFavorite(fav!, { type: "pen", color: "#1f1f1f", width: 1.6 }), false);
});

// ---- Scratch-out ----

// A zigzag over x 0…100 around y, `legs` legs.
function zigzag(legs: number, y = 50, width = 100) {
  const out: { x: number; y: number }[] = [];
  for (let l = 0; l < legs; l++)
    for (let s = 0; s <= 10; s++) {
      const f = s / 10;
      out.push({ x: l % 2 ? width * (1 - f) : width * f, y: y - 8 + l * 3 + f * 3 });
    }
  return out;
}
const stroke = (id: string, pts: { x: number; y: number }[]): InkItem => ({ id, type: "pen", color: "#1f1f1f", width: 1.6, points: pts.flatMap((p) => [p.x, p.y, 0.5]) });

test("scratch-out: a fast zigzag erases the strokes it covers, nothing else", () => {
  const word = stroke("word", line(40).map((p) => ({ x: 10 + p.x, y: 52 })));
  const other = stroke("other", line(40).map((p) => ({ x: 10 + p.x, y: 200 })));
  const text: InkItem = { id: "t", type: "text", color: "#1f1f1f", size: 12, x: 20, y: 48, text: "kept" };
  const items = [word, other, text];
  const scribble = zigzag(6);
  assert.equal(isScratchOut(scribble, 700), true);
  assert.deepEqual(scratchedItems(items, scribble, 3), ["word"]);
  assert.deepEqual(
    scratchOut(items, scribble, 700, 3)!.map((i) => i.id),
    ["other", "t"],
  );
  // Too slow, too few turns, a plain line, a tiny scribble: ink.
  assert.equal(isScratchOut(scribble, 4000), false);
  assert.equal(isScratchOut(zigzag(3), 300), false);
  assert.equal(isScratchOut(line(60), 200), false);
  assert.equal(isScratchOut(zigzag(6, 50, 4), 300), false);
  // Over nothing: stays as ink.
  assert.equal(scratchOut([other], scribble, 700, 3), null);
  // A stroke only partly under the zigzag stays.
  const long = stroke("long", line(150).map((p) => ({ x: p.x, y: 52 })));
  assert.deepEqual(scratchedItems([long], scribble, 3), []);
});

// ---- Reading aloud ----

test("speech: text of a side, language and autoplay", () => {
  assert.equal(speechText({ text: "Die **Hauptstadt** ist {{c1::Paris::Stadt}}.", formatted: true, cloze: { n: 1, reveal: false } }), "Die Hauptstadt ist Stadt.");
  assert.equal(speechText({ text: "{{c1::Paris}} und {{c2::Rom}}", cloze: { n: 1, reveal: false } }), "… und Rom");
  assert.equal(speechText({ text: "{{c1::Paris}}", cloze: { n: 1, reveal: true } }), "Paris");
  assert.equal(speechText({ html: "<p>x</p>" }, () => "  le  chat "), "le chat");
  const options = { ...DEFAULT_DECK_OPTIONS, speakFront: "fr", speakAuto: "back" as const };
  assert.equal(speechLang(options, "front", "de-DE"), "fr");
  assert.equal(speechLang(options, "back", "de-DE"), "de-DE");
  assert.equal(speaksAuto(options, "back"), true);
  assert.equal(speaksAuto(options, "front"), false);
  assert.equal(speaksAuto(undefined, "front"), false);
  const voices = [{ lang: "en-US" }, { lang: "fr-CA" }, { lang: "fr-FR", default: true }, { lang: "pt_BR" }];
  assert.equal(pickVoice(voices, "fr")?.lang, "fr-FR");
  assert.equal(pickVoice(voices, "fr-CA")?.lang, "fr-CA");
  assert.equal(pickVoice(voices, "pt-BR")?.lang, "pt_BR");
  assert.equal(pickVoice(voices, "ja"), null);
});

test("deck options: scheduling and speech options, own and deck", () => {
  const settings = studySettingsSchema.parse({ version: 1, front: { field: "a" }, back: { field: "b" } });
  assert.equal(settings.loadBalance, false);
  assert.deepEqual(settings.easyDays, []);
  assert.equal(settings.speakAuto, "off");
  assert.equal(studySettingsSchema.safeParse({ ...settings, speakFront: "<x>" }).success, false);
  assert.equal(studySettingsSchema.safeParse({ ...settings, easyDays: [0] }).success, false);
  assert.equal(studySettingsSchema.safeParse({ ...settings, speakFront: "zh-Hans-CN" }).success, true);
  const own = ownOptions('{"loadBalance":true,"easyDays":[7,6],"speakBack":"fr","speakAuto":"loud"}');
  assert.deepEqual(own, { loadBalance: true, easyDays: [7, 6], speakBack: "fr" });
  const options = deckOptions({ ...settings, speakFront: "de", audioAutoplay: true }, own);
  assert.equal(options.loadBalance, true);
  assert.equal(options.speakFront, "de");
  assert.equal(options.speakBack, "fr");
  assert.equal(options.audioAutoplay, true);
  assert.ok(studyPrefsInput.safeParse({ options: { easyDays: null, loadBalance: true } }).success);
});

// ---- Load balancing and easy days ----

const zone = "Europe/Berlin";
test("balance: window, days and seeded pick", () => {
  assert.equal(balanceWindow(1), 0);
  assert.equal(balanceWindow(2), 0);
  assert.equal(balanceWindow(3), 1);
  assert.equal(balanceWindow(10), 1);
  assert.equal(balanceWindow(40), 2);
  assert.equal(balanceWindow(1000), 7);
  assert.deepEqual(balanceDays("2026-12-02", 10), ["2026-12-11", "2026-12-12", "2026-12-13"]);
  // Capped by the maximum interval.
  assert.deepEqual(balanceDays("2026-12-02", 10, 10), ["2026-12-11", "2026-12-12"]);
  assert.equal(weekdayOf("2026-12-07"), 1);
  assert.equal(weekdayOf("2026-12-06"), 7);
  const u = seededUnit("x");
  assert.ok(u >= 0 && u < 1);
  assert.equal(seededUnit("x"), u);
  // A day already full is (almost) never chosen; deterministic per seed.
  const days = ["2026-12-11", "2026-12-12", "2026-12-13"];
  const load = (d: string) => (d === "2026-12-12" ? 100 : 0);
  for (let i = 0; i < 50; i++) assert.notEqual(pickDay("2026-12-12", days, load, { loadBalance: true, easyDays: [] }, `c${i}`), "2026-12-12");
  assert.equal(pickDay("2026-12-12", days, load, { loadBalance: true, easyDays: [] }, "c1"), pickDay("2026-12-12", days, load, { loadBalance: true, easyDays: [] }, "c1"));
  // Easy days without balancing: off the easy day to the nearest other one.
  assert.equal(pickDay("2026-12-12", days, () => 0, { loadBalance: false, easyDays: [6] }, "c"), "2026-12-11");
  assert.equal(pickDay("2026-12-11", days, () => 0, { loadBalance: false, easyDays: [6] }, "c"), "2026-12-11");
  assert.equal(pickDay("2026-12-12", ["2026-12-12"], () => 0, { loadBalance: false, easyDays: [6] }, "c"), "2026-12-12");
});

test("balance: due dates spread toward lighter days, easy days get fewer, memory unchanged", () => {
  const today = "2026-12-02";
  const base = (i: number): Memory => ({
    state: 2,
    step: 0,
    dueDay: addDays(today, 40),
    due: studyDayStart(addDays(today, 40), zone),
    stability: 40,
    difficulty: 5,
    reps: 4 + i,
    lapses: 0,
    lastReview: studyDayStart(today, zone) + 3_600_000,
  });
  // 3000 cards planned for the same day, the load updated as they land.
  const loads = new Map<string, number>([[addDays(today, 41), 40]]);
  const window = balanceDays(today, 40);
  assert.deepEqual(window, [addDays(today, 38), addDays(today, 39), addDays(today, 40), addDays(today, 41), addDays(today, 42)]);
  for (let i = 0; i < 3000; i++) {
    const before = base(i);
    const after = balanceMemory(before, today, (d) => loads.get(d) ?? 0, { loadBalance: true, easyDays: [] }, { cardId: fsrsCardId(`r${i}`, ""), zone });
    // Only the due date changes, within the window, at the start of its day.
    assert.deepEqual({ ...after, due: 0, dueDay: "" }, { ...before, due: 0, dueDay: "" });
    assert.ok(window.includes(after.dueDay!));
    assert.equal(after.due, studyDayStart(after.dueDay!, zone));
    loads.set(after.dueDay!, (loads.get(after.dueDay!) ?? 0) + 1);
  }
  const counts = window.map((d) => loads.get(d) ?? 0);
  // Spread over the window: no day more than 10 % from the mean (the day
  // with 40 before counts them too).
  const mean = counts.reduce((s, n) => s + n, 0) / counts.length;
  for (const n of counts) assert.ok(Math.abs(n - mean) / mean < 0.1, `even spread: ${counts.join(", ")}`);
  // Easy days: the Saturday in the window gets far fewer.
  const easyLoads = new Map<string, number>();
  for (let i = 0; i < 2000; i++) {
    const after = balanceMemory(base(i), today, (d) => easyLoads.get(d) ?? 0, { loadBalance: true, easyDays: [6] }, { cardId: fsrsCardId(`e${i}`, ""), zone });
    easyLoads.set(after.dueDay!, (easyLoads.get(after.dueDay!) ?? 0) + 1);
  }
  const saturday = window.find((d) => weekdayOf(d) === 6)!;
  const others = window.filter((d) => d !== saturday).map((d) => easyLoads.get(d) ?? 0);
  assert.ok((easyLoads.get(saturday) ?? 0) < Math.min(...others) * 0.5, `easy day: ${window.map((d) => easyLoads.get(d) ?? 0).join(", ")}`);
  // Learning cards, short intervals and switched off: unchanged.
  const learning: Memory = { ...base(0), state: 1, dueDay: null };
  assert.equal(balanceMemory(learning, today, () => 0, { loadBalance: true, easyDays: [] }, { cardId: "c#", zone }), learning);
  const short = { ...base(0), dueDay: addDays(today, 2), due: studyDayStart(addDays(today, 2), zone) };
  assert.equal(balanceMemory(short, today, () => 0, { loadBalance: true, easyDays: [1, 2, 3, 4, 5, 6] }, { cardId: "c#", zone }), short);
  assert.deepEqual(balanceMemory(base(0), today, () => 0, { loadBalance: false, easyDays: [] }, { cardId: "c#", zone }), base(0));
});

test("balance: replays keep the logged due day, FSRS state stays exact", () => {
  const params = { ...defaultParams, fuzz: true };
  const id = fsrsCardId("row", "");
  const t0 = Date.UTC(2026, 0, 10, 12);
  const reviews = [
    { id: "a", rating: 3 as const, reviewedAt: t0, zone },
    { id: "b", rating: 3 as const, reviewedAt: t0 + 86_400_000, zone },
    { id: "c", rating: 3 as const, reviewedAt: t0 + 6 * 86_400_000, zone },
    { id: "d", rating: 3 as const, reviewedAt: t0 + 30 * 86_400_000, zone },
  ];
  const plain = replay(id, reviews, params)!;
  assert.equal(plain.state, 2);
  // The last rating moved by a day within its window, as logged.
  const window = balanceWindow(daysBetween(studyDay(plain.lastReview, zone), plain.dueDay!));
  assert.ok(window >= 1);
  const moved = addDays(plain.dueDay!, 1);
  const logged = reviews.map((r, i) => (i === reviews.length - 1 ? { ...r, due: studyDayStart(moved, zone) } : r));
  const kept = replay(id, logged, params)!;
  assert.equal(kept.dueDay, moved);
  assert.deepEqual({ ...kept, due: 0, dueDay: "" }, { ...plain, due: 0, dueDay: "" });
  assert.equal(foldCard(id, logged, [], params)!.dueDay, moved);
  // The next rating counts its elapsed days from the review, not the due day.
  const later = t0 + 60 * 86_400_000;
  assert.deepEqual(schedule(kept, 3, later, params, { zone }, id).memory.stability, schedule(plain, 3, later, params, { zone }, id).memory.stability);
  // A logged day outside the window (another history) is not taken.
  const far = { ...plain, lastReview: plain.lastReview };
  assert.equal(keepLoggedDue(far, studyDayStart(addDays(plain.dueDay!, 30), zone), zone), far);
  assert.equal(keepLoggedDue(far, null, zone), far);
});
