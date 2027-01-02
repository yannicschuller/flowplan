// The official Flowlets: what the marketplace says about each, and its
// bundle. The sources are plain files in official-flowlets/<id>/, next to
// what they share in official-flowlets/_shared/ (drawing, state, records).
// official-flowlets/_previews/<id>-<n>.webp are pictures of the real Flowlet
// with invented data.
//
// To try one: npm run official-flowlets -- <folder> puts the complete
// bundles there, then `flowlet dev <folder>/<id>`. Raise "version" in the
// manifest with every change. Do not rename an id: the marketplace and its
// signature know a Flowlet by it.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtraFlowlet } from "./types";

const root = fileURLToPath(new URL("../../official-flowlets", import.meta.url));
const filesOf = (folder: string) => readdirSync(join(root, folder)).sort().map((name): [string, Buffer] => [name, readFileSync(join(root, folder, name))]);
// A bundle's files: its own, and the shared ones its page loads.
export function flowletFiles(id: string): [string, Buffer][] {
  const own = filesOf(id);
  const page = own.find(([name]) => name === "index.html")![1].toString("utf8");
  return [...filesOf("_shared").filter(([name]) => page.includes(`"${name}"`)), ...own];
}
export const flowletPreviews = (id: string): [string, Buffer][] =>
  [1, 2, 3, 4].flatMap((n): [string, Buffer][] => {
    const path = join(root, "_previews", `${id}-${n}.webp`);
    return existsSync(path) ? [[`preview/${n}.webp`, readFileSync(path)]] : [];
  });

