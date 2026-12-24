// Which titles go together ("Verwandte Seiten"): by the words they share
// and how rare those are, not by "the" and "with".
import { test } from "node:test";
import assert from "node:assert/strict";
import { titleMatch, titleWords, wordWeight } from "../modules/documents/title-words";

// The weights of a title's words in a workspace whose titles are `all`.
const weights = (title: string, all: string[]) =>
  new Map(titleWords(title).map((w) => [w, wordWeight(w, all.filter((t) => titleWords(t).join(" ").includes(w)).length, all.length)]));
const related = (title: string, all: string[]) => all.filter((t) => t !== title && titleMatch(weights(title, all), t) > 0).sort();

const english = [
  "Trip to Lisbon with the whole family",
  "Lisbon: hotels and restaurants",
  "Revise the documentation",
  "Clean the whole house with the kids",
  "Product roadmap",
  "Roadmap 2027",
  "Budget 2027",
  "Team handbook",
  "Meeting notes: website relaunch",
  "Website relaunch checklist",
  "Meeting notes: hiring",
  "Meeting notes: quarterly review",
  "Meeting notes: office move",
  "Reading list",
  "What we learned from the last sprint",
  "Untitled",
  "New page",
];
const german = [
  "Reise nach Lissabon mit der ganzen Familie",
  "Packliste Lissabon",
  "Die Dokumentation überarbeiten",
  "Das ganze Haus mit den Kindern putzen",
  "Projektplan Website",
  "Projekt Website: offene Fragen",
  "Rechnung 2027",
  "Urlaub 2027",
  "Protokoll Vorstandssitzung",
  "Protokoll Elternabend",
  "Protokoll Teamrunde",
  "Protokoll Jahresplanung",
  "Leseliste",
  "Neue Seite",
  "Ohne Titel",
];

test("English: what shares a telling word goes together, common words do not count", () => {
  assert.deepEqual(related("Trip to Lisbon with the whole family", english), ["Lisbon: hotels and restaurants"]);
  assert.deepEqual(related("Website relaunch checklist", english), ["Meeting notes: website relaunch"]);
  assert.deepEqual(related("Product roadmap", english), ["Roadmap 2027"]);
  assert.deepEqual(related("Revise the documentation", english), []);
  assert.deepEqual(related("What we learned from the last sprint", english), []);
  // A shared year alone is no topic, a placeholder neither.
  assert.deepEqual(related("Budget 2027", english), []);
  assert.deepEqual(related("Untitled", english), []);
  assert.deepEqual(related("New page", english), []);
});

test("German: the same, with compounds", () => {
  assert.deepEqual(related("Reise nach Lissabon mit der ganzen Familie", german), ["Packliste Lissabon"]);
  assert.deepEqual(related("Projekt Website: offene Fragen", german), ["Projektplan Website"]);
  assert.deepEqual(related("Die Dokumentation überarbeiten", german), []);
  assert.deepEqual(related("Rechnung 2027", german), []);
  assert.deepEqual(related("Ohne Titel", german), []);
});

test("a word many titles have connects less the more there are", () => {
  const many = (n: number) => ["Protokoll Vorstand", ...Array.from({ length: n }, (_, i) => `Protokoll ${String.fromCharCode(97 + (i % 26)).repeat(5)}${i}`), ...Array.from({ length: 20 }, (_, i) => `Thema ${i} ${"x".repeat(4 + i)}`)];
  assert.ok(wordWeight("protokoll", 2, 100) > wordWeight("protokoll", 40, 100));
  assert.equal(wordWeight("protokoll", 100, 100), 0);
  assert.deepEqual(related("Protokoll Vorstand", many(40)), []);
});

test("a rare word connects a long title as well", () => {
  const all = [...english, ...Array.from({ length: 30 }, (_, i) => `Topic ${"abcdefghijklmnopqrstuvwxyzäöüß"[i].repeat(5)}`)];
  const long = "Trip to Lisbon with the whole family in spring 2027 – ideas, budget and bookings";
  assert.deepEqual(related(long, [...all.slice(1), long]), ["Budget 2027", "Lisbon: hotels and restaurants"]);
});

test("languages without spaces: by their words", () => {
  const chinese = ["里斯本旅行计划", "里斯本酒店", "会议记录", "修改文档", "项目预算", "产品路线图", "无标题", "新页面", "读书清单"];
  assert.deepEqual(related("里斯本旅行计划", chinese), ["里斯本酒店"]);
  assert.deepEqual(related("修改文档", chinese), []);
  assert.deepEqual(related("无标题", chinese), []);
  const japanese = ["リスボン旅行の計画", "リスボンのホテル", "会議の議事録", "予算の一覧"];
  assert.deepEqual(related("リスボン旅行の計画", japanese), ["リスボンのホテル"]);
});

test("other languages: their common words do not count either", () => {
  const titles = ["Voyage à Lisbonne avec toute la famille", "Hôtels pour Lisbonne", "Nettoyer toute la maison avec les enfants", "Поездка в Лиссабон для всей семьи", "Отели: Лиссабон", "План для всей команды", "Viaje a Lisboa con toda la familia", "Hoteles para Lisboa", "Limpiar toda la casa con los niños"];
  assert.deepEqual(related(titles[0], titles), [titles[1]]);
  assert.deepEqual(related(titles[3], titles), [titles[4]]);
  assert.deepEqual(related(titles[6], titles), [titles[7]]);
});
