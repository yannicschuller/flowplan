---
keywords: Verbindung abgerissen, Verbindung wird wiederhergestellt, Serverneustart, Mikrofon abgesteckt, Anruf, Effekte, Hintergrund weichzeichnen, Hintergrund unscharf, Weichzeichner, virtueller Hintergrund, Hintergrundbild, eigenes Bild, Personenerkennung, MediaPipe, Studio-Effekte, Rauschunterdrückung, RNNoise, Störgeräusche, Ton teilen, Tab-Audio, Bildschirm teilen, Zeiger, markieren, Teilnehmerzahl, Größe, 720p, Nur Audio, Datenschutz, Sicherheit, Verschlüsselung, DTLS-SRTP, IP-Adresse, STUN, TURN, coturn, Google STUN, STUN_URLS, Medienserver
---

# Im Anruf: Effekte und Datenschutz

Was in einem [Anruf](/calls) auf deinem Gerät geschieht und wohin Ton und Bild gehen: Hintergrund und Rauschunterdrückung, Bildschirm mit Ton, Zeiger, wie groß ein Anruf werden kann, und Datenschutz und Sicherheit.

## Hintergrund weichzeichnen {since=0.14.0}

Unter **Mehr → Geräte und Einstellungen → Video und Hintergrund** {since=0.17.0} wählst du **Aus**, **Leicht** oder **Stark weichzeichnen**, eines der mitgelieferten Bilder (Morgenrot, Wald, Meer, Studio, Nacht) oder ein **eigenes Bild**. {since=0.14.0} **Mehr → Hintergrund weichzeichnen** schaltet den zuletzt gewählten Effekt ein und aus (ist er an, trägt **Mehr** einen Punkt); {since=0.14.1} die Wahl merkt sich das Gerät.

- Bietet die Kamera selbst einen Weichzeichner an (etwa die Studio-Effekte unter Windows oder macOS), nutzt Flowplan ihn fürs Weichzeichnen.
- Sonst erkennt eine Personenerkennung (MediaPipe) im Browser, wo du bist, und zeichnet nur den Hintergrund weich oder ersetzt ihn – auch an den Rändern deiner Silhouette. Sie wird erst geladen, wenn du einen Effekt einschaltest (einmal rund 4 MB, von deiner Flowplan-Instanz, nie von einem fremden Server), und rechnet auf deinem Gerät; kein Bild verlässt dafür den Browser. Auf Handys rechnet sie mit kleinerem Bild, damit der Akku hält. {since=0.14.0}
- Lässt sie sich nicht laden, zeichnet Flowplan einfacher weich: Die Bildmitte – wo du vor der Kamera sitzt – bleibt scharf, ein Bild statt des Hintergrunds geht dann nicht. Der Anruf sagt dir das. {since=0.14.0}
- Auch auf iPhone und iPad, in Safari wie in der App, zeichnet Flowplan weich. Wo ein Browser ein Kamerabild gar nicht bearbeiten kann, sagt der Anruf, dass die anderen deinen Hintergrund so sehen, wie er ist. {since=0.14.0}

Dein **eigenes Bild** bleibt auf diesem Gerät (im Speicher des Browsers) und wird nie hochgeladen – die anderen sehen es nur als Teil deines Kamerabilds. Mit dem Papierkorb daneben entfernst du es wieder. {since=0.14.0}

## Rauschunterdrückung (verstärkt) {since=0.14.0}

Browser unterdrücken Rauschen am Mikrofon schon selbst. **Rauschunterdrückung (verstärkt)** unter **Geräte und Einstellungen → Audio** schaltet zusätzlich RNNoise ein, ein kleines neuronales Netz, das Tippen, Lüfter und Straßenlärm stärker herausfiltert. Es rechnet auf deinem Gerät, wird erst beim Einschalten geladen (rund 150 KB, von deiner Instanz) und wirkt auf das, was die anderen hören – von Browser zu Browser wie mit Medienserver. Standardmäßig ist es aus: In ruhiger Umgebung reicht die des Browsers, und Musik klingt damit dünner. Startet es nicht, bleibt die des Browsers, und der Anruf sagt es dir.

## Bildschirm mit Ton teilen {since=0.14.0}

Ist unter **Geräte und Einstellungen → Audio** **Ton teilen** an (so ist es voreingestellt), fragt Flowplan beim Teilen den Ton mit an. Chrome und Edge teilen den Ton eines Tabs – im Auswahlfenster unter „Tab-Audio teilen“ – und unter Windows und ChromeOS den des ganzen Bildschirms; Firefox und Safari teilen nur das Bild. Den Ton des Anrufs selbst lässt der Browser dabei weg, wo er das kann. Unter dem geteilten Bildschirm steht dann „… teilt den Bildschirm mit Ton“.

Bis zu **drei Personen** teilen gleichzeitig (in einem Breakout-Raum je Raum); jeder geteilte Bildschirm erscheint groß, mit eigenen Zeigern. Teilen schon drei, ist **Bildschirm teilen** ausgegraut.

## Auf einen geteilten Bildschirm zeigen {since=0.14.0}

