---
keywords: Ende-zu-Ende, E2E, Verschlüsselung, Passwort, privat, geschützte Seite, Schutzpasswort, Seite sperren, Seite schützen, mit Passwort schützen
---

# Verschlüsselte Bereiche

Ein verschlüsselter Bereich ist für Tagebücher, Passwörter und andere vertrauliche Notizen gedacht. Inhalte, Dateien und auf Wunsch die Titel werden in deinem Browser ver- und entschlüsselt. Der Server – und damit auch Betreiber, Sicherungen und der Speicheranbieter – sieht nur Chiffretext.

## Was geschützt ist – und was nicht

| | Verschlüsselt |
| --- | --- |
| Text der Dokumente | ja |
| Dateien und Bilder in den Dokumenten | ja, samt Dateiname und Typ |
| Dateien in [Ordnern](#ordner), ihre Namen und Vorschaubilder | ja |
| Seitentitel | nur mit **Titel verschlüsseln** beim Anlegen des Bereichs |
| Seitenstruktur, Symbole, Zeitpunkte, Größen | nein |
| Name des Bereichs und wer Mitglied ist | nein |

Die Verschlüsselung schützt vor dem Mitlesen auf dem Server und in Sicherungen. Sie schützt **nicht** vor einem Server, der absichtlich veränderten Programmcode ausliefert: Eine Web-App führt den Code aus, den der Server schickt. Wer dem Betreiber der Instanz grundsätzlich nicht vertraut, sollte vertrauliche Daten nicht über dessen Instanz bearbeiten.

## Schlüssel einrichten

Beim ersten verschlüsselten Bereich – oder unter **Einstellungen → Konto & Sicherheit → Ende-zu-Ende-Verschlüsselung** – richtest du deine Schlüssel ein:

::: steps

1. Eine **Passphrase** wählen (mindestens 10 Zeichen, am besten ein ganzer Satz). Sie ist nicht dein Anmeldepasswort und verlässt deinen Browser nie.
2. Den **Wiederherstellungsschlüssel** sichern: 52 Zeichen in Vierergruppen, zum **Herunterladen** oder **Drucken**. Erst wenn du bestätigst, ihn sicher aufbewahrt zu haben, wird eingerichtet.

:::

> [!WARNING]
> Wer Passphrase **und** Wiederherstellungsschlüssel verliert, verliert den Zugang zu seinen verschlüsselten Daten. Weder die Administration noch der Betreiber können sie wiederherstellen – der Server hat die Schlüssel nie gesehen.

Unter **Einstellungen → Konto & Sicherheit → Ende-zu-Ende-Verschlüsselung** lassen sich die Passphrase ändern und ein neuer Wiederherstellungsschlüssel erzeugen. {since=0.17.2} Der alte gilt, bis du bestätigst, den neuen sicher aufbewahrt zu haben, und **Schlüssel ersetzen** wählst. Nur wenn beides verloren ist: **Schlüssel zurücksetzen …** ganz unten in der **Gefahrenzone**. Danach muss dir ein Mitglied den Zugang zu jedem verschlüsselten Bereich neu geben. Neue Passphrase, neuer Wiederherstellungsschlüssel und Zurücksetzen bestätigst du zur Sicherheit noch einmal – mit deinem Passwort, einem Code aus der Authenticator-App, einem Passkey oder einer frischen Anmeldung. {since=0.16.0}

## Entsperren und automatisches Sperren

Verschlüsselte Seiten zeigen zuerst **Entsperren**. Mit der Passphrase (oder dem Wiederherstellungsschlüssel und einer neuen Passphrase) entschlüsselst du deine Schlüssel – nur in diesem Browser-Tab und nur im Arbeitsspeicher. Neu laden, **Jetzt sperren** oder eine Zeit ohne Aktivität (Standard 15 Minuten, einstellbar auf 5, 15, 30 oder 60) sperren wieder. Auf dem Gerät bleibt keine lesbare Kopie zurück; offline öffnen lassen sich verschlüsselte Seiten deshalb nicht.

{since=0.16.1} Bricht die Verbindung ab, während du schreibst, behält das Gerät die Änderungen – nur verschlüsselt – und sendet sie, sobald die Instanz wieder antwortet ([Nicht gesendete Änderungen](/what-works-offline#nicht-gesendete-aenderungen)). Wurde der Schlüssel des Bereichs inzwischen erneuert, warten sie, bis du entsperrst.

Während eines Anrufs in einem verschlüsselten Bereich sperrt sich nichts von selbst, damit die Untertitel weiterlaufen; danach zählt die Zeit neu. {since=0.16.0}

## Bereich anlegen

**Bereich hinzufügen** → Name → **Verschlüsselter Bereich** anhaken, auf Wunsch **Titel verschlüsseln** → **Bereich erstellen**. Ein verschlüsselter Bereich ist immer privat. In der Seitenleiste trägt er ein grünes Schloss.

Verschlüsselte Bereiche enthalten **Dokumente und Ordner**. Datenbanken, Whiteboards, Dashboards und Journale sind hier (noch) nicht möglich – ein Tagebuch schreibst du als Dokumente, z. B. eine Seite pro Monat.

## Mitglieder

Über das Schloss neben dem Bereichsnamen (oder **Mitglieder** auf einer Seite) öffnet sich **Mitglieder und Schlüssel**:

- **Hinzufügen**: Eigentümer des Bereichs oder des Arbeitsbereichs geben einem Mitglied den Schlüssel (**Schlüssel geben**). Das geht nur entsperrt, und nur für Personen, die ihre eigenen Schlüssel schon eingerichtet haben. Neue Mitglieder lesen auch alle älteren Inhalte.
- **Entfernen** oder **Bereich verlassen**: Der Bereich bekommt sofort einen neuen Schlüssel; die entfernte Person kann neue Inhalte nicht mehr lesen. **Was sie vorher schon entschlüsseln konnte, kann sie behalten haben** – alte Inhalte werden nicht neu verschlüsselt. Wer aus dem Arbeitsbereich entfernt wird, verliert die Schlüssel ebenso.
- **Neuer Schlüssel**: Den Schlüssel eines Bereichs erneuern seine Eigentümer und die des Arbeitsbereichs; steht nach dem Entfernen oder Verlassen noch ein neuer Schlüssel aus, auch Mitglieder, die schreiben dürfen – nie Mitglieder, die nur lesen. Erneuert jemand anderes den Schlüssel, bekommt die Eigentümerin oder der Eigentümer des Bereichs eine Benachrichtigung. {since=0.16.0}

## Ordner {since=0.17.0}

Ein [Ordner](/folders) im verschlüsselten Bereich sieht aus wie jeder andere. Dein Gerät verschlüsselt Dateien, Namen, Typen und Vorschaubilder vor dem Hochladen; auch Sortieren, Suchen, Vorschau und das ZIP entstehen auf dem Gerät.

- **Was geht:** Dateien und ganze Ordner hochladen, umbenennen, verschieben, kopieren, [Versionen](/folders), Papierkorb, als ZIP herunterladen. Bilder, PDFs, Videos, Audio und Textdateien öffnen sich in Flowplan, alles andere wird heruntergeladen.
- **Aufnahmeort:** Fotos und Videos behalten ihn hier, weil der Server nicht hineinsehen kann. {since=0.17.1}
- **Grenzen:** 50 MB pro Datei, 500 MB pro ZIP. Ein Ordner zeigt die neuesten 5.000 Dateien.
- **In einen normalen Bereich** verschieben oder kopieren: Dein Gerät entschlüsselt die Dateien, danach können der Server und alle mit Zugriff auf den Zielordner sie lesen.
- **Aus einem normalen Bereich** hinein: Dein Gerät verschlüsselt sie. Das lesbare Original liegt danach im Papierkorb, außer du wählst **Original sofort endgültig löschen**. In älteren Sicherungen kann es länger bleiben, und sein Dateiname bleibt im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll) der Instanz.
- Zwischen Bereichen kommt nur die aktuelle Version mit.

Wie viele Dateien es sind, ihre ungefähre Größe, wer sie wann hochgeladen hat und die Namen der Ordner (ohne **Titel verschlüsseln**) sieht der Server.

## Was in verschlüsselten Bereichen nicht geht

Alles, wofür der Server den Inhalt lesen müsste, ist hier abgeschaltet und wird vom Server verweigert:

- Suche, KI, Vorschauen, „Verwandte Seiten“ und unverknüpfte Erwähnungen
- Kommentare und Textkommentare, Erwähnungen mit Benachrichtigung
- Freigabelinks, Teilen einzelner Seiten und Veröffentlichung
- Versionsverlauf, Vorlagen, Duplizieren, Verschieben in andere Bereiche (hinein wie heraus)
- [Tags und Seiteneigenschaften](/page-tags#tags-und-eigenschaften)
- Für [Ordner](#ordner): Dateien sammeln, Netzlaufwerk und Office-Bearbeitung {since=0.17.0}
- Export als PDF, DOCX, EPUB, Markdown vom Server, Git-Export
- Webhooks erhalten nur die Seiten-ID, MCP-Clients nur Metadaten
- Untertitel über den Server: In Anrufen kommen sie hier nur von Geräten, die [Sprache selbst erkennen](/call-features#untertitel-vom-eigenen-geraet) {since=0.16.0}

## Export und Sicherung

Im Editor stehen zwei Wege bereit:

- **Markdown (entschlüsselt)**: Der Browser wandelt die Seite in Markdown um und speichert die Datei – der Klartext läuft nicht über den Server.
- **Verschlüsseltes Archiv**: alle Seiten des Bereichs als Chiffretext, dazu deine verschlüsselten Bereichsschlüssel und dein mit Passphrase und Wiederherstellungsschlüssel gesicherter Schlüssel. Ohne Passphrase oder Wiederherstellungsschlüssel ist es unlesbar.

Normale Instanzsicherungen enthalten verschlüsselte Bereiche ebenfalls nur als Chiffretext.

## Geschützte Seiten {since=0.13.4}

Nicht jede vertrauliche Seite braucht einen verschlüsselten Bereich. Eine **geschützte Seite** liegt in einem normalen Bereich und öffnet sich erst mit dem **Schutzpasswort** des Bereichs oder einem Passkey – ähnlich wie gesperrte Notizen auf dem iPhone. Datenbanken, Whiteboards und alles andere funktionieren dort wie gewohnt.

> [!WARNING]
> Geschützte Seiten schützen vor Blicken, sind aber **keine Verschlüsselung**: Der Server speichert den Inhalt im Klartext, und wer Zugriff auf den Server oder seine Sicherungen hat, kann ihn lesen. Für echte Verschlüsselung nutze einen [verschlüsselten Bereich](#bereich-anlegen).

### Schutzpasswort festlegen

Unter **Bereichseinstellungen … → Schutzpasswort** legt fest, wer den Bereich verwaltet – sein Eigentümer und die Eigentümer des Arbeitsbereichs –, ein Passwort mit mindestens 8 Zeichen. Ändern und Entfernen verlangen das bisherige Passwort; nach einer Änderung sind alle anderen Sitzungen wieder gesperrt. Wird das Passwort entfernt, sind alle geschützten Seiten des Bereichs wieder offen. Fehlt es noch, wenn du eine Seite schützen willst, öffnet **Schutzpasswort festlegen** in der Meldung diese Stelle. {since=0.17.1}

### Seite schützen

Wer eine Seite bearbeiten darf, wählt im Seitenmenü oder im Kontextmenü der Seitenleiste **Mit Passwort schützen**. Das geht für Dokumente, Datenbanken, Whiteboards, Notizbücher und Dashboards und gilt für alles darunter: Unterseiten, Einträge und ihre Dokumente. In der Seitenleiste trägt die Seite einen Schlüssel, ihr Titel bleibt sichtbar. Ausschalten lässt sich der Schutz an derselben Stelle (bis 0.17.0 **Passwortschutz aufheben**), aber nur, solange der Bereich entsperrt ist.

Das Schützen widerruft alle Links zum Teilen und Veröffentlichungen der Seite und der Seiten darunter und schaltet öffentliche Formulare ihrer Datenbanken ab. Neue lassen sich nicht anlegen – auch nicht, wenn der Bereich gerade entsperrt ist.

### Entsperren

Eine geschützte Seite zeigt zuerst **Diese Seite ist geschützt**. Mit dem Schutzpasswort oder **Mit Passkey entsperren** öffnet sich der ganze Bereich für diese Sitzung – in diesem Browser oder dieser App, nicht auf deinen anderen Geräten. Er bleibt offen, bis 15 Minuten lang keine geschützte Seite mehr geöffnet wurde oder du im Seitenmenü **Passwort wieder verlangen** wählst.

Der Passkey muss dich erkennen: Face ID, Touch ID, Windows Hello, Fingerabdruck oder die PIN des Geräts. Ein Sicherheitsschlüssel, der nur die Berührung prüft, genügt nicht. Einen Passkey legst du unter **Einstellungen → Konto & Sicherheit → Passkeys** an. In der App für iPhone, iPad und Android, deren Fenster keine Passkeys anbietet, entsperrst du stattdessen mit Face ID, Touch ID oder dem Fingerabdruck (siehe unten); in der Desktop-App gibt es den Passkey dort, wo ihr Fenster Passkeys kann (Windows Hello, Touch ID in neueren Versionen für den Mac), sonst ebenfalls nur das Passwort.

{since=0.16.0} **Face ID, Touch ID oder Fingerabdruck in der App:** Beim Entsperren mit dem Schutzpasswort **In dieser App künftig mit Face ID entsperren** ankreuzen (auf Android heißt es Fingerabdruck oder Gesichtsentsperrung). Danach öffnet **Mit Face ID entsperren** den Bereich in dieser App. Die App bewahrt einen zufälligen Schlüssel hinter der Biometrie des Geräts auf, der Server kennt nur dessen Prüfsumme. Er gilt nur für die Anmeldung dieser App und für die Bereiche, die du dort einmal mit dem Passwort entsperrt hast. Ein neues Schutzpasswort, neue Fingerabdrücke oder Gesichter, das Abmelden der App oder **Einstellungen → Konto & Sicherheit → Entsperren in der App → Entfernen** beenden ihn.

Nach fünf falschen Passwörtern folgt eine Pause von fünf Minuten, nach zwanzig an einem Tag ist bis zum nächsten Tag Schluss. Gibt jemand fünfmal ein falsches Passwort ein, werden der Eigentümer des Bereichs und die Person, die das Passwort festgelegt hat, benachrichtigt.

Ist das Passwort vergessen, entfernen Eigentümer des Arbeitsbereichs es auf dem Sperrbildschirm mit **Schutzpasswort zurücksetzen**. Das bestätigen sie noch einmal – mit ihrem Passwort, einem Code aus der Authenticator-App, einem Passkey oder einer frischen Anmeldung. Das Zurücksetzen steht im Aktivitäts- und im Sicherheitsprotokoll, und wer das Passwort festgelegt hat, wird benachrichtigt.

### Was gesperrt bleibt

Solange der Bereich nicht entsperrt ist, liefert der Server nichts vom Inhalt: weder die Seite noch ihre Unterseiten, Einträge und Dateien, keine Vorschauen, Rückverweise, Kommentare, Versionen und Exporte, kein Inhaltsarchiv und kein Duplizieren. Immer – auch entsperrt – gilt:

- Die Suche findet geschützte Seiten nur über ihren Titel. Text, Einträge, Kommentare und Dateien kommen gar nicht in den Suchindex.
- Die KI liest sie nicht, Workflows auch nicht; Benachrichtigungen über sie zeigen keinen Text.
- API-Tokens und MCP bekommen nichts davon: Sie können nicht entsperren und erhalten „Diese Seite ist geschützt“.
- Die Offline-Kopie auf dem Gerät enthält sie nicht.
- Verschieben geht nur in einen Bereich mit Schutzpasswort, und Kopien geschützter Seiten sind wieder geschützt.

## Technik

X25519-Schlüsselpaare, AES-256-GCM, PBKDF2-SHA256 mit 600 000 Durchläufen für die Passphrase, alles über die WebCrypto-Schnittstelle des Browsers (aktuelle Versionen von Chrome, Edge, Firefox und Safari). Das vollständige Design mit Bedrohungsmodell steht in [`docs/e2ee-design.md`](https://github.com/yannicschuller/flowplan/blob/main/docs/e2ee-design.md).
