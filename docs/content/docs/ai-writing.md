---
keywords: Schreibassistent, umschreiben, übersetzen, Zusammenfassung, ChatGPT
---

# Schreibassistent und Zusammenfassungen

Die KI schreibt, kürzt, übersetzt und verbessert Text an der Schreibmarke und fasst Seiten, Besprechungen und Kommentare zusammen.

## Schreibassistent

Der Schreibassistent bearbeitet markierten Text oder schreibt neuen Text an der Schreibmarke. Er steht Personen zur Verfügung, die die Seite bearbeiten dürfen – wenn die Administration KI und den Schreibassistenten erlaubt hat und du ihn unter **Einstellungen → KI** nicht ausgeschaltet hast.

So öffnest du ihn:

- Text markieren → im Textmenü **KI**.
- ++⌘ J++ (++Strg J++): wirkt auf die Markierung, ohne Markierung auf die aktuelle Zeile; in einer leeren Zeile öffnet sich ein freies Eingabefeld.
- `/ki` oder `/ai` im Blockmenü: freies Eingabefeld an der Schreibmarke.

| Aktion | Was passiert |
| --- | --- |
| **Verbessern** | Korrigiert Rechtschreibung, Grammatik und Zeichensetzung und ändert so wenig wie möglich. |
| **Umformulieren** | Gleicher Inhalt, andere Worte. |
| **Kürzen** | Etwa auf die Hälfte; das Wesentliche bleibt. |
| **Erweitern** | Mehr Erklärung und Beispiele, ohne Fakten zu erfinden. |
| **Einfacher erklären** | Kurze Sätze, einfache Wörter. |
| **Ton ändern** | Sachlich, freundlich oder locker. |
| **Übersetzen** | In eine wählbare Sprache – voreingestellt deutscher Text nach Englisch, anderer Text nach Deutsch. |
| **Als Liste** / **Als Tabelle** | Gliedert den Text um. |
| **Was soll die KI tun?** | Eine eigene Anweisung, z. B. „Mach daraus eine E-Mail“ oder „Mach daraus Aufgaben zum Abhaken“ – auch eine andere Blockart (Aufgaben, nummerierte Liste, Überschrift, Zitat, Tabelle) ist möglich. |
| **Umwandeln in** | **Aufgaben**, **Nummerierte Liste** oder **Aufzählung** – sofort und ohne KI: Listen und Absätze der Markierung werden zu dieser Liste, Text, Formatierung und Unterpunkte bleiben. |

**Freies Schreiben** (`/ki`, ++⌘ J++ in einer leeren Zeile): Beschreibe, was entstehen soll – etwa „Schreib eine Einleitung über …“. Mit **Seite als Kontext** (voreingestellt an) geht der Inhalt der Seite mit an die KI.

Die KI antwortet in der Sprache des Textes, beim freien Schreiben in der Sprache deiner Anweisung. Die Antwort erscheint zuerst in einer **Vorschau** unter dem Text, nicht direkt im Dokument; ein pulsierender Cursor zeigt, dass noch Text folgt, **Stopp** bricht ab. Danach:

- **Ersetzen** (beim freien Schreiben **Einfügen**) – die Antwort ersetzt die Markierung bzw. die leere Zeile.
- **Darunter einfügen** – unter dem Absatz bzw. der Liste.
- **Erneut versuchen** – dieselbe Anfrage noch einmal; **Andere Aktion** – zurück zur Auswahl; **Verwerfen** – nichts ändert sich.

Überschriften, Listen, Aufgaben, Tabellen, Code und Hinweise werden als echte Blöcke eingefügt. Das Einfügen ist ein einziger Schritt, den ++⌘ Z++ zurücknimmt, und funktioniert beim gemeinsamen Bearbeiten wie jede andere Änderung. Eingefügte Blöcke leuchten kurz in der Akzentfarbe auf – nur als Anzeige, nicht gespeichert und für andere unsichtbar.

> [!NOTE]
> Bilder aus Antworten werden nicht übernommen (nur ihr Alternativtext), Links nur, wenn sie auf `http(s)`, E-Mail oder Flowplan selbst zeigen. So kann ein manipulierter Text keine Inhalte über Bildadressen nach außen schicken.

