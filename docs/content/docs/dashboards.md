---
keywords: Dashboard, Kennzahlen, Widgets, Übersicht, KPI, Kacheln, Diagramm, Startseite, KI, Mit KI erstellen
---

# Dashboards

Eine Seite aus Kacheln: Kennzahlen, Diagramme und Ansichten deiner Datenbanken, fällige Aufgaben, deine Journal-Serie und Notizen – auf einen Blick und für jede Person mit genau den Daten, die sie sehen darf.

## Dashboard anlegen

::: steps

1. **Neue Seite → Dashboard** oder `> Neues Dashboard` in der Schnellsuche. Wie jede Seite liegt das Dashboard in einem Bereich des Seitenbaums und kann Unterseiten haben.
2. Ein neues Dashboard ist leer: **Erste Kachel hinzufügen** schaltet in den Bearbeitungsmodus und öffnet die Einstellungen der ersten Kachel.
3. **Art**, einen optionalen **Titel** und die **Größe** wählen, dann die Quelle und was die Kachel zeigt (unten). **Hinzufügen** setzt die Kachel ein; weitere kommen mit **Kachel hinzufügen**.

:::

Ein Dashboard fasst bis zu 48 Kacheln. Ohne eigenen Titel heißt eine Kachel nach ihrer Quelle – „Projekte · Board“ bei einer Ansicht, der Name der Datenbank oder des Journals bei Diagramm und Serie, sonst nach ihrer Art.

## Mit KI erstellen {since=0.16.0}

**Mit KI erstellen** (im leeren Dashboard neben **Erste Kachel hinzufügen**, sonst oben neben **Bearbeiten**) schlägt aus einer Beschreibung ein ganzes Dashboard vor – zum Beispiel: *„Service Desk: offene Tickets nach Priorität, Stunden pro Bearbeiter, neue Tickets diese Woche.“*

- Die KI sieht nur **Namen** der Datenbanken und Journale, die du lesen darfst und die für die KI offen sind: Ansichten, Eigenschaften mit den Optionen von Auswahlfeldern und wie viele Einträge es gibt – **keine Inhalte** von Einträgen und keine Eigenschaften, die für dich ausgeblendet sind.
- Filter kommen aus den Ansichten: Für „offene Tickets“ wählt die KI eine passende Ansicht wie **Offen**. Gibt es keine, zählt die Kachel alle Einträge – lege die Ansicht an und wähle sie danach unter **Einstellen …**.
- Der Vorschlag wird gegen die Kacheln geprüft: Unbekannte Kacheln und Quellen, die du oder die KI nicht lesen dürfen, bleiben weg; unbekannte Ansichten, Eigenschaften oder Diagrammarten stehen auf der Voreinstellung. Der Dialog sagt, was weggelassen wurde.
- Du siehst den Vorschlag als kleine Übersicht der Kacheln mit Größe, Quelle und Werten. **Was soll sich ändern?** schärft nach – etwa *„Füge ein Diagramm für überfällige Tickets hinzu“* oder *„Mach die Prioritäten zum Donut“*; die KI bekommt dazu den aktuellen Vorschlag.
- Gespeichert wird erst mit **Übernehmen**. Hat das Dashboard schon Kacheln, schärft die erste Beschreibung sie nach, und **Übernehmen** ersetzt sie. Kacheln über Quellen, die die KI nicht lesen darf, bleiben unverändert.
- Danach ist alles wie gewohnt bearbeitbar: Größe, Reihenfolge, **Einstellen …**, **Entfernen**.
- Nur mit Bearbeitungsrechten auf dem Dashboard und wenn die KI-Funktion **KI-Dashboards** für dich an ist ([KI einrichten](/ai)). Jede Anfrage zählt zu deinem [KI-Kontingent](/ai-quotas).

## Kacheln

