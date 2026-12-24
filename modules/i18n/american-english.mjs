// British to American English for "English (US)" (en-US). The English texts
// in the code are British (-ise, colour, licence, tick); `npm run i18n` puts
// each of them through americanEnglish() and writes those that differ to
// locales/generated/en-US.json, which the app loads like any other catalogue
// (modules/i18n/i18n-catalogs-server.ts). Texts with values are matched there as
// patterns, so names and other content never pass through here.
//
// At runtime only our own texts outside the catalogues use it directly:
// release notes, starter templates and the sample space – never a text
// somebody wrote. Plain JavaScript: scripts/i18n.mjs reads it without tsx.
//
// tests/american-english.test.ts keeps American spellings out of the source
// texts and British ones out of what "en-US" shows. A word it does not know
// yet gets a line here.

const any = (list) => list.trim().split(/\s+/).join("|");

// Stems of verbs in -ise with their forms: organise, organiser, organisation.
export const ISE_STEMS = any(`
  anonym apolog author capital categor central critic crystall custom digit emphas equal familiar final formal
  general global harmon initial item legal local maxim memor minim mobil modern normal optim organ personal
  popular priorit pseudonym public random rational real recogn scrutin serial social special stabil standard
  summar symbol synchron token util virtual visual
`);
// Stems of words in -our: colour, favourite, neighbouring, behaviour.
export const OUR_STEMS = any("arm behavi cand clam col endeav fav flav harb hon hum lab neighb od rig rum sav splend vap vig");
// Verbs that double the l in British English only: cancelled, labelling.
export const DOUBLE_L = any("bevel cancel channel counsel dial duel equal fuel funnel initial label level marvel model panel pedal quarrel rival shovel signal spiral stencil swivel total travel tunnel unravel");
const PREFIX = "(?:un|re|dis|mis|pre|de|multi|bi|tri)?";

// [British, American]: whole words in lower case, "$1" as in replace(). The
// first that fits wins.
/** @type {[string, string][]} */
export const WORDS = [
  // Vocabulary, only what the texts really use.
  ["on holiday", "on vacation"],
  ["holiday request(s?)", "vacation request$1"],
  ["british spelling", "American spelling"],
  ["autumn", "fall"],
  ["(a|the) tick", "$1 check mark"],
  ["(un)?tick(s|ed|ing)?", "$1check$2"],
  // Spelling: families of words.
  [`(${PREFIX}(?:${ISE_STEMS}))is(e|ed|es|er|ers|ing|able|ation|ations|ational)`, "$1iz$2"],
  [`(${PREFIX}(?:${OUR_STEMS}))our(s|ed|ing|ful|less|able|ably|ite|ites|hood|al|ly)?`, "$1or$2"],
  [`(${PREFIX}(?:${DOUBLE_L}))l(ed|ing|ings|er|ers)`, "$1$2"],
  [`(${PREFIX})centre(s)?`, "$1center$2"],
  [`(${PREFIX})centred`, "$1centered"],
  [`(${PREFIX})centring`, "$1centering"],
  ["((?:milli|centi|deci|kilo|micro|nano)?(?:met|lit)|fib|theat|calib)re(s?)", "$1er$2"],
  ["(anal|paral|catal)ys(e|ed|er|ers|ing)", "$1yz$2"],
  // Spelling: single words.
  ["licence(s?)", "license$1"],
  ["practis(e|ed|es|ing)", "practic$1"],
  ["(def|off|pret)ence(s?)", "$1ense$2"],
  ["grey(s|ed|ing|ish|scale)?", "gray$1"],
  ["(cata|ana)logue(s?)", "$1log$2"],
  ["programme(s?)", "program$1"],
  ["(enrol|fulfil)(s|ment|ments)?", "$1l$2"],
  ["instalment(s?)", "installment$1"],
  ["skilful(ly)?", "skillful$1"],
  ["(judg|acknowledg)ement(s?)", "$1ment$2"],
  ["artefact(s?)", "artifact$1"],
  ["(learn|burn|dream)t", "$1ed"],
  ["spelt", "spelled"],
  ["whilst", "while"],
  ["amongst", "among"],
  ["(to|out|in|up|down)wards", "$1ward"],
  ["maths", "math"],
  ["cheque(s?)", "check$1"],
  ["aluminium", "aluminum"],
  ["ageing", "aging"],
  ["cosy", "cozy"],
];

// Not inside an identifier, path, attribute or address: "data-ticked",
// ".centre", "colour=", "{Licence}" stay.
const rules = WORDS.map(([british, american]) => ({
  find: new RegExp(`(?<![\\w./{$@&-])(?:${british})(?![\\w}=]|-?[_/]|\\.\\w)`, "gi"),
  whole: new RegExp(`^(?:${british})$`),
  american,
}));
// "Grey" → "Gray", "GREY" → "GRAY", "grey" → "gray".
const likeCase = (from, to) => (from === from.toUpperCase() ? to.toUpperCase() : from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);

const MONTHS = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const DATE = new RegExp(`\\b(\\d{1,2}) (${MONTHS})( \\d{4})?\\b`, "g");

/** @param {string} text */
export function americanEnglish(text) {
  // Search words of an entry ("licence license agpl") that hold both
  // spellings keep both.
  const words = /^[^\p{Lu}.,;:!?]+$/u.test(text) ? new Set(text.split(" ")) : null;
  let out = text;
  for (const { find, whole, american } of rules)
    out = out.replace(find, (match) => {
      const to = likeCase(match, match.toLowerCase().replace(whole, american));
      return words?.has(to) ? match : to;
    });
  // "26 November 2026" → "November 26, 2026", as Intl writes it for en-US.
  return out.replace(DATE, (_, day, month, year) => `${month === "Sept" ? "Sep" : month} ${day}${year ? `,${year}` : ""}`);
}
