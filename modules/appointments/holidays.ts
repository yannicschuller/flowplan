// Public holidays (#1667), worked out here from their rules: fixed days,
// days counted from Easter and "the third Monday of". No other service and
// no package – the one with these countries brings about 10 MB and data under
// a licence of its own. Only what holds for a whole country or region;
// days of single towns, half days and days a government sets anew every
// year are left out (docs/content/docs/appointments.md says so). A country
// or region more is a line in COUNTRIES. Pure (tests/appointments-holidays.test.ts).

// Names every country shares have a key and are translated
// (modules/appointments/ui/labels.ts); the others keep their own name.
export const HOLIDAY_KEYS = [
  "new-year", "epiphany", "saint-joseph", "maundy-thursday", "good-friday", "easter-sunday", "easter-monday", "labour-day", "ascension",
  "whit-sunday", "whit-monday", "corpus-christi", "assumption", "national-day", "reformation", "all-saints", "immaculate", "christmas-eve", "christmas", "second-christmas",
] as const;
export type HolidayKey = (typeof HOLIDAY_KEYS)[number];
export type Holiday = { date: string; name: string };

// When: "MM-DD"; "E+39" days from Easter Sunday; "5/-1/1" the last Monday
// of May (month/which/weekday, Monday is 1); "11-23<3" the Wednesday before
// 23 November; "06-20>6" the Saturday on or after 20 June; "9/1/7+4" days
// after such a day. A "~" in front: on a weekend another day is off as well
// (`moves` of the country). Regions: only there; without any it holds everywhere.
type Rule = [when: string, name: string, regions?: string];
type Country = { regions?: Record<string, string>; moves?: "next" | "nearest"; rules: Rule[] };

