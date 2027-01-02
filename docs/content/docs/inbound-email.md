---
keywords: E-Mail, Mail an Flowplan, Mailgun, Postmark, IMAP, Posteingang, Service-Desk, Anfragende, Antwort per E-Mail
---

# E-Mail-Eingang

Eigentümer eines Arbeitsbereichs legen unter **Einstellungen → Allgemein → E-Mail-Eingang** mit **Adresse erstellen** Adressen an, die eingehende E-Mails in Flowplan ablegen:

- **Ziel Seite**: Jede E-Mail wird eine neue Unterseite. Der Betreff ist der Titel, der Text (bereinigtes HTML oder reiner Text) der Inhalt, darüber Absender und Datum. {since=0.18.0} Was Flowplan dazuschreibt, steht in der Sprache der Person, die die Adresse angelegt hat, das Datum in ihrer Zeitzone und Schreibweise. Anhänge werden Dateien der neuen Seite; eingebettete Bilder (`cid:`) erscheinen an ihrer Stelle, alle übrigen Anhänge als Liste darunter.
- **Ziel Datenbank**: Jede E-Mail wird ein Eintrag. Der Betreff ist der Titel, der Text der Inhalt des Eintrags, die Absenderadresse kommt in die erste E-Mail-Eigenschaft (falls vorhanden), das Datum der E-Mail ist das Erstelldatum, Anhänge kommen in die erste Datei-Eigenschaft (sonst als Liste in den Inhalt).
- **Erlaubte Absender**: Adressen (`ada@example.org`) oder Domains (`example.org`, nur genau diese Domain). E-Mails anderer Absender werden nicht gespeichert, sondern im Prüfprotokoll vermerkt.
- **Signaturschlüssel** (optional): siehe unten.

Die Adresse handelt mit den Rechten der Person, die sie erstellt hat. Verliert sie die Schreibrechte auf das Ziel oder wird das Ziel gesperrt, nimmt die Adresse nichts mehr an (die Liste zeigt den Fehler).

Sicherheit und Grenzen:

- Jede Adresse hat ein zufälliges Token aus 32 Zeichen. **Neues Token erzeugen** macht die bisherige Adresse sofort ungültig.
- HTML aus E-Mails wird wie Gastinhalte bereinigt: keine Skripte, Formulare, Stile oder Frames; externe Bilder (z. B. Zählpixel) werden entfernt, Links bleiben.
- Anhänge: höchstens 20 je E-Mail, 10 MB je Datei, 25 MB zusammen; größere werden mit Namen im Text vermerkt. Der Dateityp wird am Inhalt geprüft, Fotos verlieren ihren Standort; im Browser geöffnet werden nur Bilder und PDFs, alles andere wird heruntergeladen. Anhänge zählen zum Speicherkontingent des Arbeitsbereichs und zum Tagesbudget für anonyme Uploads (200 MB je Adresse und Tag, dazu `FLOWPLAN_ANONYMOUS_UPLOAD_MB` für die ganze Instanz).
- {since=0.18.0} Eine E-Mail über 40 MB nimmt Flowplan nicht an. Die Liste der Adressen sagt dann, von wem sie kam, soweit das bekannt ist.
- Höchstens 60 E-Mails pro Adresse und Stunde (auch abgelehnte zählen); darüber antwortet Flowplan mit 429, und der Anbieter versucht es später erneut.
- Dieselbe `Message-ID` wird je Adresse nur einmal gespeichert. Ohne `Message-ID` zählen Absender, Betreff, Datum und Text.
- Die Absenderadresse einer E-Mail lässt sich fälschen. Die Absenderliste ist eine Vorauswahl; geheim bleiben muss vor allem das Token. Für Webhooks bietet der Signaturschlüssel zusätzlichen Schutz.

## Per Webhook (Mailgun, Postmark, SendGrid, Cloudflare)

Ohne weitere Einrichtung nimmt Flowplan E-Mails per `POST` an der Webhook-Adresse aus der Liste an:

```
https://flowplan.example.com/api/inbound-mail/<token>
```

Flowplan erkennt das Format am Inhalt:

