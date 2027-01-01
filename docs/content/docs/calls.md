---
keywords: Anruf, Anrufe, Videoanruf, Telefonieren, Huddle, Kanal, Direktnachricht, klingeln, annehmen, ablehnen, nicht stören, Besprechung, Bildschirm teilen, Bildschirmfreigabe, Mikrofon, Kamera, stummschalten, Hand heben, Reaktionen, WebRTC, Peer-to-Peer, Medienserver, LiveKit, Aufzeichnung, aufzeichnen, Einwilligung, Transkript, Zusammenfassung, Breakout-Räume, Gruppenräume, Webinar, Bühne, Fragen, Q&A, moderieren, alle stummschalten, Videocall, Videokonferenz, Videotelefonie, Telefonkonferenz, Zoom, Teams, Google Meet, Jitsi, Slack Huddle, Gastlink, Gäste ohne Konto, Sprachraum, Sprachkanal, Video-Clip, Clip, Videonachricht, Loom
---

# Anrufe

Sprich mit Audio, Video und geteiltem Bildschirm direkt auf einer Seite oder einem Whiteboard, in einem Kanal oder einer Direktnachricht – von Browser zu Browser, oder mit einem [Medienserver](/media-server) auch in großer Runde, mit Aufzeichnung, Breakout-Räumen und Webinaren.

## Anrufe einschalten {since=0.14.0}

Anrufe sind ein eigener Baustein und in jedem Arbeitsbereich zunächst aus. Die Eigentümer schalten sie unter **Einstellungen → Arbeitsbereich → Funktionen → Anrufe** ein ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)). Admins können sie für die ganze Instanz abschalten ([Funktionen dieser Instanz](/instance-features)); dann lehnt der Server auch jeden Beitritt ab. Wer Anrufe nur für sich ausblendet, sieht keine Schaltfläche dafür.

## Einen Anruf starten {since=0.14.0}

