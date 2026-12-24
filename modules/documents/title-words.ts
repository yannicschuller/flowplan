// How alike two titles are, for "Verwandte Seiten" (modules/documents/related-pages.ts):
// the words they share, weighed by how rare each is among the workspace's
// titles, against all the words they have. Common words of the languages
// Flowplan speaks count for nothing, so "Trip to Lisbon with the whole
// family" does not go with "Revise the documentation".
import { fold, questionTerms } from "@/modules/shared/chunks";

// Words that say nothing about a title's topic, folded (modules/shared/chunks.ts,
// where German, English and the scripts without spaces have theirs), three
// letters or more; and the words of a placeholder ("Neue Seite", "Untitled").
const COMMON = new Set(
  fold(
    "neu neue neuer neues neuen alt alte alter altes ganz ganze ganzer ganzes ganzen gesamt gesamte gute guter gutes gross grosse klein kleine erste erster erstes zweite teil titel bzw etc usw per pro ohne gegen seit statt trotz wegen beim " +
      "new old whole entire total good great big small first second last part title untitled etc per via vs without against upon within every lot " +
      // French
      "les des une uns aux avec sans pour par dans sur sous entre vers chez depuis pendant que qui quoi dont est sont etre avoir ont pas plus moins tout toute tous toutes nos notre vos votre mes mon ses son leur leurs cette ces cet nouveau nouvelle nouveaux nouvelles titre comme mais " +
      // Spanish
      "los las una unos unas del con sin por para entre desde hasta sobre bajo que quien cual como cuando donde esta este esto estos estas son ser estar hay mas menos todo toda todos todas nuestro nuestra nuevo nueva nuevos nuevas sus mis titulo pero " +
      // Portuguese
      "uma uns umas dos das nos nas pelo pela com sem para por entre desde ate sobre sob que quem qual como quando onde isto isso estes estas sao ser estar mais menos todo toda todos todas nosso nossa novo nova novos novas seu sua seus suas meu minha titulo mas " +
      // Polish
      "dla bez pod nad przez przed przy oraz lub albo ale czy jak jest sa byc nie tak ten tym tej tego tych sie ich jego jej nasz nasza nasze moj moja moje wszystkie caly cala cale nowy nowa nowe tytul od do " +
      // Russian
      "для без под над при про через перед после между или как что это этот эта эти его еще все всех весь вся всей наш наша наши мой моя мои новый новая новое новые название они она оно был была были есть нет " +
      // Hindi
      "और का के की को में से पर है हैं था थे थी यह वह ये वे एक इस उस इन उन नहीं लिए साथ तक भी या हो कर नया नई नए सभी शीर्षक बिना",
  ).split(" "),
);
const SEGMENTED_COMMON = new Set("无标题 無標題 标题 標題 新建 新 页面 頁面".split(" "));

// The words of a title that carry its topic, folded, at most twelve.
export const titleWords = (title: string) => questionTerms(title).filter((w) => !COMMON.has(w) && !SEGMENTED_COMMON.has(w));

const NUMBER = /^[\p{N}_-]+$/u;
const SPACELESS = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}]/u;

// How much a word says, from 0 to 1: a word every title has nothing, one
// only this title has everything. `count`: the titles with it, of `total`.
// A number ("2027") says little by itself. In a small workspace three titles
// with a word are no sign of a common one: it counts as SMALL.
const SMALL = 50;
export function wordWeight(word: string, count: number, total: number) {
  const all = Math.max(total, SMALL);
  const rarity = Math.min(1, Math.max(0, Math.log(all / Math.max(1, count)) / Math.log(all)));
  return NUMBER.test(word) ? rarity * 0.2 : rarity;
}

// Whether two words are the same: equal, or the shorter one at the start or
// the end of the longer ("Projekt" in "Projektplan", "invoice" in
// "invoices"), from four letters on; without spaces, anywhere in it.
function sameWord(a: string, b: string) {
  if (a === b) return 1;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (SPACELESS.test(short)) return long.includes(short) ? 1 : 0;
  if ([...short].length < 4 || NUMBER.test(short) || !(long.startsWith(short) || long.endsWith(short))) return 0;
  return [...short].length > 4 || long.length - short.length <= 2 ? 0.8 : 0.5;
}

// The least the shared words weigh, and their least share of both titles;
// a rare one ("Lisbon") connects long titles, too.
export const TITLE_MATCH = { weight: 0.45, share: 0.25, rare: 0.75, rareShare: 0.12 };

// From 0 (nothing fits) to 1 (the same words). `words`: the open page's with
// their weights; a word only the other title has weighs fully, as nothing is
// known about it. Below the minimum it is 0: the words they share must say
// something themselves (one word half of the workspace has is not enough) and
// make up a good part of both titles, or be the whole other one.
export function titleMatch(words: ReadonlyMap<string, number>, other: string): number {
  const theirs = titleWords(other);
  if (!words.size || !theirs.length) return 0;
  const left = new Set(theirs);
  let own = 0,
    shared = 0,
    taken = 0,
    rarest = 0;
  for (const [word, weight] of words) {
    own += weight;
    let best = "",
      fit = 0;
    for (const w of left) {
      const same = sameWord(word, w);
      if (same > fit) [best, fit] = [w, same];
    }
    if (!fit) continue;
    left.delete(best);
    shared += weight * fit;
    taken += weight;
    rarest = Math.max(rarest, weight * fit);
  }
  const rest = [...left].reduce((sum, w) => sum + (NUMBER.test(w) ? 0.2 : 1), 0);
  const share = (2 * shared) / (own + taken + rest || 1);
  const enough = rarest >= TITLE_MATCH.rare ? TITLE_MATCH.rareShare : TITLE_MATCH.share;
  if (shared < TITLE_MATCH.weight || (share < enough && left.size)) return 0;
  return Math.min(1, share);
}