| Anbieter | Einrichtung |
| --- | --- |
| **Mailgun** | *Receiving → Create Route*: Ausdruck z. B. `match_recipient("flowplan@mg.example.com")`, Aktion *Forward* an die Webhook-Adresse. Als Signaturschlüssel den *HTTP webhook signing key* von Mailgun eintragen; Flowplan prüft dann `timestamp`, `token` und `signature` (höchstens 15 Minuten alt). |
| **Postmark** | Server → *Inbound* Stream → *Webhook URL* = Webhook-Adresse. Postmark schickt JSON mit `FromFull`, `TextBody`, `HtmlBody` und `Attachments`. |
| **SendGrid** | *Settings → Inbound Parse → Add Host & URL*: Domain und Webhook-Adresse. Mit *POST the raw, full MIME message* kommt die ganze E-Mail (`email`), sonst die Felder `from`, `subject`, `text`, `html`, `attachment-info` und `attachment1…`. |
| **Cloudflare Email Routing** | Eine Email-Worker-Regel, die die rohe E-Mail weitergibt (Beispiel unten). |
| **Eigene Skripte** | JSON oder `multipart/form-data` mit `from`, `to`, `subject`, `text`, `html`, `messageId`, `date` und `attachments` (JSON: `[{ "filename", "contentType", "content" (base64), "contentId" }]`, Multipart: Dateifelder) – oder die ganze E-Mail als `raw` (Text) bzw. `rawBase64`, oder als Inhalt mit `Content-Type: message/rfc822`. |

Cloudflare Email Worker:

```js
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer();
    const body = new Uint8Array(raw);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.FLOWPLAN_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, body))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const res = await fetch(env.FLOWPLAN_URL, {
      method: "POST",
      headers: { "Content-Type": "message/rfc822", "X-Flowplan-Signature": `sha256=${sig}` },
      body,
    });
    if (!res.ok) message.setReject(`Flowplan: ${res.status}`);
  },
};
```

**Signaturschlüssel**: Ist für eine Adresse einer gesetzt, braucht jede Zustellung entweder die Kopfzeile `X-Flowplan-Signature: sha256=<hex>` (HMAC-SHA256 des unveränderten Inhalts mit dem Schlüssel, wie bei Flowplans eigenen Webhooks) oder Mailguns Signaturfelder. Sonst antwortet Flowplan mit 401.

Antworten: `200` mit `{"status": "stored" | "duplicate" | "rejected"}` – auch abgelehnte und doppelte E-Mails bekommen 200, damit der Anbieter nicht wiederholt. `401` Signatur ungültig, `404` unbekanntes Token, `409` Ziel nicht beschreibbar, `413` zu groß oder Tagesbudget erreicht, `415` unbekanntes Format, `429` Stundenlimit.

## Per IMAP-Postfach

