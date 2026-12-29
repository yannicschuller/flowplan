// The name a page without one has: "Ohne Titel" in the language of the
// person who made it. It is stored like a name, because lists, links, the
// API, exports and the apps all show a page by its title; there is no page
// with an empty one (`page.create` and `page.update` refuse it). A title
// field shows it as what it stands for: empty, with "Ohne Titel" as its
// placeholder, so that nobody writes behind it.
// tests/untitled.test.ts keeps the list in step with the catalogues.
export const UNTITLED = new Set(["Ohne Titel", "Untitled", "Sin título", "Sans titre", "शीर्षकहीन", "제목 없음", "Bez tytułu", "Sem título", "Без названия", "未命名"]);

// What the title field of a page holds.
export const titleInField = (title: string) => (UNTITLED.has(title.trim()) ? "" : title);