const CHRISTIAN: Rule[] = [["E+1", "easter-monday"], ["E+39", "ascension"], ["E+50", "whit-monday"]];
const CHRISTMAS: Rule[] = [["12-25", "christmas"], ["12-26", "second-christmas"]];
export const COUNTRIES = Object.fromEntries<Country>(Object.entries<Country>({
  DE: {
    regions: { BW: "Baden-Württemberg", BY: "Bayern", BE: "Berlin", BB: "Brandenburg", HB: "Bremen", HH: "Hamburg", HE: "Hessen", MV: "Mecklenburg-Vorpommern", NI: "Niedersachsen", NW: "Nordrhein-Westfalen", RP: "Rheinland-Pfalz", SL: "Saarland", SN: "Sachsen", ST: "Sachsen-Anhalt", SH: "Schleswig-Holstein", TH: "Thüringen" },
    rules: [
      ["01-01", "new-year"], ["01-06", "epiphany", "BW BY ST"], ["03-08", "Internationaler Frauentag", "BE MV"], ["E-2", "good-friday"], ["E+0", "easter-sunday", "BB"], ...CHRISTIAN, ["E+49", "whit-sunday", "BB"],
      ["05-01", "labour-day"], ["E+60", "corpus-christi", "BW BY HE NW RP SL"], ["08-15", "assumption", "SL"], ["09-20", "Weltkindertag", "TH"], ["10-03", "Tag der Deutschen Einheit"],
      ["10-31", "reformation", "BB HB HH MV NI SN ST SH TH"], ["11-01", "all-saints", "BW BY NW RP SL"], ["11-23<3", "Buß- und Bettag", "SN"], ...CHRISTMAS,
    ],
  },
  AT: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ...CHRISTIAN, ["05-01", "labour-day"], ["E+60", "corpus-christi"], ["08-15", "assumption"], ["10-26", "national-day"], ["11-01", "all-saints"], ["12-08", "immaculate"], ...CHRISTMAS] },
  CH: {
    regions: { AG: "Aargau", AI: "Appenzell Innerrhoden", AR: "Appenzell Ausserrhoden", BE: "Bern", BL: "Basel-Landschaft", BS: "Basel-Stadt", FR: "Fribourg", GE: "Genève", GL: "Glarus", GR: "Graubünden", JU: "Jura", LU: "Luzern", NE: "Neuchâtel", NW: "Nidwalden", OW: "Obwalden", SG: "St. Gallen", SH: "Schaffhausen", SO: "Solothurn", SZ: "Schwyz", TG: "Thurgau", TI: "Ticino", UR: "Uri", VD: "Vaud", VS: "Valais", ZG: "Zug", ZH: "Zürich" },
    rules: [
      ["01-01", "new-year"], ["01-02", "Berchtoldstag", "AG BE GL JU LU OW SH TG VD ZG"], ["01-06", "epiphany", "SZ TI UR"], ["03-01", "Instauration de la République", "NE"], ["03-19", "saint-joseph", "NW SZ TI UR VS"],
      // The first Thursday of April, a week later when that is Maundy Thursday.
      ["04-01>4", "Näfelser Fahrt", "GL"],
      ["E-2", "good-friday", "AG AI AR BE BL BS FR GE GL GR JU LU NE NW OW SG SH SO SZ TG UR VD ZG ZH"], ["E+1", "easter-monday", "AG AI AR BE BL BS FR GE GL GR JU LU NW OW SG SH SO SZ TG TI UR VD ZG ZH"],
      ["05-01", "labour-day", "BL BS JU NE SH TG TI ZH"], ["E+39", "ascension"], ["E+50", "whit-monday", "AG AI AR BE BL BS FR GE GL GR JU LU NW OW SG SH SO SZ TG TI UR VD ZG ZH"],
      ["E+60", "corpus-christi", "AI FR JU LU NW OW SO SZ TI UR VS ZG"], ["06-23", "Indépendance jurassienne", "JU"], ["06-29", "Santi Pietro e Paolo", "TI"], ["08-01", "national-day"],
      ["08-15", "assumption", "AI FR JU LU NW OW SO SZ TI UR VS ZG"], ["9/1/7+4", "Jeûne genevois", "GE"], ["9/3/7+1", "Lundi du Jeûne fédéral", "VD"], ["09-22", "Mauritiustag", "AI"], ["09-25", "Bruderklausenfest", "OW"],
      ["11-01", "all-saints", "AI FR GL JU LU NW OW SG SO SZ TI UR VS ZG"], ["12-08", "immaculate", "AI FR LU NW OW SZ TI UR VS ZG"], ["12-25", "christmas"],
      ["12-26", "second-christmas", "AG AI AR BE BL BS GL GR LU NW OW SG SH SO SZ TG TI UR ZG ZH"], ["12-31", "Restauration de la République", "GE"],
    ],
  },
  LI: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E-2", "good-friday"], ...CHRISTIAN, ["05-01", "labour-day"], ["E+60", "corpus-christi"], ["08-15", "national-day"], ["09-08", "Mariä Geburt"], ["11-01", "all-saints"], ["12-08", "immaculate"], ...CHRISTMAS] },
  FR: {
    regions: { AM: "Alsace-Moselle" },
    rules: [["01-01", "new-year"], ["E-2", "good-friday", "AM"], ...CHRISTIAN, ["05-01", "labour-day"], ["05-08", "Victoire 1945"], ["07-14", "national-day"], ["08-15", "assumption"], ["11-01", "all-saints"], ["11-11", "Armistice 1918"], ["12-25", "christmas"], ["12-26", "second-christmas", "AM"]],
  },
  LU: { rules: [["01-01", "new-year"], ...CHRISTIAN, ["05-01", "labour-day"], ["05-09", "Journée de l’Europe"], ["06-23", "national-day"], ["08-15", "assumption"], ["11-01", "all-saints"], ...CHRISTMAS] },
  BE: { rules: [["01-01", "new-year"], ...CHRISTIAN, ["05-01", "labour-day"], ["07-21", "national-day"], ["08-15", "assumption"], ["11-01", "all-saints"], ["11-11", "Wapenstilstand / Armistice"], ["12-25", "christmas"]] },
  // The King's birthday: the Saturday before when it is a Sunday.
  NL: { rules: [["01-01", "new-year"], ["E+0", "easter-sunday"], ...CHRISTIAN, ["E+49", "whit-sunday"], ["04-27-", "Koningsdag"], ...CHRISTMAS] },
  IT: {
    regions: { BZ: "Alto Adige / Südtirol" },
    rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E+0", "easter-sunday"], ["E+1", "easter-monday"], ["04-25", "Festa della Liberazione"], ["05-01", "labour-day"], ["E+50", "whit-monday", "BZ"], ["06-02", "Festa della Repubblica"], ["08-15", "assumption"], ["10-04", "San Francesco d’Assisi"], ["11-01", "all-saints"], ["12-08", "immaculate"], ...CHRISTMAS],
  },
  ES: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E-2", "good-friday"], ["05-01", "labour-day"], ["08-15", "assumption"], ["10-12", "national-day"], ["11-01", "all-saints"], ["12-06", "Día de la Constitución"], ["12-08", "immaculate"], ["12-25", "christmas"]] },
  PT: { rules: [["01-01", "new-year"], ["E-2", "good-friday"], ["E+0", "easter-sunday"], ["04-25", "Dia da Liberdade"], ["05-01", "labour-day"], ["E+60", "corpus-christi"], ["06-10", "Dia de Portugal"], ["08-15", "assumption"], ["10-05", "Implantação da República"], ["11-01", "all-saints"], ["12-01", "Restauração da Independência"], ["12-08", "immaculate"], ["12-25", "christmas"]] },
  PL: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E+0", "easter-sunday"], ["E+1", "easter-monday"], ["05-01", "labour-day"], ["05-03", "Święto Konstytucji 3 Maja"], ["E+49", "whit-sunday"], ["E+60", "corpus-christi"], ["08-15", "assumption"], ["11-01", "all-saints"], ["11-11", "Narodowe Święto Niepodległości"], ["12-24", "christmas-eve"], ...CHRISTMAS] },
  CZ: { rules: [["01-01", "new-year"], ["E-2", "good-friday"], ["E+1", "easter-monday"], ["05-01", "labour-day"], ["05-08", "Den vítězství"], ["07-05", "Den slovanských věrozvěstů Cyrila a Metoděje"], ["07-06", "Den upálení mistra Jana Husa"], ["09-28", "Den české státnosti"], ["10-28", "Den vzniku samostatného československého státu"], ["11-17", "Den boje za svobodu a demokracii"], ["12-24", "christmas-eve"], ...CHRISTMAS] },
  DK: { rules: [["01-01", "new-year"], ["E-3", "maundy-thursday"], ["E-2", "good-friday"], ["E+0", "easter-sunday"], ...CHRISTIAN, ["E+49", "whit-sunday"], ...CHRISTMAS] },
  NO: { rules: [["01-01", "new-year"], ["E-3", "maundy-thursday"], ["E-2", "good-friday"], ["E+0", "easter-sunday"], ...CHRISTIAN, ["E+49", "whit-sunday"], ["05-01", "labour-day"], ["05-17", "Grunnlovsdagen"], ...CHRISTMAS] },
  SE: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E-2", "good-friday"], ["E+0", "easter-sunday"], ["E+1", "easter-monday"], ["05-01", "labour-day"], ["E+39", "ascension"], ["E+49", "whit-sunday"], ["06-06", "national-day"], ["06-20>6", "Midsommardagen"], ["10-31>6", "all-saints"], ...CHRISTMAS] },
  FI: { rules: [["01-01", "new-year"], ["01-06", "epiphany"], ["E-2", "good-friday"], ["E+0", "easter-sunday"], ["E+1", "easter-monday"], ["05-01", "labour-day"], ["E+39", "ascension"], ["E+49", "whit-sunday"], ["06-20>6", "Juhannuspäivä"], ["10-31>6", "all-saints"], ["12-06", "Itsenäisyyspäivä"], ...CHRISTMAS] },
  GB: {
    regions: { EAW: "England and Wales", NIR: "Northern Ireland", SCT: "Scotland" },
    moves: "next",
    rules: [
      ["~01-01", "new-year"], ["~01-02", "2nd January", "SCT"], ["~03-17", "St Patrick’s Day", "NIR"], ["E-2", "good-friday"], ["E+1", "easter-monday", "EAW NIR"], ["5/1/1", "Early May bank holiday"], ["5/-1/1", "Spring bank holiday"],
      ["~07-12", "Battle of the Boyne", "NIR"], ["8/1/1", "Summer bank holiday", "SCT"], ["8/-1/1", "Summer bank holiday", "EAW NIR"], ["~11-30", "St Andrew’s Day", "SCT"], ["~12-25", "christmas"], ["~12-26", "second-christmas"],
    ],
  },
  IE: { rules: [["01-01", "new-year"], ["02-00", "St Brigid’s Day"], ["03-17", "St Patrick’s Day"], ["E+1", "easter-monday"], ["5/1/1", "May bank holiday"], ["6/1/1", "June bank holiday"], ["8/1/1", "August bank holiday"], ["10/-1/1", "October bank holiday"], ...CHRISTMAS] },
  US: {
    moves: "nearest",
    rules: [["~01-01", "new-year"], ["1/3/1", "Martin Luther King Jr. Day"], ["2/3/1", "Washington’s Birthday"], ["5/-1/1", "Memorial Day"], ["~06-19", "Juneteenth"], ["~07-04", "Independence Day"], ["9/1/1", "Labor Day"], ["10/2/1", "Columbus Day"], ["~11-11", "Veterans Day"], ["11/4/4", "Thanksgiving Day"], ["~12-25", "christmas"]],
  },
}));
export const COUNTRY_CODES = Object.keys(COUNTRIES);
export const regionsOf = (country: string): Record<string, string> => (Object.hasOwn(COUNTRIES, country) ? (COUNTRIES[country].regions ?? {}) : {});