Statt eines Anbieters kann Flowplan ein eigenes Postfach abfragen (alle zwei Minuten, ungelesene E-Mails). Die Administration setzt dafür `INBOUND_IMAP_HOST`, `INBOUND_IMAP_USER`, `INBOUND_IMAP_PASSWORD` und `INBOUND_MAIL_DOMAIN` ([Konfiguration](/configuration-integrations#e-mail-eingang-imap)). Jede Adresse in der Liste lautet dann

```
inbox+<token>@mail.example.com
```

(Plus-Adressierung: der Teil vor `+` ist der Benutzername des Postfachs). Flowplan sucht das Token in `To`, `Cc`, `Delivered-To` und `X-Original-To`. Verarbeitete, doppelte, abgelehnte und nicht zuordenbare E-Mails werden als gelesen markiert; ist das Stundenlimit oder Tagesbudget erreicht, bleiben sie ungelesen und kommen in der nächsten Runde dran.

## Per API

Mit einem **Schreib-Token** eines Eigentümers: `GET /api/inbound-mail?workspace=<id>` listet die Adressen, `POST /api/command` mit `inbound.save` (anlegen oder ändern: `pageId`, `senders`, optional `label`, `secret`, `id`), `inbound.rotate` und `inbound.delete` verwaltet sie.

Seit 0.14.3 nimmt `inbound.save` außerdem `replies`, `requesterField` und `repliesUnknown` (Antworten an Anfragende), `senders` auch `*` (alle Absender); `inbound.review` mit `id`, `review` und `decision` (`approve` oder `reject`) entscheidet über eine zurückgehaltene E-Mail. Die Liste nennt dazu `everyone`, `replies`, `repliesUnknown`, die Eigenschaft und die Prüfliste (`review`). {since=0.14.3}

## Alle Absender annehmen {since=0.14.3}

Für eine öffentliche Support-Adresse schaltest du beim Anlegen oder **Bearbeiten** (Stift in der Liste) **Alle Absender annehmen** ein. Ganze Domains trägst du als `@firma.de` ein; Absender aus der Liste kommen weiter ohne Prüfung durch. Für alle anderen gilt:

- Jeder Absender hat eigene Grenzen: höchstens 5 E-Mails pro Stunde und 20 pro Tag an diese Adresse. Darüber wird die E-Mail verworfen. Gezählt wird nur ein Hash der Adresse, kein Klartext, und nach einem Tag gelöscht.
- Flowplan prüft das Ergebnis des Mailservers (SPF, DKIM, DMARC aus `Authentication-Results`, bei SendGrid und Mailgun aus deren Feldern). Nur ein bestandenes Ergebnis, das zur Absenderdomain passt, zählt – und nur, wenn es vom eigenen IMAP-Postfach mit `INBOUND_MAIL_AUTHSERV_ID` kommt oder die Zustellung per Webhook signiert ist.
- E-Mails ohne bestandene Prüfung landen in der **Prüfliste** unter der Adresse: Absender, Betreff, Zeitpunkt und Grund. **Annehmen** legt die E-Mail ab, als wäre sie durchgekommen; **Ablehnen** verwirft sie. Nach 14 Tagen verschwindet sie von selbst. Von abgelehnten Absendern speichert Flowplan nichts darüber hinaus.

## Antworten an Anfragende {since=0.14.3}

Bei einer Adresse, die in eine Datenbank führt, schaltet **Antworten an Anfragende** die Antwort per E-Mail ein. Die Absenderadresse kommt dann in die gewählte E-Mail-Eigenschaft; ohne Auswahl nimmt Flowplan eine namens „Anfragende Person“ und legt sie an, falls sie fehlt. Dafür braucht die Instanz den E-Mail-Versand (SMTP) und `INBOUND_MAIL_DOMAIN` ([Konfiguration](/configuration-integrations#e-mail-eingang-imap)).

Im Kommentarfeld eines solchen Eintrags wählst du dann zwischen **Intern** (Standard) und **Antwort an Anfragende** – sofern der Eintrag eine Adresse hat und du ihn bearbeiten darfst. **Per E-Mail senden** schickt den Kommentar:

- von der Adresse der Instanz (`SMTP_FROM`, als Name der Arbeitsbereich), mit dem Betreff `[SD-42] Titel des Eintrags` – die [Ticketnummer](/projects-and-tickets#ticketnummern), sonst ein kurzer Verweis auf den Eintrag;
- mit der Antwortadresse `inbox+<token>-sd-42@<INBOUND_MAIL_DOMAIN>`; das Token gehört nur zu diesem Eintrag;
- nur an die bekannten Adresse(n) in der Eigenschaft (siehe unten), je Person eine eigene E-Mail. Mit geht nur dieser Text (als Text und einfaches HTML) samt Anhängen bis 10 MB – nie interne Notizen, Eigenschaften oder Namen anderer Anfragender. Erwähnungen von Personen oder Seiten sind in Antworten nicht möglich.

Gesendete Antworten sind als „Per E-Mail an Anfragende“ markiert und lassen sich wie [feste Kommentare](/collaboration#kommentare-nach-dem-absenden-nicht-mehr-aenderbar) nicht mehr ändern; Eigentümer können sie entfernen. Höchstens 10 Antworten pro Eintrag und 30 pro Person in der Stunde.

### Nur an bekannte Adressen

Antworten gehen nur an Adressen, die schon an diese Adresse geschrieben haben (die E-Mail, aus der ein Eintrag wurde, oder eine Antwort darauf – bei diesem oder einem anderen Eintrag), die mit einem Formular der Datenbank kamen oder die schon eine Antwort bekommen haben. Eine von Hand eingetragene Adresse bekommt nichts: **Antwort an Anfragende** ist dann ausgegraut, mit dem Grund. Stehen mehrere Adressen im Eintrag, gehen Antworten nur an die bekannten.

Als Eigentümer erlaubst du mit **Antworten auch an neu eingetragene Adressen** (beim Bearbeiten der Adresse, standardmäßig aus) auch solche Adressen. Die erste Antwort an jede davon steht im Audit-Log, ohne Adresse und Text. Ein Workflow mit **Antwort an Anfragende** überspringt einen Eintrag ohne bekannte Adresse mit einer Warnung im Protokoll.

### Antworten kommen zurück

Antwortet die Person, findet Flowplan den Eintrag über die Antwortadresse, sonst über `In-Reply-To` und `References`. Die E-Mail wird ein Kommentar „Extern · per E-Mail“ mit der Absenderadresse: zitierter Verlauf („Am … schrieb …“, „-----Original Message-----“, `>`-Zeilen, Signatur) wird abgeschnitten, **Ganze E-Mail anzeigen** zeigt den vollen Text. HTML erscheint nur als Text. Anhänge werden Dateien des Kommentars, mit denselben Grenzen wie oben. Wer dem Eintrag folgt, ihn zugewiesen hat oder kommentiert hat, wird benachrichtigt; die [Aktivität](/databases) zeigt „hat per E-Mail geantwortet“.

Kommt die Antwort von einer anderen Adresse als der des Eintrags oder ist die Absenderprüfung fehlgeschlagen, wartet sie in der Prüfliste der Adresse.

### Datenschutz und Aufbewahrung

Die Adresse der anfragenden Person ist eine normale Eigenschaft: sichtbar, exportierbar, löschbar. Im Menü `⋯` der Datenbank legt **Adressen von Anfragenden löschen** fest, wie lange nach „Erledigt“ (die [Erledigt-Regel](/projects-and-tickets#wann-ist-ein-eintrag-erledigt) der Datenbank) Flowplan die Adresse, das Token der Antwortadresse, die bekannten Adressen (nur als Hash gespeichert) und die Absender empfangener Antworten löscht. Gesendete E-Mails bleiben gesendet.

Als Betreiber bist du verantwortlich: Informiere Anfragende, etwa in der automatischen Antwort oder auf deiner Website, dass ihre Adresse und ihre Nachrichten gespeichert werden, wozu und wie lange (Art. 13 DSGVO), und wähle eine Aufbewahrung, die zu deinem Zweck passt.

## Service-Desk einrichten {since=0.14.3}

Am schnellsten geht es mit der [Vorlage](/templates#vorlagen-aus-mehreren-datenbanken) **Service-Desk**: Sie legt *Tickets* mit [Ticketnummer](/projects-and-tickets#ticketnummern) (SD-1, SD-2 …), Status (Neu, In Arbeit, Wartet auf Rückmeldung, Gelöst, Geschlossen – die letzten beiden zählen als erledigt), Priorität, Kategorie, Bearbeitung und der E-Mail-Eigenschaft **Anfragende Person** an. Kommentare sind [fest](/collaboration#kommentare-nach-dem-absenden-nicht-mehr-aenderbar), Adressen werden 180 Tage nach „Erledigt“ gelöscht. Die Ansichten **Offen**, **Meine Tickets** und **Neu und unzugewiesen** ordnen die Arbeit, das **Anfrage-Formular** fragt Betreff, Beschreibung, E-Mail-Adresse, Kategorie und Priorität ab.

1. Unter **Einstellungen → Allgemein → E-Mail-Eingang** eine Adresse mit *Tickets* als Ziel anlegen, erlaubte Domains eintragen oder **Alle Absender annehmen**, und **Antworten an Anfragende** einschalten. Leite deine Support-Adresse dorthin weiter (Webhook oder IMAP).
2. Das Formular ist nur für Mitglieder aktiviert. Wer es öffentlich teilen will, schaltet in der Ansicht **Anfrage-Formular** **Nur für Mitglieder** aus.
3. Den Workflow **Bei Gelöst: Antwort an Anfragende** unter der Startseite öffnen, den Text anpassen und **Aktivieren**. Er antwortet als die Person, die ihn aktiviert – vorher geht keine E-Mail hinaus.
4. Antworten darf nur, wer Tickets bearbeiten darf: Lege das in den [Berechtigungen](/workspaces-and-permissions#wie-rechte-zusammenwirken) von *Tickets* fest. Interne Notizen schreibst du als **Intern**.

Ohne Vorlage: eine Datenbank mit Status, Ticketnummer und Erledigt-Regel anlegen, Schritt 1 ausführen und unter `⋯` → **Adressen von Anfragenden löschen** die Aufbewahrung wählen.
