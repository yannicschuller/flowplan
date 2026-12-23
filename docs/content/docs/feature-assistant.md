---
keywords: Funktionen auswählen, Funktionsassistent, Was brauchst du, Assistent öffnen, Bausteine, Funktionen, ausblenden, abschalten, Instanz, Arbeitsbereich, Einführung, Onboarding, Fragen, Vorschlag, KI-Vorschlag, Admin, Schutz-Einstellungen, Registrierung, Einrichtungslink, Einstellungsdatei, Konfigurator, docker-compose, MCP
---

# Funktionen auswählen

Flowplan hat viele Funktionen, und kaum jemand braucht alle. Es gibt sie als Bausteine, die du für dich, einen Arbeitsbereich oder die ganze Instanz ein- und ausschaltest – von Hand oder mit dem Funktionsassistenten, der kurz fragt, wofür du Flowplan nutzt, und eine Auswahl vorschlägt, jede Funktion mit ihrem Grund. Ausgeblendetes bleibt erhalten und ist einen Klick entfernt.

## Die Bausteine {since=0.13.0}

Unter **Einstellungen → Funktionen** stehen die Funktionen als 25 Karten in fünf Gruppen, jede mit Bild, einem Satz und ihrem Schalter. Fährst du mit der Maus über eine Karte oder steht der Fokus darauf, zeigt eine kurze Animation ohne Ton, was die Funktion tut; auf Telefon und Tablet tippst du auf das Bild ([Bausteine als Karten](/settings#bausteine-als-karten)).

| Gruppe | Bausteine |
| --- | --- |
| **Schreiben** | **Dokumente** (immer an), **Notizbücher & Handschrift**, **PDF-Anmerkungen**, **Whiteboards**, **draw.io-Diagramme** |
| **Ordnen** | **Datenbanken** (immer an), **Weitere Ansichten** (Board, Kalender, Zeitleiste, Galerie, Diagramm, Feed und Sprints), **Formulare & Umfragen**, **Dashboards**, **Journal** |
| **Planen & Team** | **Aufgaben & Erinnerungen** (immer an), **Besprechungen & Transkription**, **Kommentare**, **Kalender-Abgleich**, **Zeiterfassung**, **Chat**, **Anrufe**, **Meetings planen** und **Gastlinks** ([Chat](/chat), [Anrufe](/calls), [Meetings planen](/scheduled-meetings)) {since=0.14.0}, [**Terminbuchung**](/appointments) {since=0.17.0}, **E-Mail** ([Mail-Client](/mail-client)) {since=0.16.0} |
| **Lernen** | **Lernkarten** |
| **Teilen & Erweitern** | **Veröffentlichen & öffentliche Links**, **Workflows**, **Marketplace & Erweiterungen**, **KI** |

**Dokumente**, **Datenbanken** und **Aufgaben & Erinnerungen** sind das, was Flowplan ausmacht: Sie haben keinen Schalter. Manche Bausteine brauchen andere: **Kalender-Abgleich** braucht **Weitere Ansichten**, **Gastlinks** brauchen **Meetings planen** und **Anrufe**. {since=0.14.0} Schaltest du einen Baustein aus, geht mit, was ihn braucht (**Damit geht auch: „Kalender-Abgleich“**); schaltest du einen ein, kommt mit, was er braucht.

**Chat**, **Anrufe**, **Meetings planen** und **Gastlinks** sind in jedem Arbeitsbereich zuerst aus, bis die Eigentümer sie unter **Einstellungen → Arbeitsbereich → Funktionen** einschalten ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)). {since=0.14.0} Die **Terminbuchung** auch; der Assistent schlägt sie nicht von selbst vor. {since=0.17.0}