### Bestehende Seiten verlinken

Mit **Mit bestehenden Seiten verlinken** (im Schreibassistenten, voreingestellt an; deine Wahl merkt sich der Browser) sucht Flowplan zu deiner Anweisung und dem markierten Text bis zu acht passende Seiten des Arbeitsbereichs – mit derselben Suche wie [Fragen an den Arbeitsbereich](/ask-ai) – und gibt der KI deren Titel und einen kurzen Auszug mit. Wo eine Seite wirklich passt, verlinkt die KI sie im Text. Das gilt für alle Aktionen, das freie Schreiben und die Zusammenfassung einer Sprachnotiz.

- Die Links sind schon in der **Vorschau** zu sehen; darunter steht **Verlinkt: …** mit den verlinkten Seiten. Eingefügt werden sie als echte Seitenlinks – wie mit `[[` im Editor: Sie erscheinen in den Rückverweisen, folgen einer Umbenennung und bleiben im Markdown-Export erhalten.
- Angeboten werden nur Seiten, die die KI für dich lesen darf (siehe [Worauf die KI zugreifen darf](/ai#worauf-die-ki-zugreifen-darf)) – nie die Seite, an der du schreibst, und nie gesperrte, private, gelöschte oder PIN-geschützte Inhalte. Die KI kennt die Seiten nur unter Nummern; Flowplan setzt die Links selbst. Adressen, die sich die KI ausdenkt, werden nie zu Links.
- **Listen von Seiten:** Bittest du um eine Liste („Liste alle Docker-Compose-Seiten mit Links auf“), bekommt die KI zusätzlich die Titel weiterer passender Seiten (höchstens 120, bei lokaler KI 30) – ohne Auszug. Ist die Antwort fertig, verlinkt Flowplan jeden Listeneintrag, der genau den Titel einer Seite nennt (auch am Anfang, etwa „**Gitea** – Git-Server“). Groß- und Kleinschreibung, Emojis, Bindestriche und Leerzeichen spielen dabei keine Rolle („it-tools“ findet „🛠️ IT-Tools“). Verlinkt wird nur, wenn genau **eine** Seite, die die KI für dich lesen darf, diesen Titel hat – bei zwei Seiten namens „Notizen“ bleibt der Eintrag Text, Flowplan rät nie.
- Einleitungen und Schlusssätze wie „Sicher! Hier ist die Liste:“ oder „Ich hoffe, das hilft!“ landen nicht im Dokument – auch nicht als eigener Listenpunkt.
- Mit der **KI auf dem Gerät** und in Ende-zu-Ende-verschlüsselten Bereichen wird nicht verlinkt: Dafür müsste der Text auf dem Server durchsucht werden.
- Die Administration kann die Funktion **Seiten verlinken** ausschalten, du selbst unter **Einstellungen → KI**.

## Titel vorschlagen {since=0.13.0}

Seiten aus Uploads, Scans oder Fotos behalten oft Namen wie „Scan_2026-12-02.pdf“ oder „IMG_1234“, die man später schwer findet. Die KI schlägt aus dem Inhalt einen besseren Titel vor.

- **Seite:** Seitenmenü **…** → **Titel mit KI vorschlagen**. **Eintrag:** **Weitere Aktionen** (**…**) im Kopf des Eintrags → **Mehr → Titel mit KI vorschlagen** {since=0.18.0} (bei Einträgen mit Text als Titel).
- Ein kleines Fenster unter dem Titel zeigt bis zu drei Vorschläge: kurz, sachlich und mit den Wörtern, nach denen man sucht – das Thema, die Art des Dokuments (Rechnung, Vertrag, Protokoll …) und Namen, Orte oder Daten, die es kennzeichnen, in der Sprache des Inhalts. Wähle einen und ändere ihn im Feld, wenn du magst: **Übernehmen** benennt die Seite um, als hättest du den Titel getippt. **Neue Vorschläge** fragt noch einmal; **Verwerfen** oder ++Esc++ lässt den Titel, wie er ist.
- Die KI liest den Text der Seite und ihrer Dateien – PDFs, Office-Dokumente und Scans, wie sie für die Suche erkannt wurden (OCR), Handschrift auf PDFs. Ist eine Datei noch nicht gelesen, sagt Flowplan, dass es nichts zu benennen gibt, statt zu raten.
- **Hinweis neben dem Titel:** Sieht ein Titel wie ein Dateiname oder Platzhalter aus – eine Dateiendung am Ende, Kamera- und Scannernamen wie „IMG_1234“, nur ein Datum, „Ohne Titel“ oder „Dokument (3)“, lange Folgen von Unterstrichen oder Hex – und hat die Seite Inhalt, erscheint daneben **Besseren Titel vorschlagen?**. An die KI geht erst etwas, wenn du darauf tippst. Das **×** blendet den Hinweis für diese Seite aus; dein Browser merkt sich das.
- Nur für Personen, die die Seite umbenennen dürfen – nicht in Ende-zu-Ende-verschlüsselten Bereichen, auf gesperrten Seiten und Journaltagen. Jeder Vorschlag ist eine kurze Anfrage mit deinem Modell und zählt zu deinem [KI-Kontingent](/ai-quotas). In den Flowplan-Apps läuft er wo möglich mit [Apples Modell auf dem Gerät](/ai#ki-auf-dem-geraet-apple).
- Die Administration und jede Person können **Titel vorschlagen** unter **Einstellungen → KI** ausschalten. Solange es nie gesetzt wurde, folgt es dem Schalter **Schreibassistent**.

## Zusammenfassungen

Die KI liefert eine kurze **Zusammenfassung**, die **Kernpunkte** und die **offenen Aufgaben** – in der Sprache des Inhalts.

- **Seite:** Seitenmenü **…** → **Mit KI zusammenfassen**. Das Ergebnis erscheint in einer Seitenleiste mit **Als Callout oben einfügen** (Zusammenfassung und Kernpunkte als Hinweis am Seitenanfang), **Aufgaben als Checkliste einfügen** (unter der Schreibmarke), **Kopieren** und **Erneut versuchen**.
- **Datenbank:** Der KI-Knopf in der Werkzeugleiste fasst die Einträge der **aktuellen Ansicht** zusammen – mit ihren Filtern, ihrer Suche und Sortierung, höchstens 300 Einträge. Die Leiste nennt, wie viele es waren („120 von 340 Einträgen“).
- **Eintrag:** KI-Knopf im Kopf des Eintrags; Callout und Checkliste landen im Dokument des Eintrags.
- **Sprachnotiz:** Wandelt der Server Sprachnotizen in Text um ([Sprachnotizen](/media-and-files#sprachnotizen-und-besprechungen)), fasst **Danach mit KI zusammenfassen** das Transkript zusammen; **Darunter einfügen** setzt die Zusammenfassung unter das Transkript.

Lange Seiten werden abschnittsweise gelesen: Jeder Teil wird zusammengefasst, dann werden die Teile zusammengeführt (bei lokaler KI in kleineren Teilen). Sehr lange Inhalte werden nach zwölf Teilen abgeschnitten; die Leiste weist darauf hin. Einträge, die du nicht sehen darfst oder die für die KI gesperrt sind, bleiben außen vor.

## KI für Bilder {since=0.16.1}

Die KI liest ein Bild und gibt dir seinen Text oder macht damit, was du verlangst, etwa „Zeichne diese Skizze als Diagramm nach“. Dafür braucht es ein Modell, das Bilder versteht; fehlt es, sagt Flowplan das.

| Wo | So öffnest du es | Wohin das Ergebnis kommt |
| --- | --- | --- |
| Bild im Dokument | **…** am Bild → **Mit KI auswerten …** | unter das Bild |
| [Notizbuch](/notebook-tools#handschrift-in-text-umwandeln) oder Zeichenblock | mit dem Lasso auswählen → **Mit KI auswerten** | neben die Auswahl; beim Zeichenblock auch unter die Zeichnung |
| [Whiteboard](/whiteboard-collaboration#ki-auf-dem-whiteboard) | Elemente auswählen → **Mit KI auswerten** | neben die Auswahl |

1. Wähle **Text erkennen** oder **Eigene Anweisung** und schreib, was die KI tun soll.
2. Die Antwort erscheint im Dialog. Prüfe und berichtige sie dort.
3. Erst der Knopf zum Einfügen bringt sie auf die Seite – ein ++⌘ Z++ nimmt sie zurück. **Kopieren** lässt die Seite, wie sie ist.

Verlangst du ein Diagramm, bekommst du [Mermaid](/documents)-Quelltext mit Vorschau: in Dokumenten ein Diagrammblock, auf Notizbuchblättern ein Bild, auf Whiteboards bearbeitbare Formen. Lässt sich das Diagramm nicht zeichnen, nennt der Dialog den Grund; berichtige den Quelltext oder wähle **Erneut versuchen**. draw.io-Dateien entstehen nicht.

- Nur für Personen, die die Seite bearbeiten dürfen – nicht auf gesperrten Seiten, in Journalen mit PIN, in Ende-zu-Ende-verschlüsselten Bereichen und auf Seiten, die für die KI gesperrt sind. Jede Frage zählt zu deinem [KI-Kontingent](/ai-quotas).
- Dein Browser schickt das Bild so, wie du es siehst (zugeschnitten, verkleinert, ohne die Ortsdaten des Fotos). Ein Bild von einer anderen Webseite musst du zuerst hochladen, wenn diese das Lesen nicht erlaubt.
- Die Administration und jede Person können **KI für Bilder** unter **Einstellungen → KI** ausschalten. Solange es nie gesetzt wurde, folgt es **Handschrift in Text**.

### Wohin die Daten gehen

Jedes KI-Fenster nennt unten den Anbieter, etwa „Ollama · llama3.1 · lokal“ oder „… · Daten gehen an api.openai.com“. Bei lokaler KI bleibt der Text auf deinem Server; sonst gehen der markierte Text, deine Anweisung und – bei **Seite als Kontext** und Zusammenfassungen – der Seiteninhalt an diesen Anbieter. Flowplan lädt Seiten- und Datenbankinhalte selbst auf dem Server und prüft vorher, ob die KI sie lesen darf.

{since=0.16.0} [Eigene Anweisungen](#eigene-anweisungen) gehen mit jeder Anfrage mit.

Auf Seiten, die die KI nicht lesen darf, sind alle KI-Einträge ausgegraut mit dem Hinweis „KI hat keinen Zugriff auf diese Seite“ – auch für markierten Text. Der Server lehnt solche Anfragen ebenfalls ab.

## Eigene Anweisungen {since=0.16.0}

Klartext (höchstens 4000 Zeichen), etwa zu Sprache, Schreibweise oder Ton, den Flowplan bei jeder KI-Anfrage über den Server mitschickt – für ein lokales Modell, das sonst in eine andere Sprachvariante rutscht, z. B. „Schreibe immer europäisches Portugiesisch („ficheiro“, nicht „arquivo“)“. Das gilt für alle Funktionen über den Server: Schreibassistent, freies Schreiben, Zusammenfassungen, KI fragen, KI-Aktionen, KI-Eigenschaften, Whiteboard und KI-Schritte in Workflows.

- **Für alle:** Administratoren tragen sie unter **Einstellungen → Instanz → KI → Eigene Anweisungen** ein, vorbelegt mit `FLOWPLAN_AI_INSTRUCTIONS` oder `FLOWPLAN_AI_INSTRUCTIONS_FILE` ([Umgebungsvariablen](/configuration-ai-push#ki)). Sie gehen nur an den Anbieter der Instanz, nicht an eigene Anbieter der Personen.
- **Für dich:** **Einstellungen → KI → Meine Anweisungen**, mit jedem Anbieter, den du nutzt – dem der Instanz wie deinem eigenen.

Beide stehen in einem abgegrenzten Block **nach** Flowplans eigenen Anweisungen, erst die der Administration, dann deine. Sie passen Stil und Sprache an, heben die [Schutzregeln](/ai#schutz-vor-prompt-injection) aber nicht auf: Material bleibt Daten, Antworten bleiben Vorschläge. Die [KI auf dem Gerät](/ai#ki-auf-dem-geraet-apple) bekommt sie nicht; ihre Anweisungen entstehen in der App.