const DAY = 86_400_000;
const utc = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const weekday = (ms: number) => new Date(ms).getUTCDay() || 7;
const onOrAfter = (ms: number, day: number) => ms + ((day - weekday(ms) + 7) % 7) * DAY;

// Easter Sunday of the Gregorian calendar (Meeus/Jones/Butcher).
export function easter(year: number): number {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100,
    h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30,
    l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  return utc(year, 3, 22 + h + l - 7 * m);
}

function dayOfRule(when: string, year: number): number {
  const fromEaster = /^E([+-]\d+)$/.exec(when);
  if (fromEaster) return easter(year) + Number(fromEaster[1]) * DAY;
  const nth = /^(\d+)\/(-?\d)\/(\d)(?:\+(\d+))?$/.exec(when);
  if (nth) {
    const [month, which, day, plus] = nth.slice(1).map((x) => Number(x ?? 0));
    const first = onOrAfter(utc(year, month, 1), day);
    return (which > 0 ? first + (which - 1) * 7 * DAY : onOrAfter(utc(year, month + 1, 1) - 7 * DAY, day)) + plus * DAY;
  }
  // The first Monday of February, or the 1st when that is a Friday.
  if (when === "02-00") return weekday(utc(year, 2, 1)) === 5 ? utc(year, 2, 1) : onOrAfter(utc(year, 2, 1), 1);
  const [month, day] = when.split("-").map((x) => parseInt(x, 10));
  const fixed = utc(year, month, day);
  if (when.endsWith("-")) return weekday(fixed) === 7 ? fixed - DAY : fixed;
  const near = /([<>])(\d)$/.exec(when);
  if (!near) return fixed;
  if (near[1] === "<") return onOrAfter(fixed - 7 * DAY, Number(near[2]));
  const found = onOrAfter(fixed, Number(near[2]));
  return when === "04-01>4" && found === easter(year) - 3 * DAY ? found + 7 * DAY : found;
}