**E-Mail** ist auf einer Instanz aus, bis die Admins den Mail-Client unter **Mail** einschalten ([Mail-Client](/mail-client#einschalten)); bis dahin kann die Karte an sein, aber niemand hat einen Tab **Mail**. {since=0.16.0}

## Drei Ebenen {since=0.13.0}

Eine Funktion kann auf drei Ebenen aus sein. Jede Ebene kann nur weiter einschränken – was die Instanz ausgeschaltet hat, schaltet kein Arbeitsbereich und keine Person wieder ein.

| Ebene | Wer | Wo | Was „aus“ heißt |
| --- | --- | --- | --- |
| **Instanz** | Admins | **Einstellungen → Instanz → Name & Version → Funktionen → Funktionen dieser Instanz** {since=0.14.1} | Weg für alle: kein Einstieg, und der Server lehnt sie ab – auch über API und MCP; Arbeit im Hintergrund pausiert. Vorhandenes öffnet sich nur zum Lesen ([Funktionen dieser Instanz](/instance-features)). |
| **Arbeitsbereich** | Die Eigentümer des Arbeitsbereichs | **Einstellungen → Arbeitsbereich → Funktionen** | Niemand im Arbeitsbereich kann etwas davon anlegen, auch nicht über API und MCP; Mitglieder sehen die Karte ausgegraut mit **In diesem Arbeitsbereich ausgeschaltet**. Vorhandenes bleibt lesbar und bearbeitbar ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)). |
| **Du** | Alle | **Einstellungen → Funktionen** | Nur für dich ausgeblendet: Die Wege, etwas anzulegen, verschwinden; Vorhandenes – auch das von anderen – siehst und öffnest du weiter ([Funktionen ein- und ausblenden](/settings#funktionen-ein-und-ausblenden)). |

Admins legen außerdem fest, mit welchen Funktionen **neue Konten** starten ([Funktionen für neue Konten](/administration#instanz)) – das ist nur eine Vorgabe, die jede Person ändern kann.

## Wo der Assistent erscheint {since=0.13.0}

- **In der Einführung eines neuen Kontos** als Schritt **Was brauchst du?**, nach **Womit möchtest du starten?** ([Die Einführung](/settings#die-einfuehrung)). Die Antwort dort beantwortet schon die erste Frage, etwa **Studium & Schreiben** → **Lernen**. Konten, die die Einführung schon hinter sich haben, sehen den Schritt nicht – auch nicht, wenn sie die Einführung noch einmal öffnen.
- **Jederzeit** unter **Einstellungen → Funktionen → Funktionsassistent → Assistent öffnen** – solange **KI** an ist; mit KI aus fehlt der Assistent dort ([Funktionen ein- und ausblenden](/settings#funktionen-ein-und-ausblenden)). {since=0.16.0}
- **Für Admins** als Schritt **Was braucht deine Instanz?** – siehe [Für die ganze Instanz](#fuer-die-ganze-instanz).

**Schritt überspringen** (in der Einführung) oder **Abbrechen** ändert nichts.

## Die Fragen {since=0.13.0}

Eine Frage nach der anderen, als große Kacheln; die Punkte oben zeigen, wo du bist und welche Fragen beantwortet sind. Jede Frage ist freiwillig.

::: steps

1. **Wofür nutzt du Flowplan?** Persönliches, Arbeit & Projekte, Lernen, Verein & Gemeinschaft (mehrere möglich).
2. **Allein oder im Team?** Allein, mit wenigen Leuten oder mit einem Team. Mit einem Team schlägt der Assistent auch Chat, Anrufe, Meetings planen und Gastlinks vor, mit wenigen Leuten Meetings planen. {since=0.14.0}
3. **Wie sprecht ihr euch im Team ab?** Im Chat von Flowplan, mit einem anderen Tool wie Slack oder Teams oder gar nicht. Ein anderes Tool oder „gar nicht“ schaltet **Chat** aus – auch mit einem Team. {since=0.14.0}
4. **Telefoniert oder trefft ihr euch per Video?** Oft (**Anrufe** und **Meetings planen**), manchmal (**Anrufe**) oder nie (**Anrufe** aus und damit **Gastlinks**). {since=0.14.0}
5. **Ladet ihr Externe zu Terminen ein?** Ja (**Gastlinks**, mit **Anrufe** und **Meetings planen**) oder Nein (**Gastlinks** aus). {since=0.14.0}
6. **Wie schreibst du?** Tippen, mit Stift, Diagramme & Skizzen, PDFs lesen und anmerken (mehrere möglich).
7. **Was planst du?** Wenig, Aufgaben, Projekte, Termine, Arbeitszeit (mehrere möglich).
8. **Möchtest du deine E-Mails in Flowplan lesen?** Ja, meine Postfächer hier (**E-Mail**) oder Nein (**E-Mail** aus). {since=0.16.0}
9. **Soll Flowplan Abläufe für dich erledigen?** Nein, ein paar oder möglichst viele.
10. **Möchtest du KI nutzen?** Ja oder Nein.

:::

Wählst du **Allein**, entfallen die Fragen 3 bis 5, und Antworten darauf zählen nicht mehr. Ein Nein dort wiegt wie ein Nein zur KI: Der Baustein bleibt aus, auch wenn **Mit einem Team** ihn vorschlagen würde. {since=0.14.0}

Mit der Tastatur: ++tab++ erreicht die Antworten, ++space++ wählt eine; **Nächste Frage** {since=0.16.0} und **Zurück** wechseln die Frage. Nach der letzten zeigt **Vorschlag ansehen** das Ergebnis.

## Der Vorschlag {since=0.13.0}

Die Bausteine erscheinen als Karten in ihren Gruppen, wie unter **Einstellungen → Funktionen**. Unter jeder steht, warum sie an oder aus ist, etwa „Weil du „Lernen“ gewählt hast: Lernkarten an“ oder „Whiteboards: vorerst aus – jederzeit einschaltbar“. Was ein Baustein braucht, kommt mit („Weitere Ansichten an, weil Kalender-Abgleich es braucht“). Ohne jede Antwort bleibt alles an – der Assistent blendet nie aus, wonach niemand gefragt hat. Oben steht, wie viele es sind – etwa **6 von 24 Funktionen für dich**.

Mit den Schaltern passt du den Vorschlag an; eine umgestellte Karte sagt **Von dir umgestellt**. **Antworten ändern** führt zurück zu den Fragen. **Übernehmen** blendet für dein Konto aus, was aus ist – nur für dich, auf allen Geräten. Hast du von einem Baustein schon etwas, fragt Flowplan vorher nach („Du hast 3 Stapel – „Lernkarten“ trotzdem ausblenden?“).

Was die Administration für die Instanz oder die Eigentümer für den Arbeitsbereich ausgeschaltet haben, ist ausgegraut, nennt den Grund und lässt sich nicht einschalten; der Assistent ändert daran nichts.

## KI-Vorschlag aus deiner Beschreibung {since=0.13.0}

Hat die Instanz [KI](/ai) und ist die KI-Funktion **Funktionsassistent** für dich an, steht neben den Fragen unter **KI-Vorschlag aus deiner Beschreibung** {since=0.16.0} ein Feld **Beschreib kurz, wofür du Flowplan nutzt**. **Mit KI vorschlagen** schickt den Text (bis 1.000 Zeichen) mit der Liste der Bausteine in einer Anfrage an die KI der Instanz – sonst nichts von dir oder deinen Seiten. Die KI wählt nur aus dieser Liste; ihre Gründe stehen auf den Karten mit **Vorschlag der KI**, deine Antworten auf die Fragen zählen mit. Auch hier ändert sich nichts ohne **Übernehmen**. Die Anfrage zählt zu deinem [KI-Kontingent](/ai-quotas).

Admins schalten die Funktion unter **Einstellungen → Instanz → KI** ab, du selbst unter **Einstellungen → KI**. Ohne KI, wenn **KI** im Arbeitsbereich aus ist oder du sie ausgeblendet hast, fehlt das Feld – die Fragen funktionieren immer, auch wenn die KI einmal keinen brauchbaren Vorschlag liefert.

## Für die ganze Instanz {since=0.13.0}

Admins sehen in der Einführung nach **Instanz einrichten** den Schritt **Was braucht deine Instanz?**; jederzeit geht es unter **Einstellungen → Instanz → Name & Version → Funktionen → Funktionen dieser Instanz → Assistent öffnen** {since=0.14.1}. Zu den Fragen kommen zwei:

- **Wer kann sich auf deiner Instanz registrieren?** Nur eingeladene Personen oder jeder.
- **Wie viele Personen werden sie ungefähr nutzen?** Bis 10, bis 100 oder mehr als 100.

Im Vorschlag wählst du unter **Wie übernehmen?**:

- **Nur für neue Konten ausblenden** – wird zu [Funktionen für neue Konten](/administration#instanz); jede Person kann Ausgeblendetes wieder einblenden.
- **Für alle abschalten** – wird zu [Funktionen dieser Instanz](/instance-features): aus für alle, auch über API und MCP. Flowplan fragt vorher nach und nennt, was es davon auf der Instanz schon gibt.

Darunter stehen die **Schutz-Einstellungen**, die deine Antworten nahelegen, jede mit ihrem bisherigen Wert:

- bei offener Registrierung **Veröffentlichen erst 7 Tage nach der Registrierung** und **Höchstens 20 öffentliche Links pro Tag und Konto**; bei mehr als 100 Personen **Höchstens 10** ([Grenzen für Konten](/account-limits));
- **Registrierung für alle öffnen** oder **Registrierung schließen – nur mit Einladung**, je nach Antwort.

Vorgeschlagen wird nur, was etwas ändert und strenger ist als bisher; geändert wird nur, was du anhakst. Jede Änderung steht wie sonst im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll).

Danach startet dein eigener Schritt **Was brauchst du?** gleich beim Vorschlag mit deinen Antworten.

## Als Link weitergeben {since=0.13.0}

Ein Vorschlag für die Instanz lässt sich weitergeben, ohne dass sich etwas ändert: als **Einrichtungslink** oder als Einstellungsdatei. So schickt dir der [Konfigurator auf flowplan.org](#der-konfigurator-auf-flowplan-org), ein KI-Assistent über [MCP](#mit-ki-assistenten-mcp) oder eine andere Instanz einen fertigen Vorschlag.

- **Als Link kopieren** und **Als Einstellungsdatei herunterladen** stehen unter dem Vorschlag in **Was braucht deine Instanz?**. Mit dabei sind die Karten, wie sie gerade stehen, **Wie übernehmen?**, die Schutz-Einstellungen, die die Instanz damit hätte (angehakte und schon geltende), und deine Antworten. Die Datei ist eine [Einstellungsdatei](/move-instance#einstellungen-exportieren-importieren) mit nur diesen Werten (`modulesOff` oder `modulesDefault` und die Schutz-Einstellungen); du importierst sie unter **Einstellungen → Instanz → Name & Version → Einstellungsdatei → Einstellungen exportieren / importieren** {since=0.14.1}.
- Ein Einrichtungslink sieht so aus: `https://flowplan.example.com/#setup?config=v1.…`. Der Vorschlag steckt im Link selbst – auf dem Server wird nichts gespeichert, und Geheimnisse wie Passwörter oder Schlüssel trägt ein Link nie (ein Link mit einem solchen Feld wird abgelehnt).

**Wer den Link öffnet:**

- **Als Admin** öffnet sich **Was braucht deine Instanz?** gleich beim Vorschlag, ausgefüllt aus dem Link, mit dem Hinweis **Vorschlag aus einem Link – prüfe ihn, bevor du ihn übernimmst.** und der Quelle (etwa „flowplan.org-Konfigurator“). Die Schutz-Einstellungen stehen als Zeilen da, aber nicht angehakt. Geändert wird erst mit **Übernehmen** und den Rückfragen danach. Was diese Flowplan-Version nicht kennt (eine Funktion einer neueren Version), wird ausgelassen und im Hinweis genannt.
- **Ohne Adminrechte** erscheint **Dieser Link richtet eine Instanz ein und ist für Admins gedacht.** Blendet der Link Funktionen nur für neue Konten aus, kannst du sie mit **Für mich ausblenden** in deinem eigenen Konto ausblenden – nur ausblenden, nie einblenden, und für niemanden sonst.
- **Nicht angemeldet:** Nach der Anmeldung geht es mit dem Link weiter.

Nach dem Öffnen verschwindet der Link aus der Adresszeile, damit er nicht versehentlich als Lesezeichen gespeichert oder weitergegeben wird. Ist sein Vorschlag zu lang (über 2.048 Zeichen), beschädigt oder aus einer neueren Flowplan-Version, sagt Flowplan das und ändert nichts.

### Für Entwickler: das Format

`config` ist `v1.` gefolgt von base64url (ohne `=`) des UTF-8-JSON `{"level": "instance-off" | "default-hidden", "off": [Baustein-IDs], "settings": {"allowSignup": …, "publicMinAgeDays": …, "publicDailyLimit": …}, "answers": {Frage: [Antworten]}, "source": "website" | "mcp" | "app"}` – nur `level` ist Pflicht. Die IDs und die genaue Beschreibung stehen in `feature-catalog.json` im Repository (`setupLink`). Unbekannte Felder oben, falsche Werte und Feldnamen, die nach Geheimnissen klingen, machen den Link ungültig; unbekannte Bausteine, Fragen und Einstellungen werden ausgelassen.

## Mit KI-Assistenten (MCP) {since=0.13.0}

Über [MCP](/mcp-tools#funktionen) liest und ändert ein KI-Assistent deine eigenen Funktionen, nie die der Instanz:

- `list_features` listet die Bausteine und wo einer aus ist (Instanz, Arbeitsbereich oder du).
- `set_my_features` blendet Bausteine für dich aus oder ein, mit denselben Regeln wie **Einstellungen → Funktionen**.
- `propose_instance_features` liefert einen Einrichtungslink und eine Einstellungsdatei – eine Admin-Person öffnet den Link im Browser und übernimmt ihn dort. Nicht einmal der Token einer Admin-Person ändert so die Instanz.

## Der Konfigurator auf flowplan.org {since=0.13.0}

Schon vor der Installation stellt der Konfigurator unter [flowplan.org/konfigurator](https://flowplan.org/konfigurator) dieselben Fragen im Browser – auch die zwei zur Instanz – und zeigt den Vorschlag als Karten mit Bild, Grund und Schalter. Deine Antworten bleiben in deinem Browser: keine Cookies, nichts wird gespeichert oder verschickt.

Freiwillig kannst du mit **Beschreib es mit eigenen Worten** eine KI aus einem kurzen Text (bis 1.000 Zeichen) Funktionen vorschlagen lassen, über Frag Flo auf ask.flowplan.org. Geschickt werden nur der Text, die Sprache und deine Antworten – Links, E-Mail-Adressen und Nummern im Text werden unkenntlich gemacht, gespeichert wird nichts. Ist der Dienst nicht erreichbar, fehlt der Schritt; **Ohne KI zum Vorschlag** überspringt ihn.

Unter **Auf deine Instanz bringen** wählst du wie in der App **Wie übernehmen?** und nimmst den Vorschlag auf drei Wegen mit, alle in deinem Browser erzeugt:

- **Einstellungsdatei** – für eine laufende Instanz: unter **Einstellungen → Instanz → Name & Version → Einstellungsdatei → Einstellungen exportieren / importieren** {since=0.14.1} hochladen, prüfen, übernehmen. Sie enthält nur die Funktionen und die Schutz-Einstellungen.
- **docker-compose.yml + .env** – für eine neue Instanz mit Docker: die Compose-Einrichtung der [Installation](/installation) mit dem, was deine Antworten brauchen – ein Whisper-Container für Besprechungen, Ollama für KI, E-Mail für Teams, die Kalender-Apps für den Kalender-Abgleich. Geheimnisse bleiben leer, daneben steht der Befehl, mit dem du sie erzeugst. Die .env kommt als `flowplan.env`; speichere sie als `.env` neben der `docker-compose.yml`.
- **Einrichtungs-Link** – gib die https-Adresse deiner Instanz ein (sie kommt auch als `APP_URL` in die .env) und kopiere den Link. Eine Admin-Person öffnet ihn und übernimmt den Vorschlag dort ([Als Link weitergeben](#als-link-weitergeben)).