Ein geteilter Bildschirm erscheint groß, die Personen klein daneben; mehrere stehen nebeneinander oder untereinander ([Ansicht im Anruf](/calls#ansicht-im-anruf)). {since=0.14.0}

Wer teilt, entscheidet, ob die anderen darauf zeigen: Unter dem eigenen Bild steht der Schalter **Andere dürfen zeigen**, anfangs aus. Ist er an, zeigt, wer sprechen darf, mit der Maus darauf – alle sehen den Zeiger mit Namen – und zeichnet mit gedrückter Maustaste; die Striche verblassen nach ein paar Sekunden. Wer teilt, sieht Zeiger und Striche in der eigenen Vorschau, nicht auf dem echten Bildschirm. Ist der Schalter aus, lehnt auch der Server die Zeiger ab. Fremde Rechner fernsteuern geht bewusst nicht. {since=0.14.0}

## Wenn die Verbindung abreißt {since=0.18.0}

- **Der Server ist kurz weg** (ein Update, eine Störung im Netz): Der Anruf geht weiter. Ihr hört und seht euch wie zuvor, denn Ton und Bild laufen nicht über den Flowplan-Server; nur Chat, Reaktionen und neue Personen warten. Dauert es länger als ein paar Sekunden, steht im Anruf **Verbindung wird wiederhergestellt …**. Ist der Server zurück, holt der Anruf alles von selbst nach.
- **Er bleibt weg:** Nach anderthalb Minuten endet der Anruf auf diesem Gerät, mit Mikrofon und Kamera aus.
- **Der Medienserver ist weg:** Bis er antwortet, hört ihr euch nicht. Der Anruf zeigt so lange **Verbindung wird wiederhergestellt …** und verbindet sich von selbst neu; Mikrofon und Kamera bleiben, wie sie sind.
- **Mikrofon abgesteckt:** Es geht mit dem Standardmikrofon weiter; gibt es keins, bist du stumm. Eine abgesteckte **Kamera** geht aus, eine andere schaltet sich nicht von selbst ein. Beides steht als Hinweis im Anruf.

## Wie groß ein Anruf werden kann {since=0.14.0}

Ohne Medienserver schickt jeder Browser sein Bild an jeden anderen. Damit alle verbunden bleiben, passt sich der Anruf seiner Größe an:

| Personen | Bild |
| --- | --- |
| 1 bis 3 | Video in voller Qualität (bis 720p) |
| 4 bis 6 | Video kleiner (bis 360p, 15 Bilder pro Sekunde) |
| 7 bis 12 | Nur Audio – Kamera und geteilter Bildschirm gehen aus |

Mehr als 12 Personen passen nicht in einen Anruf. Größere Anrufe mit Video trägt ein [Medienserver](/media-server); Admins sehen ab 7 Personen einen Hinweis darauf.

## Datenschutz und Sicherheit {since=0.14.0}

- **Direkt und verschlüsselt:** Ton, Bild und Bildschirm gehen direkt zwischen den Browsern, verschlüsselt (DTLS-SRTP). Der Server sieht davon nichts – auch nicht den Chat im Anruf einer Seite, den er nur weiterreicht.
- **Kaum Daten:** Gespeichert ist nur, solange der Anruf läuft: wer drin ist, ob Mikrofon, Kamera und Bildschirm an sind und gehobene Hände. Mit dem Anruf ist es gelöscht. IP-Adressen speichert Flowplan nicht.
- **Rechte bei jedem Schritt:** Beim Beitreten, bei jeder Nachricht zwischen den Browsern und alle 15 Sekunden prüft der Server, ob du die Seite (oder die Unterhaltung) noch lesen darfst. Wer das Recht verliert, ist nach spätestens 15 Sekunden aus dem Anruf. Wer den Tab schließt, ist sofort draußen; bricht die Verbindung ab, nach gut einer Minute.
- **Was die Browser voneinander erfahren:** Für die direkte Verbindung tauschen die Browser ihre Netzadressen aus – wie bei jedem Anruf von Browser zu Browser. Läuft die Verbindung über einen TURN-Server, sehen die anderen nur dessen Adresse.
- **Googles STUN-Server:** Ohne eigenen STUN- oder TURN-Server der Instanz finden sich die Browser über Googles STUN-Server, der dabei deine IP-Adresse sieht – das steht im Anruf unter **Geräte und Einstellungen → Allgemein**. Admins ersetzen ihn durch einen eigenen Server oder schalten STUN mit `STUN_URLS=none` ab ([STUN und TURN](/media-server#fuer-admins-stun-und-turn)). {since=0.14.0}
- **Nur Flowplan selbst:** Kamera, Mikrofon und Bildschirmfreigabe darf nur Flowplan selbst anfragen, nie ein eingebettetes Video oder eine Block-Erweiterung.
- **Effekte auf deinem Gerät:** Personenerkennung, Hintergrundbilder und die verstärkte Rauschunterdrückung laufen im Browser und kommen von deiner Flowplan-Instanz. Ein eigenes Hintergrundbild bleibt auf dem Gerät; Flowplan bekommt davon nichts. {since=0.14.0}
- **Mit Medienserver:** Ton und Bild gehen verschlüsselt zum Medienserver der Instanz, der sie weiterleitet; er selbst speichert nichts. Zugang gibt Flowplan mit einem Schlüssel, der nur fünf Minuten zum Verbinden gilt und nur erlaubt, was dein Recht im Anruf erlaubt – wer zuhört, kann nichts senden. Gespeichert wird nur eine Aufzeichnung, der alle zugestimmt haben, und die Fragen eines Webinars, solange es läuft. {since=0.14.0}

**Statistik für die Admins:** die Instanz zählt Anrufe, Minuten und Personen je Tag ohne Namen ([Überwachung](/monitoring#chat-anrufe)); dein Browser meldet je Anruf nur, ob seine Verbindung über ein TURN-Relay läuft – ja oder nein, nie eine Adresse. {since=0.14.0}