export const extraFlowlets: ExtraFlowlet[] = [
  {
    kind: "flowlet",
    id: "decision-matrix",
    title: { de: "Entscheidungsmatrix", en: "Decision matrix" },
    category: "planning",
    language: "multi",
    tags: ["Entscheidung", "Vergleich", "Nutzwertanalyse"],
    summary: {
      de: "Optionen nach gewichteten Kriterien bewerten. Die Rangliste rechnet sofort mit und zeigt, wer vorn liegt und wie deutlich.",
      en: "Rate options by weighted criteria. The ranking follows at once and shows who is ahead, and by how much.",
    },
    description: {
      de: "Für Entscheidungen, bei denen mehr als ein Punkt zählt: Anbieter, Büro, Werkzeug, Urlaubsziel.\n\n- bis zu 8 **Optionen** und 25 **Kriterien**, jedes mit einem Gewicht von 1 bis 5\n- **Bewertungen** von 1 (schlecht) bis 5 (sehr gut), die Rangliste ändert sich mit jeder\n- ein klares **Ergebnis**: Gewinner, Vorsprung, Gleichstand oder wie viele Bewertungen noch fehlen\n- ein **Standbild** für Exporte und veröffentlichte Seiten\n\nFüge den Block mit `/Entscheidungsmatrix` ein. Alles steht auf der Seite selbst, eine Datenbank brauchst du nicht.",
      en: "For decisions where more than one thing counts: a vendor, an office, a tool, a holiday.\n\n- up to 8 **options** and 25 **criteria**, each with a weight from 1 to 5\n- **ratings** from 1 (poor) to 5 (very good); the ranking changes with every one\n- a clear **result**: the winner, the lead, a tie, or how many ratings are still missing\n- a **still picture** for exports and published pages\n\nInsert the block with `/Entscheidungsmatrix` or `/Decision matrix`. Everything is kept on the page itself, you need no database.",
    },
  },
  {
    kind: "flowlet",
    id: "eisenhower",
    title: { de: "Eisenhower-Matrix", en: "Eisenhower matrix" },
    category: "projects",
    language: "multi",
    tags: ["Aufgaben", "Priorität", "Zeitmanagement"],
    summary: {
      de: "Die offenen Aufgaben deiner Datenbank in vier Feldern: wichtig, dringend, beides oder keins. Verschieben ändert Priorität und Fälligkeit.",
      en: "The open tasks of your database in four fields: important, urgent, both or neither. Moving one changes its priority and due date.",
    },
    description: {
      de: "Sieht auf einen Blick, was heute dran ist und was warten kann.\n\n- **wichtig** ist eine hohe Priorität, **dringend** ist überfällig oder bald fällig (die Tage stellst du ein)\n- **Verschieben** mit der Maus oder dem Menü an jeder Aufgabe; geändert wird nur, was das neue Feld verlangt, mit **Rückgängig**\n- Erledigtes verschwindet von selbst\n\nPasst ohne Zuordnen zur Vorlage **Aufgabenliste**. Andere Datenbanken brauchen einen Titel, eine Auswahl für die Priorität (etwa Hoch, Mittel, Niedrig) und ein Fälligkeitsdatum; Status oder ein Kontrollkästchen „Erledigt“ sind freiwillig. Läuft auf Seiten, Startseite und Dashboards und als Ansicht der Datenbank.",
      en: "See at a glance what is due today and what can wait.\n\n- **important** is a high priority, **urgent** is overdue or due soon (you set the days)\n- **move** tasks with the mouse or the menu on each one; only what the new field needs is changed, with **Undo**\n- done tasks disappear by themselves\n\nFits the template **Task list** without any matching. Other databases need a title, a select for the priority (such as High, Medium, Low) and a due date; a status or a “done” checkbox is optional. The property names under “Data sources” are German: *Aufgabe* is the task, *Priorität* the priority, *Fällig am* the due date, *Erledigt* done. Works on pages, the home page and dashboards, and as a view of the database.",
    },
  },
  {
    kind: "flowlet",
    id: "retro-board",
    title: { de: "Retro-Board", en: "Retro board" },
    category: "meetings",
    language: "multi",
    tags: ["Retrospektive", "Team", "Abstimmung"],
    summary: {
      de: "Karten in Spalten sammeln, gemeinsam abstimmen und mit den meisten Stimmen anfangen. Für Retros und jede andere Sammlung im Team.",
      en: "Collect cards in columns, vote together and start with the most votes. For retros and any other collection in a team.",
    },
    description: {
      de: "Eine Retro direkt auf der Seite des Treffens.\n\n- drei **Formate** zum Start (Lief gut / Lief nicht gut / Maßnahmen und zwei weitere), Spalten frei umbenennen und ergänzen\n- **Karten** schreiben, ändern und zwischen den Spalten verschieben, mit Maus oder Tastatur\n- **Stimmen** mit einer Grenze je Person, Karten nach Stimmen sortiert\n- mehrere Leute schreiben **gleichzeitig**\n- ein **Standbild** für Exporte und veröffentlichte Seiten\n\nAlles steht auf der Seite (bis 64 KB, das sind einige hundert Karten; das Board sagt, wenn es voll wird). Mit der freiwilligen Berechtigung „Deinen Namen sehen“ erkennt es deine Stimmen nach dem Neuladen wieder. Dafür merkt es sich ein Kürzel deiner Konto-ID, nie den Namen. Schreiben und abstimmen kann, wer die Seite bearbeiten darf.",
      en: "A retro right on the page of the meeting.\n\n- three **formats** to start with (Went well / Didn't go well / Actions and two more); rename and add columns as you like\n- write, change and move **cards** between the columns, with the mouse or the keyboard\n- **votes** with a limit per person, cards sorted by votes\n- several people write **at the same time**\n- a **still picture** for exports and published pages\n\nEverything is kept on the page (up to 64 KB, a few hundred cards; the board says when it gets full). With the optional permission “See your name” it recognises your votes after reloading. For that it keeps a short form of your account's id, never the name. Whoever may edit the page can write and vote.",
    },
  },
  {
    kind: "flowlet",
    id: "habits",
    title: { de: "Gewohnheiten", en: "Habit tracker" },
    category: "personal",
    language: "multi",
    tags: ["Gewohnheiten", "Routine", "Startseite"],
    summary: {
      de: "Gewohnheiten Tag für Tag abhaken, mit Wochenziel und Serie. Am besten auf der Startseite, dann siehst nur du sie.",
      en: "Tick off habits day by day, with a weekly goal and a streak. Best on the home page, where only you see them.",
    },
    description: {
      de: "Eine Woche auf einen Blick, ein Klick je Tag.\n\n- **Ziel** je Gewohnheit: jeden Tag oder 1 bis 6 Mal pro Woche\n- **Serien** in Tagen oder Wochen\n- frühere Wochen nachtragen, mit den Pfeiltasten durch die Tage\n\nUnter **Anpassen → Widget hinzufügen** auf der Startseite gehört der Tracker nur dir. Auf einer Seite haken alle dieselben Kästchen ab, etwa für eine Team-Challenge. Er braucht keine Berechtigung und keine Datenbank. Wer Gewohnheiten auswerten möchte, nimmt die Datenbankvorlage **Gewohnheiten-Tracker**.",
      en: "A week at a glance, one click per day.\n\n- a **goal** per habit: every day or 1 to 6 times a week\n- **streaks** in days or weeks\n- fill in earlier weeks, walk through the days with the arrow keys\n\nUnder **Customize → Add widget** on the home page the tracker is yours alone. On a page everybody ticks the same boxes, for a team challenge for example. It needs no permission and no database. To analyse habits, take the database template **Habit tracker**.",
    },
  },
  {
    kind: "flowlet",
    id: "absences",
    title: { de: "Abwesenheitsplaner", en: "Absence planner" },
    category: "planning",
    language: "multi",
    tags: ["Urlaub", "Team", "Kalender"],
    summary: {
      de: "Wer ist wann weg? Ein Monat mit einer Zeile je Person aus deiner Datenbank; Tage, an denen mehrere fehlen, fallen sofort auf.",
      en: "Who is away when? A month with one row per person from your database; days on which several people are away stand out at once.",
    },
    description: {
      de: "Urlaub, Krankheit und Fortbildung eines Teams in einer Monatsübersicht.\n\n- eine **Zeile je Person**, die Farbe zeigt die Art\n- **Gleichzeitig**: wie viele am selben Tag fehlen, ab zwei hervorgehoben\n- **Heute abwesend** ganz oben, Monat vor und zurück\n- ein Klick öffnet den Eintrag\n\nVerknüpfe eine Datenbank mit einem Eintrag je Abwesenheit. Heißen die Eigenschaften so, sind sie schon zugeordnet: **Person** (Person) oder **Name** (Text), **Von** und **Bis** (Datum), **Art** (Auswahl, freiwillig). Der Planer liest nur und zeigt nur, was du in der Datenbank sehen darfst. Läuft auf Seiten, Startseite und Dashboards und als Ansicht der Datenbank.",
      en: "Holidays, sick leave and training of a team in one month's view.\n\n- one **row per person**, the colour shows the kind\n- **At once**: how many are away on the same day, highlighted from two on\n- **Away today** at the top, months back and forth\n- a click opens the entry\n\nConnect a database with one entry per absence. Properties of these names are matched already: **Person** (person) or **Name** (text), **Von** and **Bis** (dates, from and until), **Art** (a select for the kind, optional). The planner only reads, and shows only what you may see in the database. Works on pages, the home page and dashboards, and as a view of the database.",
    },
  },
  {
    kind: "flowlet",
    id: "budget",
    title: { de: "Budgetübersicht", en: "Budget overview" },
    category: "planning",
    language: "multi",
    tags: ["Budget", "Finanzen", "Kosten"],
    summary: {
      de: "Plan und Ist je Kategorie aus deiner Budget-Datenbank, mit Summen. Was über dem Plan liegt, ist sofort zu sehen.",
      en: "Planned and actual per category from your budget database, with totals. Whatever is over plan shows at once.",
    },
    description: {
      de: "Zeigt, wofür das Geld weg ist und wo es noch reicht.\n\n- **Geplant, ausgegeben, übrig** als Summe\n- ein **Balken je Kategorie**; was zu viel ist, steht rot dahinter und als Betrag daneben\n- eine Kategorie aufklappen: ihre **Posten**, ein Klick öffnet den Eintrag\n- Euro, Franken, Dollar, Pfund oder ohne Währung\n\nPasst ohne Zuordnen zur Vorlage **Budgetplanung**. Andere Datenbanken brauchen eine Auswahl für die Kategorie und zwei Zahlen für Plan und Ist. Die Übersicht liest nur. Läuft auf Seiten, Startseite und Dashboards und als Ansicht der Datenbank.",
      en: "Shows where the money went and where there is some left.\n\n- **planned, spent, left** in total\n- a **bar per category**; what is too much follows in red, with the amount next to it\n- open a category for its **entries**; a click opens one\n- euros, francs, dollars, pounds or no currency\n\nFits the template **Budget planning** without any matching. Other databases need a select for the category and two numbers for planned and actual. The property names under “Data sources” are German: *Posten* is the entry, *Kategorie* the category, *Plan* planned, *Ist* actual. The overview only reads. Works on pages, the home page and dashboards, and as a view of the database.",
    },
  },
  {
    kind: "flowlet",
    id: "custom-calendar",
    // Its block in records (#2092).
    since: "0.18.0",
    title: { de: "Eigener Kalender", en: "Custom calendar" },
    category: "personal",
    language: "multi",
    tags: ["Kalender", "Weltenbau", "Rollenspiel"],
    summary: {
      de: "Ein Kalender für erfundene Welten: Wochen, Monate und Jahre, wie du sie brauchst, mit Ereignissen aus deiner Datenbank.",
      en: "A calendar for invented worlds: weeks, months and years the way you need them, with events from your database.",
    },
    description: {
      de: "Für Romane, Rollenspiele und alle Welten, in denen die Woche zehn Tage hat und das Jahr fünfzehn Monate.\n\n- **Wochentage und Monate** mit eigenen Namen und Längen, Namen für einzelne Jahre\n- **Zeitalter** der Reihe nach, jedes mit eigener Zählung, auch rückwärts, etwa „4867 v. R.“\n- das **Datum** aus Stücken zusammengesetzt, etwa „1-ten of 1st, Tethmarifrin“\n- **Monat und Jahr** auf einen Blick und ein **Heute der Geschichte**, das du setzt\n- einen **Tag anklicken** und ein Ereignis eintragen, auf Wunsch gleich den Eintrag öffnen, mit der Maus oder über **Datum ändern** verschieben\n- **3, 5 oder 10 Ereignisse je Tag**, lange Namen auf Wunsch in mehreren Zeilen\n- **Zu Datum** rechnet Daten in Tagesnummern um und zurück\n\nDer Kalender läuft allein. Für Ereignisse verknüpfst du eine Datenbank mit einem Eintrag je Ereignis. Heißen die Eigenschaften so, sind sie schon zugeordnet: **Event** (Text, das Ereignis) und **Day** (Zahl, der Tag), freiwillig **End day** (Zahl, der letzte Tag), **Kind** (Auswahl für die Art, gibt die Farbe) und **Date as text** (Text, das fertige Datum). Mit **Short date as text** (Text) kommt eine zweite, kürzere Schreibweise dazu, etwa nur „1-ten of 1st“. Mit **Third date as text** (Text) ist Platz für noch eine. Wie sie aussehen, bestimmst du unter **Einrichten**. Andere Namen gehen auch, dann wählst du sie unter „Datenquellen“ aus. In **Day** steht die Zahl der Tage seit dem ersten Tag des Kalenders; der Kalender trägt sie ein, du musst nie rechnen. In **Date as text** schreibt er das fertige Datum, damit es auch in deinen Tabellen steht.\n\n**Das Datum im Eintrag oder in der Tabelle ändern:** Verknüpfe dazu Zahlen mit den Namen **Year**, **Month** und **Day of month**, oder statt des Tages **Week** und **Weekday**. Bei mehreren Zeitaltern kommt **Era** dazu, eine Auswahl mit genau deren Namen. Der Kalender füllt sie aus, und was du dort änderst, gilt auch im Kalender. **Day** und **Date as text** ziehen nach, sobald jemand, der Einträge ändern darf, den Kalender oder den Eintrag offen hat.\n\n**Das Datum mit Auswahllisten im Eintrag:** Füge den Kalender der Datenbank als Ansicht hinzu und schalte in den Einstellungen der Ansicht **Auch in jedem Eintrag zeigen** ein. Unter den Eigenschaften jedes Eintrags steht dann sein Datum mit **Datum ändern**. Hast du den Kalender schon auf einer Seite eingerichtet, übernimmst du seine Einstellungen als Text: **Einrichten → Einstellungen in einen anderen Kalender übernehmen**.\n\n**Ein zweiter, ähnlicher Kalender:** Dupliziere den Block. Einstellungen und Heute der Geschichte kommen mit, danach ist jeder für sich.\n\nÄnderst du später die Monate, bleiben die Tagesnummern und die Daten verschieben sich (außer sie stehen als Jahr, Monat und Tag im Eintrag); das sagt er vor dem Speichern. Jedes Jahr ist gleich lang, Schaltjahre gibt es nicht. Einrichten kann, wer die Seite bearbeiten darf. Läuft auf Seiten, Startseite und Dashboards und als Ansicht der Datenbank.",
      en: "For novels, role-playing games and every world where a week has ten days and a year fifteen months.\n\n- **weekdays and months** with names and lengths of your own, names for single years\n- **eras** one after the other, each counting its own years, also backwards, such as “4867 B.R.”\n- the **date** put together from pieces, such as “1-ten of 1st, Tethmarifrin”\n- **month and year** at a glance, and a **today of the story** that you set\n- **click a day** to add an event, and open its record right away if you like; move it with the mouse or with **Change date**\n- **3, 5 or 10 events per day**, with long names on several lines if you like\n- **Go to date** turns dates into day numbers and back\n\nThe calendar works on its own. For events, connect a database with one entry per event. Properties of these names are matched already: **Event** (text) and **Day** (number), optionally **End day** (number), **Kind** (a select, which gives the colour) and **Date as text** (text). **Short date as text** (text) adds a second, shorter way of writing it, such as only “1-ten of 1st”. **Third date as text** (text) has room for one more. You choose how they look under **Set up**. Any other names work too, choose them under “Data sources”. The day is the number of days since the calendar's first day; the calendar fills it in, so you never have to calculate. The written date goes into the text property, so your tables show it as well.\n\n**Change the date in the record or the table:** connect numbers named **Year**, **Month** and **Day of month**, or **Week** and **Weekday** instead of the day. With several eras, add **Era**, a select with exactly their names. The calendar fills them in, and what you change there counts in the calendar too. **Day** and **Date as text** follow as soon as somebody who may change records has the calendar or the record open.\n\n**Pick the date in the record:** add the calendar to the database as a view and switch on **Show in every record too** in the view's settings. Below the properties of each record there is its date then, with **Change date**. If the calendar is set up on a page already, take its settings along as a text: **Set up → Take these settings to another calendar**.\n\n**A second, similar calendar:** duplicate the block. The settings and the story's today come along, and from then on each has its own.\n\nIf you change the months later, the day numbers stay and the dates shift (unless the record has them as year, month and day); it says so before saving. Every year has the same length, there are no leap years. Whoever may edit the page can set it up. Works on pages, the home page and dashboards, and as a view of the database.",
    },
  },
];