function ofYear(year: number, country: Country, region: string | null): Holiday[] {
  const found = new Map<number, string>();
  const moving: [number, string][] = [];
  for (const [when, name, regions] of country.rules) {
    if (regions && !(region && regions.split(" ").includes(region))) continue;
    const moves = when.startsWith("~");
    const day = dayOfRule(moves ? when.slice(1) : when, year);
    if (!found.has(day)) found.set(day, name);
    if (moves && weekday(day) > 5) moving.push([day, name]);
  }
  for (const [day, name] of moving) {
    let to = country.moves === "nearest" && weekday(day) === 6 ? day - DAY : day + DAY;
    // Two in a row (Christmas and the day after): the next free one.
    while (country.moves === "next" && (weekday(to) > 5 || found.has(to))) to += DAY;
    if (!found.has(to)) found.set(to, name);
  }
  return [...found].map(([day, name]) => ({ date: iso(day), name }));
}

export type HolidayPlace = { country: string; region: string | null };
const known = new Map<string, Map<string, string>>();
// The holidays of a year, by date. A day off may lie in the year before
// (New Year's Day on a Saturday in the USA), so the next one is asked, too.
function yearOf(place: HolidayPlace, year: number): Map<string, string> {
  if (!Object.hasOwn(COUNTRIES, place.country)) return new Map();
  const key = `${place.country}/${place.region ?? ""}/${year}`;
  let days = known.get(key);
  if (!days) {
    const country = COUNTRIES[place.country];
    const all = [...ofYear(year, country, place.region), ...(country.moves === "nearest" ? ofYear(year + 1, country, place.region) : [])];
    days = new Map(all.filter((h) => h.date.startsWith(`${year}-`)).sort((a, b) => a.date.localeCompare(b.date)).map((h) => [h.date, h.name]));
    if (known.size > 400) known.clear();
    known.set(key, days);
  }
  return days;
}
export const holidayOn = (place: HolidayPlace, date: string): string | null => yearOf(place, Number(date.slice(0, 4))).get(date) ?? null;
// From one day to another, both included.
export function holidaysBetween(place: HolidayPlace, from: string, to: string): Holiday[] {
  const out: Holiday[] = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) for (const [date, name] of yearOf(place, year)) if (date >= from && date <= to) out.push({ date, name });
  return out;
}
