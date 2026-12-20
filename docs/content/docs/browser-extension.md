---
keywords: Browser, Erweiterung, Chrome, Firefox, Web-Clipper, Lesezeichen
---

# Browser-Erweiterung

Mit der Browser-Erweiterung speicherst du Webseiten mit einem Klick in Flowplan: den ganzen Artikel, nur die Auswahl, ein Lesezeichen oder einzelne Markierungen. Sie läuft in Chrome, Edge, Brave, Opera und Firefox.

## Einrichten

::: steps

1. Lege in Flowplan unter **Einstellungen → API & KI-Assistenten** (oder **Einstellungen → Web-Clipper → Token erstellen**) ein [persönliches API-Token](/api-and-webhooks) an und wähle als Recht **Nur Browser-Erweiterung**. Ein solches Token kann nichts anderes: Es öffnet weder die API noch MCP und kann nichts lesen außer der Liste deiner Ziele.
2. Installiere die Erweiterung aus dem [Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc) (Chrome, Edge, Brave, Opera; Firefox siehe [unten](#installieren)) und klicke auf ihr Symbol.
3. Trage die Adresse deiner Instanz ein, zum Beispiel `https://flowplan.example.com`, und das Token. Der Browser fragt jetzt einmal nach dem Zugriff auf genau diese Adresse – auf andere Seiten greift die Erweiterung nie zu.

:::

**Heft das Symbol an** die Symbolleiste, damit das Fenster der Erweiterung und ihr Häkchen immer einen Klick entfernt sind: in Chrome, Edge und Brave über den Puzzle-Knopf neben der Adressleiste; Vivaldi, Opera und andere Browser haben einen ähnlichen Erweiterungs-Knopf oder ein Menü, in dem du das Symbol sichtbar hältst. Kontextmenü und Tastenkürzel funktionieren auch ohne das Symbol. {since=0.13.2}

**Abmelden** im Fenster der Erweiterung löscht das Token aus dem Browser und gibt den Zugriff auf die Instanz wieder ab. Widerrufen kannst du das Token jederzeit in den Einstellungen.

## Speichern

Klicke auf das Symbol der Erweiterung oder drücke **Alt+Umschalt+F**. Wähle das Ziel – die Erweiterung merkt es sich – und optional Tags:

- **Ganze Seite:** Die Erweiterung sucht den eigentlichen Artikel und lässt Navigation, Werbung, Cookie-Hinweise, Kommentare und Seitenleisten weg. Links und Bilder zeigen weiter auf die Originalseite. Oben auf der neuen Seite steht der Link zur Quelle. Auch auf Wikipedia und auf Seiten, deren Text nicht in Absätzen steht, gewinnt der Artikel: Einzelnachweise, Navigationsleisten, Bearbeiten-Links und Kacheln mit Symbolen und kurzen Texten neben dem Artikel halten ihn nicht mehr für sich. Bilder, die eine Seite erst beim Scrollen lädt, kommen mit ihrer echten Adresse mit. {since=0.14.0}
- **Auswahl:** Nur der markierte Teil der Seite, mit Formatierung und Links.
- **Nur Lesezeichen:** Titel, Adresse, Beschreibung und Favicon landen in der Datenbank **Lesezeichen** des Bereichs (siehe [Web-Clipper](/import-export-versions)). Doppelte Links werden abgelehnt. Ist die Lesezeichen-Datenbank gesperrt oder liegt sie unter einem Journal, dessen PIN du nicht eingegeben hast, lehnt die Erweiterung Lesezeichen in diesen Bereich ab. {since=0.11.5} In eine gesperrte Lesezeichen-Datenbank speichern auch das [Teilen als Lesezeichen und der Lesezeichen-Import](/offline-and-apps#lesezeichen) nicht. {since=0.11.5}

**Aus dem Kontextmenü:** Klicke mit rechts auf eine freie Stelle einer Webseite und wähle **Seite in Flowplan speichern** – die ganze Seite landet im zuletzt gewählten Ziel, mit den zuletzt eingegebenen Tags, ohne dass du das Fenster der Erweiterung öffnest. Hast du noch kein Ziel gewählt, öffnet sich das Fenster der Erweiterung, wo der Browser das erlaubt, und die Seite sagt dir, dass du eins wählen sollst. {since=0.13.2}

Je nach Ziel entsteht:

| Ziel | Ganze Seite / Auswahl | Lesezeichen |
| --- | --- | --- |
| Ein Bereich | eine neue Seite im Bereich | ein Eintrag in seiner Lesezeichen-Datenbank |
| Eine Seite | eine neue Unterseite | ein Eintrag in der Lesezeichen-Datenbank ihres Bereichs |
| Eine Datenbank | ein neuer Eintrag mit dem Text als Dokument; der Link kommt in die erste Link-Eigenschaft | wie bei der Seite |

**Tags** landen in einer Eigenschaft namens *Tags* (oder *Schlagwörter*, *Labels*), wenn die Datenbank eine hat; neue Tags werden als Optionen ergänzt. In der Lesezeichen-Datenbank legt die Erweiterung die Eigenschaft *Tags* beim ersten Mal an. Tags und Favicon landen nur in Eigenschaften, die du ändern darfst. {since=0.11.5}

Auf **Seiten** werden die Tags zu den Tags der Seite, so als hättest du sie in Flowplan vergeben. Einen Tag, den es noch nicht gibt, legt die Erweiterung im Bereich an, wenn du dort Tags anlegen darfst; sonst steht er wie bisher als `#tag` unter dem Quell-Link. {since=0.14.0}

Die Erweiterung merkt sich die Tags zusammen mit dem Ziel; Kontextmenü und Markierungen verwenden sie ebenfalls. {since=0.13.2}

Der Inhalt wird auf dem Server noch einmal bereinigt: Skripte, Formulare, eingebettete Fremdseiten und Ereignis-Attribute fallen weg, so wie beim Einfügen in den Editor.

Die Adresse der Quelle speichert Flowplan ohne Tracking-Parameter wie `utm_source` oder `fbclid` und ohne Sprungmarke (`#…`). {since=0.14.0}

**Lange Seiten:** Flowplan speichert bis zu 500.000 Zeichen des bereinigten Inhalts einer Seite – etwa einen langen Wikipedia-Artikel mit seinen Einzelnachweisen. Eine längere Seite wird nach dem letzten vollständigen Absatz gekürzt, ein Hinweis an ihrem Ende sagt das; der Link zum Original steht oben. Lehnt der Server einen Clip ab, nennt die Erweiterung den Grund, etwa eine Adresse, die keine Webseite ist, statt nur „Ungültige Eingabe“. {since=0.13.2}

## Markierungen

Markiere Text auf einer Webseite und wähle im Kontextmenü **In Flowplan markieren** (oder drücke **Alt+Umschalt+H**). Die Stelle wird als Zitat mit einem Link zur Quelle angehängt:

- Ist das Ziel eine **Seite**, landen alle Markierungen untereinander auf dieser Seite.
- Ist das Ziel ein **Bereich**, kommen die Markierungen einer Webseite auf die Seite, die in diesem Bereich schon für sie gespeichert ist – die ganze Seite, die Auswahl oder die Seite früherer Markierungen, auch wenn du sie in einem anderen Browser gespeichert hast. Die Adresse zählt dabei ohne Tracking-Parameter, Sprungmarke, `www.` und Schrägstrich am Ende. Erst wenn es keine gibt, legt die erste Markierung eine neue Seite an. {since=0.14.0}
- Ist das Ziel eine **Datenbank**, wird jede Markierung ein Eintrag.

Markierungen bekommen ebenfalls die Tags aus dem Fenster der Erweiterung: in einer Datenbank in der Eigenschaft *Tags*, auf einer Seite als Tags der Seite – die schon vorhandenen bleiben, fehlende kommen dazu. {since=0.14.0} Tags, die du nicht anlegen darfst, kommen unter das Zitat, wenn sie dort noch fehlen. {since=0.13.2}

Dieselbe Stelle derselben Webseite wird nur einmal übernommen: Markierst du sie noch einmal in dieselbe Seite oder Datenbank, kommt nichts dazu, und die Erweiterung meldet **Schon markiert**. {since=0.13.2}

Ein grünes Häkchen am Symbol bestätigt das Speichern, ein rotes Ausrufezeichen meldet einen Fehler (etwa ein abgelaufenes Token).

Nach jedem Speichern und Markieren erscheint außerdem oben rechts auf der Webseite selbst eine kurze Meldung – mit einem Link zum Ergebnis in Flowplan oder mit dem Fehler und was zu tun ist. Sie verschwindet nach ein paar Sekunden von selbst und erscheint auch, wenn das Symbol der Erweiterung nicht an die Symbolleiste angeheftet ist. Die Webseite kann die Meldung und ihren Link nicht lesen. {since=0.13.2} Gleich nach dem Klick zeigt die Meldung **Wird gespeichert …**, sobald Flowplan gespeichert hat das Ergebnis – auch auf Seiten, die noch laden. {since=0.14.0}

Die Tastenkürzel änderst du in Chrome unter `chrome://extensions/shortcuts`, in Firefox unter **Add-ons → Zahnrad → Tastenkombinationen für Erweiterungen verwalten**.

## Defekte Links finden {since=0.15.0}

Im Menü **…** einer Lesezeichen-Datenbank prüft **Links prüfen** die Links der Einträge, die die Ansicht gerade zeigt (gefiltert und gesucht). Flowplan ruft jede Adresse vom Server aus auf, folgt Weiterleitungen und schreibt das Ergebnis in den Eintrag: **Linkstatus** (OK, Weiterleitung, Nicht gefunden, Nicht erreichbar oder Fehler), **Geprüft** (der Tag der Prüfung) und nach einer Weiterleitung den **Ziel-Link**. Fehlen diese Eigenschaften, legt die erste Prüfung sie an. Neue Lesezeichen-Datenbanken haben sie von Anfang an, dazu die Ansicht **Defekte Links** (Nicht gefunden oder Fehler).

Während der Prüfung zeigt die Datenbank „37 / 500 geprüft“; **Abbrechen** hört nach dem laufenden Schritt auf, was schon geprüft ist, bleibt gespeichert. Geprüft werden nur Einträge, die du bearbeiten darfst, und nur öffentliche Adressen mit http oder https; interne Adressen gelten als Fehler. Nach vielen Prüfungen in kurzer Zeit hält Flowplan an – später weitermachen. Wurde ein Eintrag während der Prüfung geändert, bekommt er kein Ergebnis.

## Installieren

- **Chrome, Edge, Brave, Opera:** aus dem **[Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc)** installieren. Die Erweiterung aktualisiert sich dann selbst. In Edge erlaubst du dafür einmal **Erweiterungen aus anderen Stores**.
- **Selbst laden** (Entwicklung, eigene Änderungen): Die Erweiterung liegt im Quellcode unter `extensions/browser/` und braucht keinen Build-Schritt. `chrome://extensions` öffnen, **Entwicklermodus** einschalten, **Entpackte Erweiterung laden** und den Ordner `extensions/browser` wählen. Eine so geladene Erweiterung aktualisiert sich nicht selbst: Für eine neue Version ersetzt du die Dateien im Ordner und klickst bei der Erweiterung auf **Neu laden**.
- **Firefox:** bald auf addons.mozilla.org, wo sie sich dann selbst aktualisiert. Bis dahin `about:debugging#/runtime/this-firefox` öffnen und **Temporäres Add-on laden** → die Firefox-ZIP (`flowplan-<version>-firefox.zip`) oder `extensions/browser/manifest.json`; ein temporäres Add-on ist nach einem Neustart von Firefox wieder weg. {since=0.14.3}
- **Paket bauen:** `npm run extension:zip` schreibt `extensions/browser/dist/flowplan-<version>.zip` für den Chrome Web Store, `npm run extension:zip:firefox` schreibt `flowplan-<version>-firefox.zip` für addons.mozilla.org. {since=0.14.3}

## Datenschutz und Rechte

- Die Erweiterung liest eine Seite nur, wenn du sie aufrufst (Symbol, Kontextmenü oder Tastenkürzel) – sie läuft nicht im Hintergrund auf jeder Seite mit.
- Rechte: `activeTab` (die aktuelle Seite, nur nach deinem Klick), `scripting` (um sie dann zu lesen und die Meldung darin zu zeigen), `contextMenus`, `storage` (Adresse, Token, zuletzt gewähltes Ziel und Tags) {since=0.13.2} und der Zugriff auf genau deine Flowplan-Adresse, erst beim Verbinden erfragt.
- Sie sendet nur an deine Instanz. Cookies werden nicht mitgeschickt; die Anmeldung ist allein das Token.
- Ende-zu-Ende-verschlüsselte Bereiche erscheinen nicht als Ziel: Der Server schreibt nie Klartext hinein.
- Der Server erlaubt Anfragen von Browser-Erweiterungen (CORS) nur für die beiden Clipper-Adressen `/api/clipper/targets` und `/api/clipper/save` und nur mit Token – siehe [API und Webhooks](/api-and-webhooks).
