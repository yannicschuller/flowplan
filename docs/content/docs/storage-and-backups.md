---
keywords: Speicher, S3, Sicherung, Backup, SFTP, wiederherstellen, MinIO, Garage, Serverausfall, Ausfall, Server weg, Offline-Kopie, Offline-Kopie keine Sicherung, Tailscale, Sync, verloren, Daten verloren, Notfall
---

# Speicher, S3 und Sicherung

Alle Daten liegen in einem Verzeichnis. Mit einem S3-Speicher werden Dateien gespiegelt und die Datenbank laufend gesichert – der Container hält dann nichts Unersetzliches mehr.

**Mehr zum Thema:** [Wiederherstellen](/restore) · [Verschlüsselung von Dateien und Sicherungen](/storage-encryption) · [Markdown-Export und Git](/markdown-git-export)

## Was wo liegt

| Pfad in `/app/data` | Inhalt |
| --- | --- |
| `flowplan.sqlite` (+ `-wal`, `-shm`) | Alle Inhalte, Konten, Sitzungen, Einstellungen |
| `uploads/` | Hochgeladene Dateien |
| `web-push-keys.json` | Push-Schlüssel, falls nicht per Umgebung gesetzt |
| `secrets.key` | Schlüssel für gespeicherte Geheimnisse, nur ohne `FLOWPLAN_ENCRYPTION_KEY` und `FLOWPLAN_SECRETS_KEY` ([Konfiguration](/configuration-storage#gespeicherte-geheimnisse)) |
| `pre-restore-…`, `pre-move-…` | Vorheriger Stand nach einer Wiederherstellung bzw. einem [Umzug](/move-instance); nach ein paar Tagen löschen |
| `ocr/` | Sprachdaten der Texterkennung, werden bei Bedarf neu angelegt |
| `tmp/small-pictures/` | Kleine Fassungen von Bildern für Listen und Galerien (höchstens 512 MB, und höchstens ein Zehntel des freien Platzes). Werden bei Bedarf neu angelegt und gehören in keine Sicherung; löschen ist jederzeit möglich. {since=0.18.0} |

### Wie Flowplan die SQLite-Datei nutzt {since=0.11.0}

Die Datenbank läuft im WAL-Modus mit `synchronous=NORMAL` – der Einstellung, die SQLite und Litestream für WAL empfehlen: Ein Speichern wartet nicht mehr auf die Platte, die Datei wird erst beim Zurückschreiben des Logs (Checkpoint) synchronisiert. Stürzt Flowplan ab oder wird der Container neu gestartet, geht nichts verloren. Fällt dagegen der Strom aus oder stürzt der ganze Rechner ab, können die letzten Änderungen vor dem Ausfall fehlen; die Datei selbst bleibt immer konsistent. Mit Litestream liegen ohnehin nur die Änderungen der letzten Sekunde noch nicht im Bucket.

Dazu nutzt Flowplan bis zu 64 MiB Arbeitsspeicher als Cache der Datenbank, liest sie über eine Speicherabbildung (bis 256 MiB, belegt Adressraum, keinen zusätzlichen Arbeitsspeicher) und hält Zwischenergebnisse im Speicher statt in Dateien. Für die Abfrageplanung sammelt `PRAGMA optimize` beim Start und alle sechs Stunden Statistiken. Einzustellen ist dabei nichts.

## S3-Speicher einschalten

Mit `S3_BUCKET` und Zugangsdaten (siehe [Konfiguration](/configuration-storage#s3-und-datenbanksicherung)):

- **Dateien**: Jede hochgeladene Datei geht direkt nach dem Speichern in den Bucket, gelöschte Dateien wandern dort nach `<Präfix>/.deleted/uploads/` und werden erst entfernt, wenn keine aufbewahrte geplante Sicherung im Bucket sie mehr braucht, frühestens nach einem Tag ([verzögertes Löschen](#verzoegertes-loeschen)). `uploads/` bleibt Arbeitskopie – außer du [hältst nur einen Teil der Dateien lokal](#nur-einen-teil-der-dateien-lokal-halten). Fehlt dort eine Datei – neuer Host, verlorenes Volume –, holt Flowplan sie aus dem Bucket: beim Abruf sofort, alle übrigen im Hintergrund.
- **Datenbank**: [Litestream](https://litestream.io) überträgt Änderungen der SQLite-Datei etwa im Sekundentakt nach `<Präfix>/db`. Startet der Container ohne Datenbank, stellt Litestream sie zuerst aus dem Bucket wieder her.

Beim ersten Start mit S3 lädt Flowplan alle vorhandenen Dateien hoch. Den Fortschritt zeigen **Einstellungen → Instanz → Speicher & Sicherung** (Karten **Sicherungen** und **Belegung**, dazu die Verbindung und die Verteilung lokal/S3) und – mit `FLOWPLAN_METRICS_TOKEN` oder als Admin angemeldet – `/api/health` unter `objectStorage.pending`.

Ist der Bucket nicht erreichbar, versucht Flowplan es weiter, bis jede Datei dort liegt: zuerst nach Sekunden, dann in wachsenden Abständen bis zu einer Stunde, auch nach einem Neustart. So lange zeigt `objectStorage.pending` die ausstehenden Dateien. {since=0.18.0}

Geeignet sind MinIO, Garage, SeaweedFS, AWS S3 und andere S3-kompatible Dienste.

### Nur einen Teil der Dateien lokal halten {since=0.11.0}

Auf einem kleinen Server kann der Bucket die Dateien allein halten: Mit `S3_LOCAL_CACHE=2GB` (oder `500MB`, `1.5GB`; 1 GB = 1024 MB) wird `uploads/` zu einem Zwischenspeicher dieser Größe.

- Wächst er über die Grenze, entfernt Flowplan die **am längsten nicht benutzten** Dateien lokal – beim Start, nach Uploads und alle fünf Minuten, bis er unter 80 % der Grenze liegt. Es gehen nur Dateien, die **im Bucket bestätigt** sind: hochgeladen, nichts mehr für sie zu tun, und das Objekt dort hat die richtige Größe. Dateien, die noch nicht (oder nicht mehr) im Bucket liegen, Dateien, die in den letzten zehn Minuten benutzt oder geschrieben wurden, und Dateien, die gerade gelesen werden, bleiben.
- **Nach Zeit** {since=0.17.1}: `S3_LOCAL_CACHE_MAX_AGE=7d` (oder `24h`) entfernt Dateien, die so lange nicht benutzt wurden, auch wenn noch Platz ist. Es gelten dieselben Bedingungen. Allein gesetzt, gibt es keine Größengrenze; mit `S3_LOCAL_CACHE` gelten beide.
- Wird eine entfernte Datei gebraucht – ein Download, eine Vorschau, die Offline-Kopie, ein Export, die Texterkennung –, holt Flowplan sie aus dem Bucket. Absichtlich entfernte Dateien holt Flowplan nicht im Hintergrund zurück.
- Sicherungen funktionieren weiter: Die Instanzsicherung, das [SFTP-Spiegeln](#sicherung-per-sftp) und der [Umzug](/move-instance) lesen die Dateien, die nur im Bucket liegen, von dort, ohne den Zwischenspeicher wieder zu füllen.
- Die Grenze ist ein Ziel, keine harte Obergrenze: Viele Uploads in wenigen Minuten können sie kurz überschreiten. Lass dafür Platz auf der Platte.
- **Einstellungen → Instanz → Speicher & Sicherung → Belegung** zeigt Größe und Grenze des Zwischenspeichers und wie viele Dateien nur im Bucket liegen; `/api/health` nennt dasselbe unter `objectStorage.localCache`.

Leer (Standard) bleibt alles wie bisher lokal. Ohne `S3_BUCKET` wird die Variable ignoriert (das Log sagt es). Die Datenbank ist nie betroffen. Im [Cluster-Modus](/cluster) gilt derselbe Zwischenspeicher; `S3_LOCAL_CACHE` ersetzt dort `FLOWPLAN_CACHE_MAX_MB`. Bevor du mit Zwischenspeicher `S3_BUCKET`, `S3_ENDPOINT` oder `S3_PREFIX` änderst, kopiere die Objekte an den neuen Ort (z. B. mit `rclone copy`): Dateien, die nur im alten Bucket liegen, kann der Server nicht hochladen.

**Leg die Datenbank nicht auf einen eingehängten Bucket.** Ein per FUSE eingehängter Bucket (s3fs, rclone mount, goofys …) kennt keine echten Dateisperren – SQLite braucht sie, die Datenbank kann sonst beschädigt werden. Ein FUSE-Mount taugt höchstens für Dateien; `S3_LOCAL_CACHE` ist der unterstützte Weg, sie im Bucket zu halten. Der Datenbankordner bleibt auf einer lokalen Platte (oder nimm [PostgreSQL](/postgresql)); Litestream sichert ihn in den Bucket.

### Garage

Garage legt weder Bucket noch Schlüssel selbst an:

```bash
garage status                                  # Knoten-ID ablesen
garage layout assign -z dc1 -c 10G <Knoten-ID>
garage layout apply --version 1
garage bucket create flowplan
garage key create flowplan
garage bucket allow --read --write --owner flowplan --key flowplan
garage key info flowplan --show-secret         # Key-ID und Secret
```

`S3_REGION` muss dem Wert `s3_region` aus der `garage.toml` entsprechen.

### SeaweedFS

Den S3-Dienst so starten, dass er auf allen Schnittstellen lauscht (`-ip.bind=0.0.0.0`), sonst ist er aus anderen Containern nicht erreichbar. Endpoint ist der S3-Port, standardmäßig `8333`.

> [!NOTE]
> Warum standardmäßig kein Postgres und kein Redis? Flowplan arbeitet in einem Prozess direkt auf SQLite – für eine Instanz pro Organisation schneller und einfacher. Sitzungen, Präsenz und Live-Abgleich laufen über die Datenbank und den Prozess selbst; Redis hätte nichts zu tun. Für größere Teams gibt es [PostgreSQL](/postgresql) und den [Cluster-Modus](/cluster) mit Redis.

## Sicherungen

1. **Instanzsicherung in Flowplan** (empfohlen): **Einstellungen → Instanz → Speicher & Sicherung → Gesamte Instanz → Herunterladen** lädt Datenbank und Dateien konsistent im laufenden Betrieb herunter.
2. **S3 mit Litestream**: laufende Sicherung; ein früherer Zeitpunkt lässt sich wiederherstellen (unten).
3. **Geplante Sicherung**: täglich oder stündlich eine konsistente Kopie der Datenbank, mit S3 in den Bucket unter `backups/`, sonst in den Datenordner – mit Schlüssel verschlüsselt ([Verschlüsselung](/storage-encryption#verschluesselung)). Zusätzlich auf einen eigenen Server per [SFTP](#sicherung-per-sftp), auf Wunsch mit allen Dateien, oder über eine [SMB- oder NFS-Freigabe](#smb-oder-nfs-freigabe). Vor dem ersten Konto entsteht keine geplante Sicherung (Demo-Konten und das Entwicklungskonto zählen nicht) – so legt eine neue Instanz keine leere Kopie neben die Sicherungen einer alten. Die Kopie entsteht zuerst in `tmp/` im Datenordner und startet nur, wenn dort genug Platz frei ist. Wird Flowplan mitten in einer Sicherung beendet (etwa bei zu wenig Arbeitsspeicher), räumt die nächste Sicherung die liegengebliebene Kopie weg; der abgebrochene Lauf zählt als fehlgeschlagen und der nächste Versuch folgt nach einer Stunde. {since=0.14.2}
4. **Sicherung des Volumes** beim Host oder in Coolify. Für eine konsistente Kopie den Container vorher stoppen.
5. **Von Hand** im laufenden Betrieb:

```bash
sqlite3 /app/data/flowplan.sqlite "VACUUM INTO '/backup/flowplan.sqlite'"
```

Dazu `uploads/` und `web-push-keys.json` mitsichern.

**Einstellungen → Instanz → Speicher & Sicherung → Sicherung** zeigt einen Überblick der geplanten Sicherung und listet die vorhandenen Sicherungen jedes Ziels mit **Prüfen** und **Wiederherstellen** – siehe [Aus der Liste wiederherstellen](/restore#aus-der-liste-wiederherstellen). {since=0.16.0}

**Jetzt sichern** läuft auch ohne die offene Seite weiter; die Karte zeigt Schritt und Dauer. {since=0.18.0}

Mit **PostgreSQL** werden die geplanten Sicherungen und **Jetzt sichern** zu `pg_dump`-Archiven (`flowplan-….dump`), Litestream entfällt; Ziele, Verschlüsselung und Aufbewahrung bleiben gleich. Siehe [Sicherungen mit pg_dump](/postgresql#sicherungen-mit-pg-dump).

Das Inhaltsarchiv unter **Einstellungen → Import & Export → Export → Arbeitsbereich als ZIP** sichert einen Arbeitsbereich, ersetzt aber keine Instanzsicherung mit Konten und Rechten.

## Sicherung per SFTP

Die geplante Sicherung kann zusätzlich auf einen eigenen Server gehen – ein NAS, einen Backup-Server oder einen gemieteten Speicher mit SSH-Zugang. Einrichten unter **Einstellungen → Instanz → Speicher & Sicherung → SFTP-Ziel**:

- **Server**, **Port** (22) und **Benutzer**, Anmeldung mit **Passwort** oder **privatem Schlüssel** (OpenSSH oder PEM, optional mit Passphrase). Passwort, Schlüssel und Passphrase speichert Flowplan nur verschlüsselt ([gespeicherte Geheimnisse](/configuration-storage#gespeicherte-geheimnisse)); die Oberfläche zeigt danach nur noch, dass eines gespeichert ist.
- **Ordner auf dem Server**: relativ zum Anmeldeordner oder absolut (`/srv/backups/flowplan`); `..` ist nicht erlaubt. Fehlt er, legt Flowplan ihn an.
- **Aufbewahren**: so viele Sicherungen bleiben im Ordner, ältere werden entfernt.
- **Dateien mitsichern**: spiegelt die hochgeladenen Dateien nach `uploads/` im Ordner. Neue Dateien kommen bei jeder Sicherung dazu; Dateien, die in Flowplan endgültig gelöscht sind, wandern nach `.deleted/uploads/` ([verzögertes Löschen](#verzoegertes-loeschen)). Dateien, die die Datenbank noch verzeichnet, werden dort nie weggeräumt. Fehlt der Ordner `uploads/` oder ist er leer, obwohl die Datenbank Dateien verzeichnet (etwa ein nicht eingehängtes Volume), lässt die Sicherung das Spiegeln mit einem Fehler aus; die Datenbank wird trotzdem übertragen. Dateien, die wegen [`S3_LOCAL_CACHE`](#nur-einen-teil-der-dateien-lokal-halten) nur im Bucket liegen, zählen als vorhanden: Sie werden aus dem Bucket gelesen.
- Mit `FLOWPLAN_ENCRYPTION_KEY` ist alles auf dem Server verschlüsselt – die Datenbank wie in S3 und im Datenordner (`flowplan-….sqlite.enc`), jede Datei einzeln ([Verschlüsselung](/storage-encryption#verschluesselung)).

**Hostschlüssel:** Beim ersten **Verbindung testen** zeigt Flowplan den Fingerabdruck des Servers (`SHA256:…`), noch bevor es Zugangsdaten sendet. Vergleiche ihn auf dem Server mit `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` und bestätige ihn mit **Schlüssel vertrauen**. Meldet sich der Server später mit einem anderen Schlüssel (Neuinstallation – oder jemand schaltet sich dazwischen), stoppt jede Übertragung, und **Einstellungen → Instanz → Speicher & Sicherung** zeigt alten und neuen Fingerabdruck; erst nach **Neuen Schlüssel annehmen** geht es weiter. Ein anderer Server oder Port braucht immer eine neue Bestätigung.

Die SFTP-Sicherung läuft mit jeder geplanten Sicherung (täglich oder stündlich, **Geplante Datenbanksicherung** muss an sein); **Jetzt sichern** im SFTP-Ziel überträgt sofort. Letzte Übertragung und letzter Fehler stehen darunter und in der Statuszeile oben.

**Jetzt sichern** läuft im Hintergrund weiter, auch wenn du die Seite schließt; solange es läuft, zeigt die Karte Schritt, Fortschritt (Dateien und Megabytes) und Dauer – auch nach dem Neuladen oder auf einem anderen Gerät. Es läuft immer nur eine SFTP-Sicherung zugleich: Eine geplante wird ausgelassen, solange eine andere läuft. **Platz auf dem SFTP-Ziel** zeigt den freien Platz, wenn der Server ihn nennt (`statvfs@openssh.com`, etwa OpenSSH oder eine Storage Box), sonst nur, was die Sicherungen im Ordner belegen. {since=0.14.1}

**Sicherungsziel einrichten …** auf der Karte führt Schritt für Schritt durch dasselbe, solange noch kein Ziel eingerichtet ist – mit Vorlage für die **Hetzner Storage Box**: Aus dem Benutzer (`u123456` oder Unterkonto `u123456-sub1`) ergeben sich Server und Port 23; beim Unterkonto müssen **SSH-Support** und **Externe Erreichbarkeit** an sein. Den öffentlichen Schlüssel bringst du mit `install-ssh-key` oder `ssh-copy-id -p 23 -s` auf die Box. Danach Hostschlüssel, Test mit freiem Platz, Zeitplan und auf Wunsch gleich die erste Sicherung. {since=0.14.1}

Auf dem Server reicht ein eingeschränkter Zugang, etwa mit OpenSSH:

```text
Match User flowplan
  ChrootDirectory /srv/sftp/flowplan
  ForceCommand internal-sftp
  AllowTcpForwarding no
```

### Verzögertes Löschen

Eine aufbewahrte Sicherung soll sich immer vollständig wiederherstellen lassen – auch mit den Dateien, die seitdem gelöscht wurden. Deshalb entfernt Flowplan gelöschte Dateien auf dem SFTP-Server (mit **Dateien mitsichern**) und im S3-Bucket nicht sofort:

- Sie wandern nach `.deleted/uploads/` (SFTP: im Ordner, S3: unter `<Präfix>/`). Der Name bekommt den Zeitpunkt des Verschiebens angehängt (`<Datei>.<Millisekunden seit 1970>`), damit er auch nach dem Kopieren des Ordners oder auf einer anderen Instanz erhalten bleibt.
- Endgültig entfernt werden sie bei einer späteren Sicherung, sobald sie vor der ältesten noch aufbewahrten Sicherung verschoben wurden – dann braucht sie keine mehr. Im Bucket zusätzlich frühestens nach einem Tag, so weit reicht der Verlauf von Litestream zurück. Mehr **Aufbewahren** heißt also auch: gelöschte Dateien bleiben länger.
- Taucht eine gelöschte Datei wieder auf (etwa nach einer Wiederherstellung), holt die SFTP-Sicherung sie aus `.deleted/uploads/` zurück, statt sie neu zu übertragen.
- Beim [Wiederherstellen](/restore#beim-einrichten-wiederherstellen) sucht Flowplan eine Datei, die in `uploads/` fehlt, in `.deleted/uploads/`.

Ohne geplante Sicherung (**Geplante Datenbanksicherung** aus) löscht Flowplan im Bucket sofort – es gäbe keine Sicherung, die die Datei braucht.

### SMB- oder NFS-Freigabe

SMB und NFS spricht Flowplan nicht selbst – dafür bräuchte der Container Mount-Rechte. Stattdessen hängt Docker die Freigabe als Volume ein, und die geplante Sicherung schreibt in den Ordner `backups/` des Datenordners (das lokale Ziel, also ohne `S3_BUCKET`):

```yaml
services:
  flowplan:
    volumes:
      - flowplan-data:/app/data
      # Die Freigabe über den Ordner der Sicherungen legen.
      - nas-backups:/app/data/backups

volumes:
  flowplan-data:
  # SMB/CIFS (auf dem Docker-Host wird cifs-utils gebraucht)
  nas-backups:
    driver: local
    driver_opts:
      type: cifs
      device: "//nas.example.lan/flowplan"
      o: "username=flowplan,password=${NAS_PASSWORD},uid=1000,gid=1000,file_mode=0600,dir_mode=0700,vers=3.0"
```

Für NFS stattdessen:

```yaml
  nas-backups:
    driver: local
    driver_opts:
      type: nfs
      o: "addr=nas.example.lan,nfsvers=4,rw"
      device: ":/export/flowplan"
```

`uid=1000` ist der Benutzer `node`, unter dem Flowplan läuft; bei NFS muss der Export für diese UID beschreibbar sein. Das Passwort kommt aus einer `.env`-Datei neben der `compose.yaml`. In Panels wie 1Panel oder Portainer heißt das „Volume mit Treiber local und Optionen“ bzw. „CIFS/NFS-Volume“.

> [!WARNING]
> Nur den Ordner `backups/` auf die Freigabe legen, nie den ganzen Datenordner: SQLite braucht zuverlässige Dateisperren, die SMB und NFS nicht garantieren. Die Freigabe erhält nur die Datenbank – für die Dateien die [Instanzsicherung](#sicherungen) herunterladen oder das SFTP-Ziel mit **Dateien mitsichern** nutzen.

## Offline-Kopien sind keine Sicherung

Die [Offline-Kopie](/offline-and-apps#offline-nutzung-einschalten) auf Handy, Tablet, Laptop oder Rechner ist eine Arbeitskopie des Servers, keine Sicherung – auch wenn das Gerät ständig synchronisiert, etwa über Tailscale oder ein VPN. Geht der Server verloren (defekte Platte, gelöschtes Volume, ein Brand), bringt nur eine Sicherung an einem anderen Ort deine Daten zurück.

Was die Kopie tut und was nicht:

- **Standardmäßig aus:** Die Offline-Nutzung schaltest du pro Gerät unter **Einstellungen → Offline & Geräte** ein. Ein Gerät, auf dem sie aus ist, hat nichts gespeichert.
- **Wann sie öffnet:** nur, wenn die Instanz nicht erreichbar ist, oder ohne Verbindung bei abgelaufener Anmeldung. Ein Zeitlimit gibt es nicht – sie öffnet, solange sie auf dem Gerät liegt.
- **Wann sie verschwindet:** beim Abmelden, beim Ausschalten der Offline-Nutzung und wenn sich eine andere Person anmeldet.
- **Ein neuer Server unter derselben Adresse:** Antwortet dort eine neue, leere Instanz, erreicht das Gerät sie und zeigt die Anmeldeseite statt der alten Kopie. Meldest du dich dort mit einem neuen Konto an, wird die alte Kopie gelöscht.
- **Nicht gesendete Änderungen**, die du offline gemacht hast, gehören zum alten Server und lassen sich nicht an einen neuen schicken.
- **Kein Weg zurück:** Flowplan kann eine Instanz nicht aus der Kopie eines Geräts exportieren oder wiederherstellen. Die Kopie enthält nur, was die Person lesen darf und was das Gerät geladen hat – ohne private Inhalte anderer, Konten und Einstellungen. Auf iPhone und iPad ist sie nicht einmal Teil der Gerätesicherung.

Den Verlust des Servers übersteht eine Sicherung außerhalb des Servers – am besten an einem anderen Ort:

- **Geplante Sicherungen** in einen [S3-Bucket](#sicherungen), per [SFTP](#sicherung-per-sftp) auf einen Server oder auf eine [SMB- oder NFS-Freigabe](#smb-oder-nfs-freigabe) auf einem anderen Gerät,
- **Litestream** mit S3, das die Datenbank laufend sichert und zu einem Zeitpunkt zurückgehen lässt,
- die heruntergeladene **Instanzsicherung**, an einem anderen Ort aufbewahrt,
- der [Markdown-Export und Git](/markdown-git-export) als lesbare Kopie der Inhalte.

Wie du eine Instanz daraus zurückholst: [Wiederherstellen](/restore).

## Kontingente

`FLOWPLAN_WORKSPACE_QUOTA_MB` oder **Einstellungen → Instanz → Grenzen & Aufbewahrung** legt ein Standard-Kontingent je Arbeitsbereich fest; unter **Einstellungen → Instanz → Arbeitsbereiche** lässt es sich je Arbeitsbereich überschreiben. Uploads, Kopien, Vorlagen und Importe über dem Kontingent werden abgelehnt.