| Kachel | Zeigt |
| --- | --- |
| **Datenbankansicht** | Eine Ansicht einer Datenbank, wie sie die verknüpfte Datenbank im Dokument zeigt. Mit **Einträge hier bearbeitbar** lassen sich Einträge direkt im Dashboard ändern, sonst nur lesen. |
| **Kennzahl** | Die Anzahl der Einträge einer Ansicht (mit ihren Filtern) oder Summe, Mittelwert, Minimum bzw. Maximum einer Zahl-Eigenschaft oder einer Formel mit Zahl-Ergebnis, im **Format** der Eigenschaft (etwa Euro). Mit einem **Ziel** erscheint ein Fortschrittsbalken. Ein Klick auf die Zahl öffnet die gewählte Ansicht mit ihren Filtern. {since=0.17.0} |
| **Diagramm** | Säulen, Balken, Linie oder Donut über eine Eigenschaft – gezeichnet wie die Diagrammansicht; ein Klick auf einen Eintrag öffnet ihn. Das Download-Symbol **Auswertung als CSV** lädt die Werte je Gruppe herunter, berechnet aus den Einträgen, die du lesen darfst. Eingestellt wird die Kachel über **Einstellen …** im Kachel-Menü, nicht über „Diagramm konfigurieren“. {since=0.13.0} |
| **Journal-Serie** | Wie viele Tage in Folge du in einem Journal geschrieben hast, dazu der heutige Eintrag oder **Heute schreiben**. |
| **Meine fälligen Aufgaben** | Deine Aufgaben aus **Meine Aufgaben**, die heute fällig oder überfällig sind. |
| **Zuletzt geändert** | Die zuletzt geänderten Seiten und die Zahl ungelesener Benachrichtigungen im [Posteingang](/notifications#posteingang). |
| **Text** | Freier Text in Markdown – für Überschriften, Hinweise oder Links. |
| **Seitenlinks** {since=0.17.0} | Bis zu zwölf Seiten als kompakte Schaltflächen nebeneinander, mit Symbol und Titel. So wird ein Dashboard zum Startpunkt für Dokumente, Datenbanken und andere Dashboards. |
| **Flowlet** {since=0.16.0} | Ein Block eines installierten [Flowlets](/flowlets#auf-dashboards-in-datenbanken-und-auf-whiteboards), angeboten, wo eines für Dashboards gemacht ist. |

## Quellen und Einstellungen

Die Einstellungen einer Kachel bieten nur an, was du selbst lesen darfst: die Datenbanken und Journale im Arbeitsbereich des Dashboards, ohne die hinter einer Journal-PIN, die du nicht eingegeben hast. Gibt es keine Datenbank, die du lesen kannst, sagt das der Dialog.

| Kachel | Was du wählst |
| --- | --- |
| **Datenbankansicht** | Die **Datenbank** und eine ihrer **Ansichten** (ohne Formulare; leer heißt die erste Ansicht) und ob **Einträge hier bearbeitbar** sind. Die Ansicht behält ihre eigenen Filter, Sortierung und Darstellung. |
| **Kennzahl** | Die Datenbank, die Ansicht, deren **Filter** zählen (oder **Alle Einträge**), den **Wert** – Anzahl Einträge, Summe, Mittelwert, Minimum oder Maximum – mit der **Zahl-Eigenschaft**, aus der er berechnet wird, und ein optionales **Ziel**. |
| **Diagramm** | Die Datenbank und die Ansicht, deren Einträge es zeichnet (oder alle Einträge), die **Diagrammart** (Säulen, Balken, Linie, Donut), **Gruppieren nach** (eine Eigenschaft oder automatisch) und den Wert je Gruppe – Anzahl Einträge oder Summe, Mittelwert, Minimum bzw. Maximum einer Zahl-Eigenschaft. Donuts bekommen eine Legende. Außer beim Donut vergleicht das Diagramm auch mehrere Reihen, mit Legende: **Weitere Werte** stellt bis zu vier Zahl-Eigenschaften mit eigener Berechnung daneben (etwa Einnahmen und Ausgaben als zwei Linien), **Datenreihen** teilt jede Gruppe nach einer Eigenschaft auf. Darunter öffnet **Werte anzeigen** die Tabelle mit den Zahlen. {since=0.17.0} |
| **Journal-Serie** | Das **Journal**. Ein Tag zählt, sobald darin etwas geschrieben oder erfasst ist. |
| **Zuletzt geändert** | Die **Anzahl Seiten** (1 bis 20, sechs von sich aus). Das Dashboard selbst und Seiten, die du nicht lesen darfst, fehlen. |
| **Text** | Den **Text (Markdown)**. |
| **Seitenlinks** {since=0.17.0} | Die **Seiten** und je Link einen **eigenen Namen**, sonst gilt der Titel der Seite. Umbenannte und verschobene Seiten bleiben verknüpft. Wer eine Seite nicht lesen darf, sieht den Link nicht. |

### Aussehen einer Kennzahl {since=0.17.0}

Damit wichtige Zahlen auffallen, hat die Kennzahl in ihren Einstellungen den Bereich **Aussehen**. Ohne Angaben bleibt die Kachel schlicht.

- **Symbol**: ein Emoji oder ein Symbol aus der Auswahl vor dem Titel.
- **Farbe**: färbt den Wert und tönt die Kachel leicht, in Hell und Dunkel lesbar.
- **Zeile mit der Quelle ausblenden**: lässt Datenbank, Ansicht und Eigenschaft unter dem Wert weg.
- **Farbe nach Wert**: bis zu drei Regeln wie **unter** 0 in Rot oder **ab** 1000 in Grün. Die erste passende Regel gilt, sonst die Farbe der Kachel.

Das Zahlenformat kommt von der Eigenschaft. Auf [Displays](/displays) erscheinen die Kacheln ohne Symbol und Farbe, Seitenlinks fehlen dort und Diagramme zeigen nur ihren ersten Wert.

**Meine fälligen Aufgaben** braucht keine Quelle: Die Kachel zeigt bis zu zwölf deiner eigenen Aufgaben, die heute fällig oder überfällig sind, mit einem Link zu **Alle Aufgaben**.

## Anordnen und Größe

**Bearbeiten** oben rechts schaltet in den Bearbeitungsmodus:

- **Kachel hinzufügen** legt eine neue Kachel an.
- Kacheln **ziehen**, um die Reihenfolge zu ändern – oder im Kachel-Menü (**…**) **Nach vorne**/**Nach hinten**.
- Im Kachel-Menü die **Größe** wählen: Klein (ein Viertel), Mittel (die Hälfte), Groß (zwei Drittel) oder Volle Breite. Auf dem Telefon stehen alle Kacheln untereinander.
- **Einstellen …** ändert Quelle, Titel und Werte; **Entfernen** löscht die Kachel.

Kacheln unterschiedlicher Höhe lassen keine Lücken: Die erste Reihe folgt der Reihenfolge von links nach rechts, danach rückt jede Kachel nach oben in die Spalte, in der darüber am wenigsten steht. Breite Kacheln stehen unter der niedrigsten Stelle der Spalten, die sie überdecken. Im Bearbeitungsmodus siehst du dieselbe Anordnung.

**Fertig** beendet den Bearbeitungsmodus. Jede Änderung wird sofort gespeichert.

## Rechte

- Kacheln anlegen und ändern dürfen Personen mit Bearbeitungsrechten an der Seite; Leserinnen und Leser sehen das Dashboard nur an.
- Jede Kachel rechnet mit den Rechten der Person, die das Dashboard ansieht: Private Einträge zählen nur für die, die sie sehen dürfen. Eine Kachel über eine Datenbank oder ein Journal, das jemand nicht lesen darf (oder das per PIN gesperrt ist), zeigt dieser Person nur **Nicht verfügbar** – ohne Titel oder Werte.
- Quellen müssen im selben Arbeitsbereich liegen.

## Dashboard oder Startseite?

Auch die [Startseite](/first-steps#startseite-anpassen) besteht aus Widgets, und manche sehen ähnlich aus – Aufgaben, Journal, eine Datenbankansicht. Der Unterschied ist, wem die Seite gehört:

| | Dashboard | Startseite |
| --- | --- | --- |
| **Was es ist** | Eine Seite in einem Bereich, mit Titel, Platz im Seitenbaum, Link und Papierkorb | Dein persönlicher Einstieg unter **Startseite** in der Seitenleiste |
| **Wer es sieht** | Alle, die die Seite lesen dürfen – jede Person mit den Werten, die sie sehen darf | Nur du; Eigentümer können eine Vorgabe für Mitglieder setzen |
| **Wer es anordnet** | Alle mit Bearbeitungsrechten an der Seite | Du, je Arbeitsbereich oder für alle deine Arbeitsbereiche |
| **Inhalt** | Datenbankansichten, Kennzahlen mit Ziel, Diagramme, Journal-Serie, fällige Aufgaben, zuletzt geändert, Text | Begrüßung, Aufgaben, Termine, Journal, Datenbankansicht, angeheftete Seite, Gewohnheiten, Fokus & Zeit, Notizzettel, meine Aktivität, fällige Lernkarten und mehr |
| **Export, Duplizieren, API** | Ja (siehe unten) | Nein – die Anordnung ist eine Einstellung |

Nimm ein Dashboard für Zahlen, auf die ein Team gemeinsam schaut – den Fortschritt eines Projekts, eine Vertriebspipeline, offene Tickets nach Status –, und die Startseite für deinen eigenen Tag. Ein Dashboard, das du oft öffnest, kannst du als **Angeheftete Seite** auf die Startseite holen oder zu den [Favoriten](/pages-and-spaces) legen.

Was jedes Widget der Startseite zeigt: [Widgets der Startseite](/home-widgets).

## Kopieren, Export und Papierkorb

- **Duplizieren** kopiert das Dashboard mit allen Kacheln; wird eine Datenbank mitkopiert, zeigt die Kachel in der Kopie auf die Kopie.
- Der Markdown-Export enthält eine Textübersicht der Kacheln (Titel, Art, Quelle, Texte), PDF, Word und EPUB ebenso. Die Werte selbst hängen davon ab, wer schaut, und werden deshalb nicht exportiert.
- Gelöschte Dashboards liegen wie jede Seite im Papierkorb und lassen sich mit allen Kacheln wiederherstellen.
- Über die [API](/api-and-webhooks) speichert die Aktion `dashboard.save` die Kacheln einer Dashboard-Seite.
