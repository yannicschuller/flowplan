---
keywords: Posteingang, Inbox, Benachrichtigung, Push, E-Mail, Telegram, ntfy, Matrix, Gotify
---

# Posteingang und Benachrichtigungen

Was im Posteingang landet und wie du davon erfährst: per E-Mail, als Push auf Telefon und Desktop oder in Telegram, Gotify, ntfy und Matrix.

## Posteingang

Der **Posteingang** sammelt:

- Erwähnungen,
- Kommentare, die dich betreffen (siehe [unten](#wer-von-kommentaren-erfaehrt)), und Antworten in Textkommentaren, an denen du beteiligt bist,
- [Datums-Erinnerungen](/databases#datums-erinnerungen) – nur für Datumsfelder, die du sehen darfst: Verbirgt eine Leseregel das Feld, lässt sich keine Erinnerung setzen, und eine vorhandene bleibt stumm; bei wiederkehrenden Einträgen holt Flowplan verpasste Termine höchstens ein Jahr zurück nach, {since=0.11.5}
- **Heute fällig** – keine Erinnerung: Ab 8 Uhr kommt einmal jede offene Aufgabe aus einem Dokument (auch aus dem Dokument eines Eintrags), die dir zugewiesen ist und heute fällig wird – auch ohne gesetzte Erinnerung. Die Zeile nennt den Grund und bei Einträgen deren Titel; die Glocke mit Strich (auf dem Telefon im Menü `⋯`) führt zur eigenen Einstellung **Fällige Aufgaben**, wo du es ausschaltest. Standardmäßig kommt es nur im Posteingang – kein Push, keine E-Mail, keine Chat-App; wer vorher **Erinnerungen** angepasst hatte, behält diese Kanäle auch dafür. Dieselbe Aufgabe in zwei Einträgen meldet sich je Eintrag. {since=0.14.1}
- Kommentare und Einträge von Gästen über Freigabelinks,
- mit dir geteilte Seiten und Arbeitsbereiche,
- Anfragen, jemandem Zugang zu einer Seite zu geben, die du teilen darfst, und wie über deine eigenen entschieden wurde, {since=0.12.5}
- Änderungen an Seiten, denen du folgst (eigene Seiten folgst du beim Anlegen automatisch; **Benachrichtigen** im Menü `⋯` der Seite schaltet das Folgen um, auf dem Telefon **Folgen**),
- Meldungen aus Automationen.

### So ist der Posteingang aufgebaut {since=0.11.6}

Die Glocke im Kopf der Seitenleiste (auf dem Telefon der Eintrag **Posteingang**) öffnet den Posteingang als Fenster neben der Seitenleiste, 390 Pixel breit, über der geöffneten Seite; ++Esc++ oder der Schließen-Knopf schließen es, die Adresse `#inbox` öffnet es über dem letzten Ort. {since=0.15.1} Benachrichtigungen stehen in einer Liste nach Tagen – **Heute**, **Letzte Woche**, **Älter**. Jede Zeile zeigt, wer etwas getan hat, was und wo – etwa „**Jonas Weber** hat dich in einem Kommentar erwähnt · Q1-Roadmap“ – und darunter die ersten Worte des Kommentars, die Aufgabe oder das Datum. Ungelesene haben fetten Text. Die Texte erscheinen in deiner Sprache; Benachrichtigungen von vor dem Update zeigen ihren bisherigen Text.

Wo etwas zu tun ist, steht ein Knopf daneben: **Antworten** bei Kommentaren, **Zur Aufgabe**, **Zum Eintrag** bei Erinnerungen, **Prüfen** bei einer Freigabe im Workflow und **Zum Vorfall** bei Sicherheitsvorfällen, die **Warnung** oder **Kritisch** tragen. Ein Klick auf die Zeile öffnet ebenfalls, wohin sie führt, und markiert sie als gelesen.

Gleichartige Benachrichtigungen desselben Tages fasst der Posteingang zu einer Zeile zusammen – mehrere Vorfälle derselben Regel („2 Sicherheitsvorfälle: Abtasten von Adressen und IDs“) oder mehrere Kommentare einer Person auf derselben Seite. Ein Klick klappt sie auf; **Alle davon als gelesen markieren** und **Alle davon entfernen** wirken auf alle zusammen.

Mit der Maus erscheinen beim Darüberfahren **Als gelesen markieren** bzw. **Als ungelesen markieren**, **Benachrichtigungseinstellungen** und **Entfernen**; auf Telefon und Tablet stehen sie mit dem Öffnen im Menü `⋯` jeder Zeile. {since=0.15.1} Der Trichter im Kopf filtert nach **Status** (**Ungelesen und gelesen**, **Ungelesen**) und **Art**; ein Punkt zeigt einen aktiven Filter. Das Menü `⋯` daneben hat **Alle als gelesen markieren** und **Gelesene entfernen**. Die Zahl an der Glocke zählt alle ungelesenen Benachrichtigungen.

### Wer von Kommentaren erfährt

Ein neuer Kommentar – auf einer Seite, an einem Datenbankeintrag oder als neuer Textkommentar – benachrichtigt nicht den ganzen Arbeitsbereich, sondern nur:

- wer der Seite folgt (wer eine Seite anlegt, folgt ihr automatisch; bei einem Eintrag: wer der Datenbank folgt),
- die Besitzerin oder den Besitzer der Seite,
- bei einem Eintrag: wer ihn angelegt hat und die Personen in seinen Personen-Eigenschaften (etwa **Zugewiesen**),
- wer auf derselben Seite bzw. demselben Eintrag schon kommentiert hat,
- wer im Kommentar mit `@` erwähnt wird – bei Seiten- und Eintragskommentaren mit vollem Namen oder E-Mail-Adresse (`@Anna Berg`). Wer erwähnt wird und ohnehin dazugehört, bekommt nur eine Benachrichtigung, die Erwähnung.

Antworten in einem Textkommentar erreichen alle, die in diesem Thread schon geschrieben haben, und die darin Erwähnten. Nie benachrichtigt werden die verfassende Person selbst und wer die Seite oder den Eintrag nicht sehen darf. Wer bei einer Seite mitlesen will, folgt ihr über die Glocke.

**Standardmäßig** kommt, was dich direkt betrifft – Erwähnungen, geteilte Seiten, Kommentare, Erinnerungen –, im Posteingang, als Push, per E-Mail und in verbundenen [Chat-Apps](#chat-apps). Gastkommentare kommen ohne E-Mail und ohne Chat-App. **Fällige Aufgaben** {since=0.14.1}, **Änderungen an Seiten, denen du folgst, und Automationen landen nur im Posteingang**, damit nicht jede kleine Bearbeitung eine Mitteilung oder Mail auslöst. Unter **Einstellungen → Benachrichtigungen** lässt sich das je Art und Kanal ändern; **Auf Standard zurücksetzen** stellt den Ausgangszustand wieder her.

**Aufbewahrung:** Gelesene Benachrichtigungen werden nach 90 Tagen gelöscht, ungelesene nach einem Jahr; je Person bleiben höchstens die neuesten 1.000. Der Posteingang zeigt zuerst die neuesten 100; **Ältere laden** holt jeweils 50 weitere.

**Für Administratoren: Sicherheitsvorfälle der Instanz.** Admins sehen bei den Benachrichtigungsarten eine eigene Zeile **Sicherheitsvorfälle der Instanz**: was die [Erkennungsregeln](/security-monitoring#sicherheit) auf der ganzen Instanz finden (Passwort-Raten, neue Adminrechte, Abtasten …). Jeder Admin stellt selbst ein, wie die Vorfälle ankommen – Posteingang, Push, E-Mail und Chat-Apps sind standardmäßig an – und welche: **Alle Vorfälle** (Standard) oder **Nur kritische**. Die Auswahl gilt für alle Kanäle dieser Art; unter **Einstellungen → Instanz → Angriffe & Vorfälle** erscheint jeder Vorfall trotzdem. Ein Klick oder Tipp auf die Mitteilung öffnet die Seite des Vorfalls. Die Zeile **Sicherheitshinweise** betrifft nur das eigene Konto (neue Anmeldung, falsche Journal-PIN, abgeschaltete Chat-App); wer dort vor dem Update Kanäle ausgeschaltet hatte, hat sie für Sicherheitsvorfälle ebenfalls aus. Andere Personen sehen die Zeile nicht.

**Für Administratoren: Meldungen zu öffentlichen Inhalten.** {since=0.12.4} Meldet jemand über **Inhalt melden** eine veröffentlichte oder geteilte Seite oder ein öffentliches Formular, bekommen alle Admins eine Benachrichtigung dieser Art – standardmäßig im Posteingang, als Push und per E-Mail, nicht in Chat-Apps. Ein Klick öffnet die Meldung unter **Einstellungen → Instanz → Meldungen** ([Meldungen zu öffentlichen Inhalten](/content-reports)). Andere sehen die Zeile nicht. Wird ein eigener öffentlicher Inhalt nach einer Meldung eingeschränkt, kommt die Begründung als **Sicherheitshinweis** – per E-Mail auch dann, wenn E-Mails dafür ausgeschaltet sind.

**Für Administratoren: Warnungen zum Server.** {since=0.16.1} [Warnungen](/operations#warnungen-zum-server) kommen im Posteingang, als Push und in Chat-Apps, **kritische** (eigene Zeile) auch per E-Mail.

Ungelesenes ist markiert und lässt sich filtern. Ein Klick öffnet die Stelle, bei Textkommentaren direkt den Thread. Mitteilungen ohne Seite führen an ihren Ort in der App: ein Sicherheitsvorfall auf seine Seite unter **Einstellungen → Instanz → Angriffe & Vorfälle**, eine neue Anmeldung zu den angemeldeten Geräten, eine abgeschaltete Chat-App zu ihren Verbindungen – auch beim Tipp auf die Push-Mitteilung und über den Link in E-Mail und Chat-App.

### Benachrichtigungen von Workflows

[Workflows](/workflows) melden sich über zwei eigene Arten, die du unter **Einstellungen → Benachrichtigungen** je Kanal abschalten kannst: **Nachrichten von Workflows** (was ein Workflow verschickt) und **Fehler, Pausen und Freigaben von Workflows** – so verpasst du keine Freigabe, wenn du die Nachrichten stummschaltest. Eine Freigabe-Benachrichtigung öffnet die Workflow-Seite mit dem Reiter **Freigaben**.

### Zugangsanfragen {since=0.12.5}

Bittet jemand mit Lesezugriff darum, dass eine weitere Person eine Seite ansehen darf ([Zugang für jemanden anfragen](/sharing#zugang-fuer-jemanden-anfragen)), bekommen alle, die die Seite teilen dürfen, eine Benachrichtigung der Art **Zugangsanfragen für andere** – standardmäßig im Posteingang, als Push, per E-Mail und in Chat-Apps. Im Posteingang stehen **Genehmigen** und **Ablehnen** direkt in der Zeile; ein Klick auf die Zeile öffnet die Seite mit **Seite teilen**. Ist entschieden, verschwindet die Benachrichtigung bei allen, und wer gefragt hat, erfährt das Ergebnis über dieselbe Art.

### Lernerinnerungen {since=0.10.0}

Die tägliche [Lernerinnerung](/flashcards-app#lernerinnerung) für Lernkarten ist eine eigene Art: **Lernerinnerungen**. Sie kommt standardmäßig nur als **Push** – nicht in den Posteingang, nicht per E-Mail und nicht in Chat-Apps; anders als bei den übrigen Arten hängt Push hier nicht am Posteingang. Schaltest du den Posteingang dafür ein, steht sie auch dort. Ein Tipp öffnet **Lernen**. Die Uhrzeit stellst du unter **Lernen** ein, nicht hier.

### Ton in der offenen App {since=0.11.0}

Solange Flowplan im Browser oder im Fenster der Desktop-App offen ist, spielt eine neue Benachrichtigung einen kurzen, leisen Ton – in nur einem Tab, nicht für eigene Automationen oder Workflows direkt nach deiner Änderung. Unter **Einstellungen → Benachrichtigungen → Ton** wählst du **Aus**, **Sanft** (Standard), **Klar** oder **Glocke**; **Anhören** spielt ihn vor. Der Browser erlaubt Töne erst, nachdem du einmal in Flowplan geklickt oder getippt hast. In der Desktop-App klingen bei eingeschalteten Mitteilungen die Systemmitteilungen, solange das Fenster nicht vorne ist; auf dem Telefon klingt der Push.

**Ton beim Abhaken von Aufgaben** (Standard: an) spielt einen kurzen, leisen Klang, wenn du unter [Meine Aufgaben](/tasks-in-documents) oder im Aufgaben-Widget der Startseite eine Aufgabe abhakst. {since=0.14.0}

## E-Mail

Ist auf der Instanz ein Mailserver eingerichtet, kommen ungelesene Benachrichtigungen nach zehn Minuten als Zusammenfassung per E-Mail – eine Mail für alles, was sich angesammelt hat, jede Benachrichtigung höchstens einmal. Unter **Einstellungen → Benachrichtigungen** lässt sich die Spalte **E-Mail** je Art ein- und ausschalten. Einladungen in einen Arbeitsbereich und mit dir geteilte Seiten kommen sofort per E-Mail.

### Wöchentliche Zusammenfassung

Unter **Einstellungen → Benachrichtigungen → Wöchentliche Zusammenfassung** bestellst du eine E-Mail, die jeden **Montag um 7 Uhr** in deiner Zeitzone kommt (gespeichert wird die Zeitzone deines Browsers beim Einschalten):

- **Geändert in Seiten, denen du folgst** – mit Arbeitsbereich und wer geändert hat (Änderungen der letzten sieben Tage, nur von anderen),
- **Überfällige Aufgaben** und **Offene Aufgaben** – wie in **Meine Aufgaben**, über alle Arbeitsbereiche.

**Mit kurzer KI-Zusammenfassung der Änderungen** (nur sichtbar, wenn [KI](/ai) für dich eingeschaltet ist) stellt der Liste ein paar Stichpunkte voran. Die KI liest dafür nur Seiten, die sie für dich lesen darf, mit deinem KI-Anbieter. Ist KI aus oder schlägt die Anfrage fehl, kommt die E-Mail als einfache Liste. Gibt es in einer Woche nichts zu berichten, kommt keine E-Mail. Die Zusammenfassung braucht einen eingerichteten Mailserver.

## Push-Benachrichtigungen

Unter **Einstellungen → Benachrichtigungen**:

::: steps

1. **Push aktivieren** – der Browser fragt nach der Erlaubnis. Das gilt pro Gerät.
2. In der Tabelle **Benachrichtigungsarten** (auf einem breiten Bildschirm unter **Nach Art anpassen** {since=0.15.1}) je Art die Schalter **Posteingang**, **Push** und **E-Mail** setzen – jede Änderung wird sofort gespeichert. Auf dem Handy steht jede Art als eigene Karte mit drei beschrifteten Schaltern.
3. Mit **Testbenachrichtigung senden** prüfen, ob alles ankommt (siehe [unten](#testbenachrichtigung)).

:::

Push-Nachrichten öffnen die betroffene Seite. Auf dem Sperrbildschirm erscheinen keine Dokumentinhalte.

> [!NOTE]
> **iPhone und iPad** (ab iOS 16.4): Flowplan in Safari über HTTPS öffnen, **Zum Home-Bildschirm** hinzufügen und aus diesem Symbol starten. Erst dort lässt sich Push aktivieren.

Abmelden, Sitzungsende oder eine Kontosperre beenden das Push-Abonnement; nach dem nächsten Anmelden bei Bedarf wieder aktivieren.

In den [Apps für iPhone, iPad und Android](/mobile-apps) kommen Mitteilungen über die App: Sie fragt nach dem ersten Anmelden nach der Erlaubnis, die Zahl der ungelesenen steht am App-Symbol. **Benachrichtigungsarten** gelten dort genauso. Diese Mitteilungen sind Ende-zu-Ende-verschlüsselt und zeigen deshalb ihren Text – Relay, Apple und Google lesen ihn nicht mit, siehe [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung). Sie stapeln sich je Chat oder Arbeitsbereich {since=0.16.0}.

### Testbenachrichtigung

**Einstellungen → Benachrichtigungen → Testbenachrichtigung senden** (auf dem Telefon unter **Kanäle**) {since=0.14.1} schickt sofort eine Mitteilung „Testbenachrichtigung – alles funktioniert.“ an alle deine Push-Ziele: jeden Browser mit aktiviertem Push und jede [App](/mobile-apps) mit erlaubten Mitteilungen. Sie geht denselben Weg wie jede Benachrichtigung – Web-Push, [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung) oder Expo –, legt aber nichts im Posteingang ab. Ein Tipp darauf öffnet diese Einstellungen.

Nach höchstens zehn Sekunden steht darunter je Gerät, über welchen Kanal es ging (**Relay · Ende-zu-Ende-verschlüsselt**, **Expo** oder **Web Push**) und was passiert ist:

- **Zugestellt** – an Apple, Google oder den Push-Dienst des Browsers übergeben. Kommt trotzdem nichts an, liegt es am Gerät: Mitteilungen für Flowplan erlaubt? Ist ein Fokus aktiv, steht das dabei.
- **Registrierung abgelaufen** – die App einmal öffnen, sie meldet sich neu an. Beim abgelaufenen Abonnement eines Browsers dort Push erneut aktivieren.
- **Benachrichtigungen ausgeschaltet** – in der App bzw. den Systemeinstellungen des Geräts erlauben.
- **Push-Relay nicht eingerichtet, nicht erreichbar oder Instanz nicht verifiziert** – das betrifft die Instanz, nicht dein Gerät; die Meldung nennt den Grund (z. B. `PUSH_RELAY=off`, `APP_URL` ohne HTTPS, `/.well-known/flowplan-push` nicht erreichbar). Siehe [Konfiguration](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung).
- {since=0.11.1} **Das Relay konnte die Schlüssel der Instanz nicht abrufen** – das Relay liest `/.well-known/flowplan-push` unter `APP_URL` aus dem Internet. Das scheitert, wenn die Instanz nur im eigenen Netz erreichbar ist oder ein Login, eine IP-Sperre oder eine Bot-Prüfung des Reverse Proxys vor diesem Pfad sitzt. Prüf es von außen, z. B. mit dem Handy über mobile Daten: Die Adresse muss mit `200` und einem kleinen JSON-Dokument mit öffentlichen Schlüsseln antworten.
- **Keine Geräte registriert** – Push oben aktivieren oder die App öffnen und Mitteilungen erlauben.

Der Test geht nur an deine eigenen Geräte, ungeachtet der **Benachrichtigungsarten** und eines Fokus-Filters – Erlaubnis und Fokus des Geräts selbst gelten weiter. Höchstens fünf Tests in zehn Minuten. Tokens oder Schlüssel zeigt das Ergebnis nie; Administratoren sehen zusätzlich eine Diagnosezeile mit Relay-Adresse, ob `/.well-known/flowplan-push` aktiv ist, und der Adresse der Instanz (`APP_URL`).

> [!DESKTOP]
> In der [Desktop-App](/desktop-app#mitteilungen-in-der-desktop-app) gibt es kein Web-Push. Die App fragt selbst nach neuen Benachrichtigungen und zeigt sie als Mitteilungen des Systems, die Zahl der ungelesenen steht am App-Symbol. **Einstellungen → Benachrichtigungen** zeigt dort statt **Push aktivieren** einen Schalter für die Mitteilungen der App; **Nicht stören** und **Alle Profile** stehen im Menü **Mitteilungen** der App. **Benachrichtigungsarten** gelten auch hier: Mitteilungen gibt es nur für Arten mit Push.
>
> **Testbenachrichtigung senden** erreicht die Desktop-App nicht; sie hat **Testbenachrichtigung auf diesem Computer** (ab Desktop 1.5.1). Unter Windows prüfe **Einstellungen → System → Benachrichtigungen**. {since=0.15.0}

## Chat-Apps

Statt (oder neben) Push und E-Mail kommen Benachrichtigungen sofort in einer Chat-App an: **Telegram**, **Gotify**, **ntfy** oder **Matrix**. Unter **Einstellungen → Benachrichtigungen → Chat-Apps** (auf dem Telefon unter **Kanäle**) verbindest du je Dienst ein Ziel; welche Arten dort ankommen, stellst du bei **Benachrichtigungsarten** in der Spalte **Chat-Apps** ein. Standardmäßig sind das Erwähnungen, geteilte Seiten, Kommentare, Erinnerungen und Sicherheitshinweise – Gastkommentare, Änderungen an Seiten, denen du folgst, und Automationen nicht. Was im Posteingang ausgeschaltet ist, kommt auch nicht in der Chat-App an.

| Dienst | Was du angibst |
| --- | --- |
| **Telegram – Bot der Instanz** | Nichts: **Verbindungslink erzeugen**, den Link auf dem Gerät mit Telegram öffnen und **Starten** tippen (oder dem Bot `/start <Code>` schicken). Der Code gilt 15 Minuten und nur einmal. Nur verfügbar, wenn die Administration einen Bot eingerichtet hat. |
| **Telegram – eigener Bot** | Bot-Token (von @BotFather), deine Chat-ID (z. B. von @userinfobot) oder `@kanalname`, optional eine eigene API-Adresse – für einen selbst betriebenen Bot-API-Server oder ein Relay/Proxy. Schreib deinem Bot einmal, damit er dir antworten darf. |
| **Gotify** | Server-Adresse und App-Token (in Gotify unter *Apps* anlegen). Ein Tipp auf die Mitteilung öffnet Flowplan. |
| **ntfy** | Server (leer: `https://ntfy.sh`), Thema, optional ein Zugriffstoken oder Benutzer und Passwort. Auf ntfy.sh ist jedes Thema öffentlich – wähle einen schwer zu ratenden Namen oder einen eigenen Server mit Anmeldung. |
| **Matrix** | Homeserver, Raum-ID (`!abc:example.org`, in Element unter *Raumeinstellungen → Erweitert*) und das Zugriffstoken eines Kontos, das im Raum ist – am besten eines eigenen Bot-Kontos. |

**Testnachricht senden** schickt sofort eine Nachricht und zeigt das Ergebnis: angekommen, *Zugangsdaten abgelehnt (HTTP 401)*, *Nicht gefunden (HTTP 404)* (Adresse, Thema, Raum oder Chat-ID), *Server nicht erreichbar* oder *Interne Adressen sind gesperrt*. **Ändern** übernimmt neue Angaben; ein leeres Token-Feld behält das gespeicherte Token. **Trennen** löscht die Verbindung mit ihren Zugangsdaten.

**Was in der Nachricht steht:** wie bei Push die Art, ein kurzer Auszug der Benachrichtigung und ein Link zur Stelle. Mit **Text mitschicken** aus kommt nur „Neue Benachrichtigung in Flowplan“ mit dem Link. Benachrichtigungen aus [Ende-zu-Ende-verschlüsselten Bereichen](/encrypted-spaces) kommen **immer** ohne Inhalt. Tokens oder andere Geheimnisse stehen nie in einer Nachricht.

**Zugangsdaten** (Bot-, App- und Zugriffstokens, Passwörter) speichert Flowplan nur verschlüsselt wie andere [gespeicherte Geheimnisse](/configuration-storage#gespeicherte-geheimnisse) und zeigt sie nie wieder an – nur „Token gesetzt (…abcd)“. Verbinden und Trennen erscheinen unter **Einstellungen → Sicherheitscheck → Anmeldungen & Änderungen**.

**Zustellung:** Nachrichten gehen über eine Warteschlange wie Push und E-Mail. Antwortet der Dienst nicht, versucht Flowplan es mit wachsenden Pausen erneut und gibt nach sechs Versuchen auf; bremst der Dienst (HTTP 429), wartet Flowplan so lange wie verlangt. Pro Ziel gehen höchstens 20 Nachrichten pro Minute hinaus. Was du in der App schon gelesen hast, wird nicht mehr geschickt. Lehnt der Dienst ein Ziel dreimal hintereinander ab (401/403/404 oder eine gesperrte interne Adresse), **schaltet Flowplan es aus** und sagt dir im Posteingang Bescheid; **Wieder einschalten** nimmt es nach der Korrektur wieder in Betrieb.

**Für Administratoren:** Der Schalter **Betriebswarnungen** schickt fehlgeschlagene Backups, vollen Speicher, Fehler von Hintergrunddiensten und viele fehlgeschlagene Anmeldungen (höchstens einmal am Tag je Warnung) an deine Chat-Apps – auch ohne Webhook unter [Überwachung](/administration#ueberwachung). Sicherheitsvorfälle kommen über die Zeile **Sicherheitsvorfälle der Instanz** der Benachrichtigungsarten, nicht doppelt.

Welche Dienste und Server erlaubt sind, bestimmt die Administration ([Einstellungen → Instanz → Chat-Apps](/administration#chat-apps)).