- **Starten:** Im Kopf einer Seite oder eines Whiteboards steht das Telefonsymbol **Anruf starten**. Starten kann, wer die Seite kommentieren darf: Bearbeiter und Eigentümer, und Mitglieder mit Leserecht, solange Kommentare an sind.
- **Beitreten:** Wer die Seite öffnet, während ein Anruf läuft, sieht **Anruf läuft · 3** – ein Klick, und du bist dabei. Zeigst du darauf, stehen dort die Namen.
- **Daneben arbeiten:** Der Anruf dockt rechts neben der Seite an, die Seite bleibt ganz bedienbar. Auf Whiteboards funktioniert die Moderation wie immer – **Folge mir**, Abstimmung, Timer und privater Modus ([Whiteboards gemeinsam nutzen](/whiteboard-collaboration)).
- **Als kleine Leiste:** × oder ++Esc++ machen aus dem Anruf eine kleine Leiste unten rechts; der Anruf läuft weiter, auch wenn du andere Seiten öffnest oder die Spalte für einen Eintrag oder ein PDF gebraucht wird. **Öffnen** holt ihn zurück, **Zur Seite** springt zur Seite des Anrufs.
- **Erst prüfen, dann beitreten:** Vor dem Beitreten zeigt die Spalte einen kurzen Gerätetest ([unten](#vor-dem-beitreten-geraetetest)). **Direkt beitreten** überspringt ihn. {since=0.14.0}
- **Stumm hinein:** Ohne andere Wahl trittst du mit Mikrofon und Kamera aus bei und schaltest sie ein, wenn du sprechen willst. Der Browser fragt beim ersten Mal nach der Erlaubnis.
- **Ein Platz pro Person:** Trittst du in einem zweiten Tab bei, verlässt der erste den Anruf.
- **Im Chat:** Kanäle und Direktnachrichten haben ihren eigenen Anruf ([unten](#anrufe-im-chat)).

## Vor dem Beitreten: Gerätetest {since=0.14.0}

Klickst du auf einer Seite, im Chat oder in einem Meeting auf **Beitreten** oder **Anruf starten**, öffnet sich der Anruf erst mit einem kurzen Test:

- **Kamera:** Schaltest du **Ohne Kamera** auf **Mit Kamera**, siehst du dein Bild – so, wie du gleich im Anruf erscheinst.
- **Mikrofon:** Der Pegel unter der Auswahl schlägt aus, sobald du sprichst. Bleibt er still, wähl ein anderes Mikrofon.
- **Lautsprecher:** **Testton** spielt drei kurze Töne über den gewählten Lautsprecher (die Auswahl gibt es, wo der Browser sie kann).
- **Wie du beitrittst:** **Stumm** oder **Mit Mikrofon**, **Ohne Kamera** oder **Mit Kamera**. Ohne Änderung trittst du wie bisher stumm und ohne Kamera bei.

**Beitreten** nimmt deine Wahl mit, und der Browser merkt sie sich für den nächsten Anruf auf diesem Gerät. **Direkt beitreten** tritt sofort bei – stumm und ohne Kamera. Schließt du die Spalte, trittst du nicht bei. Einen Anruf, der klingelt, nimmst du ohne Test an. Auch [Gäste](/scheduled-meetings#gastlinks-und-warteraum) sehen den Test auf ihrer Startseite; bei ihnen merkt sich der Browser nichts.

## Anrufe im Chat {since=0.14.0}

Ist auch der [Chat](/chat) eingeschaltet, steht das Telefon **Anruf starten** auch im Kopf eines Kanals und einer Direktnachricht. Teilnehmen darf, wer die Unterhaltung lesen darf; starten und sprechen, wer dort schreiben darf.

- **Direktnachricht:** Der Anruf beginnt sofort und klingelt bei allen anderen der Unterhaltung.
- **Kanal:** Zuerst fragt Flowplan nach einer Ankündigung (freiwillig). Im Kanal klingelt es nicht – alle sehen nur, dass ein Anruf läuft. Wen du in der Ankündigung mit **@** erwähnst, bei dem klingelt es; **@channel** klingelt bei niemandem.
- **Ankündigung:** Der Start erscheint als Nachricht „hat einen Anruf gestartet“ in der Unterhaltung, und über den Nachrichten steht **Anruf läuft · 2** mit **Beitreten**, solange er läuft.
- **Es klingelt:** Unten erscheint „… ruft dich an“ mit **Ablehnen** und **Annehmen**, eine halbe Minute, mit deinem Benachrichtigungston (bei „Aus“ einer Glocke). **Annehmen** öffnet die Unterhaltung und tritt bei. In der App kommt der Anruf als Push.
- **Bitte nicht stören:** Hast du [„Bitte nicht stören“ oder eine Ruhezeit](/chat#anwesenheit-und-status) an, klingelt es ohne Ton und Push.
- **Sprachräume:** Ein Kanal kann ein [Sprachraum](/chat#sprachraeume) sein – sein Anruf ist immer offen. Das Telefon daneben in der Seitenleiste tritt mit einem Klick bei, ohne Klingeln und Ankündigung; wer drin ist, steht unter dem Kanal. {since=0.14.0}

## Im Anruf {since=0.14.0}

Die Steuerung sitzt als eine Zeile unten im Anruf; in einer schmalen Spalte und auf dem Handy werden die Knöpfe kleiner, umbrechen aber nicht. Fährst du über einen Knopf, steht sein Name daneben. {since=0.14.1}

| Schaltfläche | Was sie tut |
| --- | --- |
| **Mikrofon an** / **Stummschalten** | Schaltet dein Mikrofon ein oder aus. Die anderen sehen an deiner Kachel, wenn du stumm bist. Der Pfeil daneben öffnet **Geräte und Einstellungen** bei **Audio**. {since=0.17.0} |
| **Kamera an** / **Kamera aus** | Zeigt dein Kamerabild. Du siehst dich gespiegelt, die anderen nicht. Der Pfeil daneben öffnet **Video und Hintergrund**. {since=0.17.0} |
| **Bildschirm teilen** | Teilt einen Bildschirm, ein Fenster oder einen Tab – wo der Browser es kann, mit Ton. Bis zu drei Personen teilen gleichzeitig ([Bildschirm mit Ton teilen](/call-effects-and-privacy#bildschirm-mit-ton-teilen)). |
| **Reagieren** (Smiley) | Ein Menü mit 👍 👏 ❤️ 😂 🎉 🤔 🙌 😮 – steigt für ein paar Sekunden über dem Anruf auf – und **Hand heben** / **Hand senken**: Die Hand steht an deiner Kachel, bis du sie senkst oder jemand dich sprechen lässt. Ist deine Hand gehoben, zeigt der Knopf eine Hand. {since=0.14.1} Auf dem Handy öffnen **Reagieren** und **Mehr** von unten. {since=0.18.0} |
| **Mehr** (⋯) | **Hintergrund weichzeichnen** (oder **Virtueller Hintergrund**) ein und aus ([Hintergrund weichzeichnen](/call-effects-and-privacy#hintergrund-weichzeichnen)), **Nur Ton**, **Geräte und Einstellungen** und **Werkzeuge**. {since=0.14.1} |
| **Auflegen** (rot, rechts) | Verlässt den Anruf. Geht die letzte Person, ist der Anruf zu Ende. |

**Geräte und Einstellungen** öffnet einen Dialog über der Seite; Personen, Chat und Werkzeuge bleiben an ihrem Platz. Er hat drei Bereiche: {since=0.17.0}

- **Audio:** Mikrofon und – wo der Browser es kann – Lautsprecher, die verstärkte Rauschunterdrückung und **Ton teilen**.
- **Video und Hintergrund:** Kamera mit Vorschau und der Hintergrund.
- **Allgemein:** **Nur Ton**, **Bild im Bild** und wohin Ton und Bild gehen.

Jede Änderung gilt sofort, und der Browser merkt sich die Wahl. Auf dem Smartphone und in einer schmalen Spalte gibt es die Pfeile nicht; dort öffnest du den Dialog über **Mehr**. {since=0.17.0}

### Personen, Chat und Werkzeuge {since=0.14.1}

Unter den Kacheln liegen drei Tabs; welchen du offen hast, merkt sich der Browser-Tab, solange er offen ist.

- **Personen:** alle im Anruf mit kleinen Symbolen für Mikrofon aus, Zuhören, gehobene Hand und die Verbindung (beim Darüberfahren steht, was sie bedeuten). Gehobene Hände stehen oben. Wer moderiert, findet hier den Warteraum mit **Hereinlassen**, **Alle stummschalten** und **Alle Hände senken** und je Person **Sprechen lassen** / **Wieder zuhören lassen**, die Bitte um Mikrofon oder Kamera, die Co-Moderation, den Breakout-Raum und **Entfernen**.
- **Chat:** die Nachrichten des Anrufs ([unten](#chat-im-anruf)).
- **Werkzeuge:** Untertitel, Umfragen, **Seite freigeben**, der Gastlink, Aufzeichnen, Breakout-Räume und Webinar ([Im Anruf: Untertitel, Umfragen und Freigaben](/call-features)).
- In einem Webinar kommt **Fragen** dazu ([Webinar](/media-server#webinar)).

Zahlen an den Tabs zeigen ungelesene Nachrichten, wer im Warteraum wartet und wie viele Hände gehoben sind. In **Groß anzeigen** stehen die Tabs als Spalte neben dem Anruf; das Symbol rechts neben den Tabs blendet sie aus, **Personen, Chat und Werkzeuge zeigen** in der Leiste holt sie zurück.

Mehr zu Hintergrund und Rauschunterdrückung, zum Bildschirm mit Ton, zu Zeigern auf dem geteilten Bildschirm, zur Größe eines Anrufs und zum Datenschutz: [Im Anruf: Effekte und Datenschutz](/call-effects-and-privacy). {since=0.14.0}

Live-Untertitel, Umfragen, eine Seite für alle freigeben, Co-Moderation und die Bitte, Mikrofon oder Kamera einzuschalten, die Anwesenheit nach einem Meeting und die Anrufliste: [Im Anruf: Untertitel, Umfragen und Freigaben](/call-features). {since=0.14.0}

### Zuhören und das Wort bekommen

Wer die Seite lesen, aber nicht kommentieren darf – Gäste des Arbeitsbereichs, oder alle mit Leserecht, solange Kommentare aus sind –, tritt **zuhörend** bei: hören, sehen, reagieren und die Hand heben, aber nicht sprechen, die Kamera zeigen oder schreiben. Wer kommentieren darf, sieht gehobene Hände im Tab **Personen** (mit ihrer Zahl am Tab) {since=0.14.1} und klickt **Sprechen lassen**; **Wieder zuhören lassen** nimmt es zurück. Der Server prüft das bei jeder Nachricht – auch ein veränderter Browser kann als Zuhörer nichts senden.

### Chat im Anruf

Auf Seiten und Whiteboards gehen Nachrichten im Anruf an alle, die gerade im Anruf sind. Sie werden nirgends gespeichert: Wer später beitritt, sieht frühere Nachrichten nicht, und mit dem Anruf sind sie weg. Zuhörer lesen mit und schreiben, sobald sie sprechen dürfen.

Im Anruf eines Kanals oder einer Direktnachricht schreibt der Chat in die Unterhaltung: Die Nachrichten bleiben dort wie jede andere, für alle, die die Unterhaltung lesen dürfen. In verschlüsselten Bereichen bleibt der Chat des Anrufs flüchtig.

## Ansicht im Anruf {since=0.14.0}

- **Sprecher oder Galerie:** In der **Sprecheransicht** ist groß, wer gerade spricht, alle anderen stehen darunter so breit, wie die Spalte es zulässt. Einen grünen Rahmen hat nur, wer gerade spricht; der Name bleibt auf einer Zeile, Stummschalten und Verbindung stehen als kleine Symbole daneben. {since=0.14.1} Die **Galerieansicht** zeigt alle gleich groß im Raster. Umschalten kannst du oben im Anruf; die Wahl merkt sich der Browser.
- **Anheften:** Fährst du über eine Kachel, heftet **Für dich anheften** sie groß an – nur bei dir. Ein zweiter Klick löst sie wieder.
- **Für alle hervorheben:** Wer den Anruf moderiert, legt mit dem Stern eine Kachel oder einen geteilten Bildschirm für alle groß, auch für Gäste. Darunter steht **Für alle hervorgehoben**, bis die Moderation es beendet. Was du selbst anheftest, geht trotzdem vor.
- **Geteilter Bildschirm:** Teilt jemand den Bildschirm, steht er groß im Anruf, die Personen klein daneben. Ein Doppelklick oder **Vollbild** an der Kachel zeigt sie im Vollbild. **Vergrößern** und **Verkleinern** an der großen Kachel zoomen das Bild; die Pfeiltasten verschieben es, die Maus auch, solange sie nicht zeichnet. {since=0.18.0} Auf dem Handy zoomst du mit zwei Fingern hinein und schiebst mit einem; quer gehalten nutzt der Anruf den ganzen Bildschirm.
- **Groß anzeigen:** Der Pfeil oben im Anruf legt ihn über den ganzen Arbeitsbereich. Dort geht **Vollbild** (<kbd>F</kbd>) in den Vollbildmodus des Browsers; ++Esc++ führt Schritt für Schritt zurück neben die Seite. So ist es auch auf der Gastseite eines Meetings.
- **Bild im Bild:** Wechselst du den Tab, zeigt Chrome oder Edge den Anruf in einem kleinen Fenster mit Mikrofon, Kamera und Auflegen; andere Browser zeigen das Video, wer gerade spricht. Unter **Mehr → Geräte und Einstellungen → Allgemein** schaltest du **Bild im Bild, wenn du den Tab wechselst** ab; das Symbol oben im Anruf öffnet es jederzeit.
- **Verbindung:** Jede Kachel zeigt mit Balken, wie gut die Verbindung zu dieser Person ist – aus Paketverlust, Laufzeit und Datenrate. Ist deine eigene Verbindung länger schwach, sendet Flowplan dein Video kleiner und schlägt dann **Nur Ton** vor: Video wird weder gesendet noch empfangen, der Ton bleibt. **Video wieder an** schaltet zurück; **Nur Ton** gibt es auch unter **Mehr**. {since=0.14.1}

| Tastenkürzel | Was es tut |
| --- | --- |
| ++⌘ D++ | Mikrofon an oder aus |
| ++⌘ E++ | Kamera an oder aus – nicht beim Schreiben, dort bleibt es Code |
| <kbd>Leertaste</kbd> halten | Sprechen, solange du stumm bist; loslassen schaltet wieder stumm |
| <kbd>F</kbd> | Vollbild in **Groß anzeigen** |
| ++⌘ ⌥ ⇧ A++ / ++⌘ ⌥ ⇧ D++ | Klingelnden Anruf annehmen / ablehnen, auch beim Schreiben ([änderbar](/keyboard-shortcuts#eigene-tastenkuerzel)); mit dem Fokus in seiner Karte lehnt auch <kbd>Esc</kbd> ab {since=0.18.0} |

Auf Windows und Linux steht <kbd>Strg</kbd> für <kbd>⌘</kbd> und <kbd>Alt</kbd> für <kbd>⌥</kbd>. Die Leertaste wirkt nicht in Textfeldern, auf einer fokussierten Schaltfläche und auf dem Whiteboard, das damit verschiebt.

## Video-Clips {since=0.14.0}

Nicht alles braucht einen Anruf: Ein **Clip** ist ein kurzes Video, das du aufnimmst und die anderen ansehen, wenn sie Zeit haben – im Eingabefeld des Chats mit **Clip aufnehmen** ([Video-Clips im Chat](/chat#video-clips)) oder auf einer Seite mit **/Clip**. Wähle **Kamera**, **Bildschirm** oder **Beides** (dein Bildschirm mit deiner Kamera in der Ecke), nimm bis zu fünf Minuten auf, sieh dir die Vorschau an und wähle **Neu aufnehmen** oder übernimm ihn.

- Ein Clip liegt als Datei seiner Seite oder Unterhaltung, mit deren Rechten, und zählt wie jedes Hochladen zu deinem Speicher und dem des Arbeitsbereichs.
- Der Player spielt ihn mit 1×, 1,25×, 1,5× oder 2× ab.
- **Transkript:** nur mit einer lokalen Spracherkennung – **Lokal (Whisper)** bei der Transkription der Anrufe in der Administration (`CALLS_WHISPER_URL` oder eine `WHISPER_URL` ohne Schlüssel) und mit eingeschalteter KI im Arbeitsbereich. Dann folgt das Transkript im Hintergrund unter dem Player, und die Suche findet den Clip an seinen Worten. Bei **Externer Dienst** oder **Aus** bekommt ein Clip kein Transkript und geht nirgendwohin; in [verschlüsselten Bereichen](/encrypted-spaces) nie.
- Chrome, Edge und Firefox nehmen WebM auf, Safari MP4.

## Gäste ohne Konto dazuholen {since=0.14.0}

Ist der Baustein **Gastlinks** an, erstellt, wer den Anruf moderiert, im Tab **Werkzeuge** unter **Gastlink für diesen Anruf** {since=0.14.1} einen Link zum Kopieren oder Teilen – auf Seiten, Whiteboards, in Kanälen und Direktnachrichten. Es gelten dieselben Regeln wie bei den [Gastlinks eines Meetings](/scheduled-meetings#gastlinks-und-warteraum): Gäste geben einen Namen ein; im Tab **Personen** erscheint ein farbiges Banner **1 wartet im Warteraum** mit **Hereinlassen** und **Ablehnen** je Person und **Alle hereinlassen**, am Tab steht die Zahl der Wartenden, {since=0.14.1} dazu ein kurzer Hinweis mit leisem Ton – auch wenn der Anruf gerade als kleine Leiste läuft (dort steht **1 wartet**). Der Ton folgt deinem Benachrichtigungston und bleibt bei „Bitte nicht stören“ still. {since=0.14.0} Gäste sprechen, zeigen Kamera und Bildschirm, sehen nichts sonst aus dem Arbeitsbereich – außer einer Seite, die du unter **Für Gäste zeigen** über ihren [Freigabelink](/sharing) wählst. Einer Aufzeichnung stimmen sie zu wie Meeting-Gäste. Der Link endet mit dem Anruf; **Link aufheben** schickt alle Gäste vorher hinaus.

## Auf mehreren Geräten {since=0.14.0}

Bist du schon in einem Anruf und trittst ihm mit demselben Konto auf einem anderen Gerät oder in einem anderen Tab bei, fragt Flowplan dort: **Du bist schon auf einem anderen Gerät in diesem Anruf.**

- **Dieses Gerät hinzufügen:** Beide Geräte bleiben im Anruf. Das hinzugefügte Gerät kommt stumm, ohne Kamera und ohne Ton herein – so gibt es kein Echo, wenn beide im selben Raum stehen. Es eignet sich zum Bildschirm teilen oder fürs Whiteboard; Mikrofon und Ton schaltest du dort bei Bedarf an (**Ton auf diesem Gerät an**). In der Liste erscheinst du einmal, mit dem Geräte-Symbol und der Zahl deiner Geräte an Kachel und Name; {since=0.14.1} Mikrofon, Bildschirm und gehobene Hand gelten je Gerät.
- **Hierher übertragen:** Der Anruf wechselt auf das neue Gerät. Das alte zeigt **Auf ein anderes Gerät übertragen.** und bietet **Hierher zurückholen** an.

Gut zu wissen:

- Du kannst mit höchstens **3 Geräten** im selben Anruf sein. Jedes Gerät zählt für die Höchstzahl des Anrufs mit (ohne Medienserver 12); für die Bildqualität zählt ein hinzugefügtes Gerät nur, solange es Mikrofon, Kamera oder Bildschirm sendet.
- Deine Rechte gelten auf allen Geräten gleich. Wer moderiert und dich entfernt, nimmt dich auf allen Geräten aus dem Anruf.
- Legst du auf dem Hauptgerät auf – oder reißt seine Verbindung ab –, übernimmt dein zuletzt aktives hinzugefügtes Gerät: Du bleibst im Anruf, die anderen sehen dich weder gehen noch kommen. Mikrofon und Ton bleiben dort, wie sie waren; das Gerät fragt **Du bist jetzt hier im Anruf – Ton an?**. Erst wenn dein letztes Gerät auflegt, verlässt du den Anruf. {since=0.14.0}
- Klingelt ein Anruf auf mehreren Geräten und du nimmst ihn auf einem an, hört er auf den anderen auf zu klingeln.

## Anrufe in den Apps

- **iPhone, iPad und Android:** Die [App](/mobile-apps#anrufe-in-der-app) führt Anrufe selbst – im Hintergrund bei gesperrtem Bildschirm wie ein Telefonanruf, mit Bild im Bild und Bluetooth; eingehende Anrufe klingeln auch bei geschlossener App und hören auf allen Geräten auf, sobald du auf einem annimmst oder ablehnst; Bildschirm teilen auch auf iPhone und iPad.
- **Desktop-App:** Anrufe laufen im Fenster wie im Browser. Für **Bildschirm teilen** fragt die App, welchen Bildschirm oder welches Fenster sie zeigen soll; eingehende Anrufe erscheinen als Benachrichtigung mit **Annehmen** und **Ablehnen**, solange das Fenster nicht vorn ist ([Desktop-App](/desktop-app#anrufe-in-der-desktop-app)).
- **Stummschalten in der Desktop-App:** Unter **Einstellungen → Allgemein → Anrufe** legst du ein Tastenkürzel fürs Mikrofon fest, das während eines Anrufs auch wirkt, wenn eine andere App vorn ist.

## Mit Medienserver {since=0.14.0}

Mit einem [Medienserver](/media-server#im-anruf) werden Anrufe größer und bekommen Moderation, Aufzeichnung, Breakout-Räume und einen Webinar-Modus; die Einzelheiten stehen dort.

Über **Mehr → An Display senden** holst du einen freien Besprechungsraum dazu oder schaust auf deinem eigenen Fernseher mit: [Einen Anruf an ein Display senden](/displays#einen-anruf-an-ein-display-senden). {since=0.16.0}
