"use client";
// Administration → Erweiterungen & Domains: where block extensions may come
// from (lib/plugins.ts) and whether owners may serve publications under
// their own domain (lib/custom-domains.ts), and whether the instance uses
// the Flowplan Marketplace (lib/marketplace-config.ts), and the image
// library for covers (#831, #1128, lib/image-library.ts), and whether Google Drive,
// Docs and Maps may be embedded (#1095, #1220, lib/embed-providers.ts), and
// the Nextcloud servers whose share links become embeds (#1274, lib/nextcloud.ts),
// and the office server that edits office files (#1664, lib/office-server.ts),
// and folders as a network drive (#1663, lib/webdav.ts), and whether AI apps
// may connect by signing in (#1862, lib/oauth.ts).
import { useT } from "../../i18n";
import { SettingGroup, SettingRow } from "../../settings-ui";
import { useAdminData } from "../admin-context";
import { AdminPending } from "../shell";
import { AdminStatus, FixLink, InstanceSwitch, useDocs } from "./parts";
import { ImageLibrarySettings, usedProvider } from "./image-library";
import { NextcloudServers } from "./nextcloud-servers";
import { FlowletAdminSettings } from "./flowlets";
import { OfficeServerSettings } from "./office-server";

export default function ExtensionsSection() {
  const t = useT();
  const docs = useDocs();
  const { data } = useAdminData();
  if (!data) return <AdminPending />;
  const s = data.settings;
  return (
    <>
      <AdminStatus
        items={[
          s.pluginsAnyOrigin
            ? {
                tone: "info",
                label: t("Erweiterungen von jeder HTTPS-Adresse", "Extensions from any HTTPS address"),
              }
            : {
                tone: "ok",
                label: t("Erweiterungen nur von freigegebenen Adressen", "Extensions from allowed addresses only"),
              },
          s.customDomains
            ? { tone: "ok", label: t("Eigene Domains an", "Custom domains on") }
            : {
                tone: "off",
                label: t("Eigene Domains aus", "Custom domains off"),
              },
          data.marketplaceOrigin && s.marketplace
            ? { tone: "ok", label: t("Marketplace an", "Marketplace on") }
            : { tone: "off", label: t("Marketplace aus", "Marketplace off") },
          s.googleEmbeds
            ? { tone: "ok", label: t("Google-Einbettungen an", "Google embeds on") }
            : { tone: "off", label: t("Google-Einbettungen aus", "Google embeds off") },
          s.nextcloudServers.length
            ? { tone: "ok", label: t("Nextcloud-Einbettungen an", "Nextcloud embeds on") }
            : { tone: "off", label: t("Nextcloud-Einbettungen aus", "Nextcloud embeds off") },
          (data.officeServerFixed ?? s.officeServerUrl)
            ? { tone: "ok", label: t("Office-Server eingerichtet", "Office server set up") }
            : { tone: "off", label: t("Ohne Office-Server", "No office server") },
          s.webdav
            ? { tone: "ok", label: t("Netzlaufwerk an", "Network drive on") }
            : { tone: "off", label: t("Netzlaufwerk aus", "Network drive off") },
          s.connectedApps
            ? { tone: "ok", label: t("Apps per Anmeldung an", "Apps by signing in on") }
            : { tone: "off", label: t("Apps per Anmeldung aus", "Apps by signing in off") },
          s.imageLibrary && data.imageLibrary && usedProvider(data.imageLibrary, s.imageLibraryProvider)
            ? { tone: "ok", label: t("Bildbibliothek an", "Image library on") }
            : { tone: "off", label: t("Bildbibliothek aus", "Image library off") },
        ]}
      />
      <SettingGroup
        id="plugins"
        title={t("Block-Erweiterungen", "Block extensions")}
        description={t(
          "Eigene Blocktypen, die Eigentümer für ihren Arbeitsbereich registrieren. Erweiterungen laufen immer abgeschottet in einem Rahmen.",
          "Custom block types that owners register for their workspace. Extensions always run isolated in a frame.",
        )}
      >
        <InstanceSwitch
          field="pluginsAnyOrigin"
          label={t("Block-Erweiterungen von jeder HTTPS-Adresse", "Block extensions from any HTTPS address")}
          description={
            <>
              {t("Ausgeschaltet registrieren Eigentümer nur Erweiterungen von den Adressen in", "When off, owners only register extensions from the addresses in")} <code>PLUGIN_ALLOWED_ORIGINS</code>.
            </>
          }
        />
        <SettingRow
          label={t("Erweiterungen eines Arbeitsbereichs", "A workspace's extensions")}
          description={t("Eigentümer verwalten sie in den Einstellungen ihres Arbeitsbereichs.", "Owners manage them in their workspace's settings.")}
        >
          <FixLink href="#settings/extensions">{t("Block-Erweiterungen öffnen", "Open block extensions")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <FlowletAdminSettings />
      <SettingGroup
        id="domains"
        title={t("Eigene Domains", "Custom domains")}
        description={t("Veröffentlichte Seiten unter einer eigenen Domain, etwa docs.example.org.", "Published pages under a custom domain, e.g. docs.example.org.")}
      >
        <InstanceSwitch
          field="customDomains"
          label={t("Eigene Domains für Veröffentlichungen", "Custom domains for publications")}
          description={t(
            "Eigentümer bestätigen ihre Domain per DNS-TXT-Eintrag. Das Zertifikat besorgt der Reverse Proxy (etwa Caddy mit On-Demand-TLS).",
            "Owners confirm their domain with a DNS TXT record. The reverse proxy obtains the certificate (e.g. Caddy with on-demand TLS).",
          )}
        />
        <SettingRow label={t("Reverse Proxy einrichten", "Set up the reverse proxy")} description={t("Beispiele für Caddy, Traefik und Coolify.", "Examples for Caddy, Traefik and Coolify.")}>
          <FixLink href={docs("coolify-and-proxy")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="marketplace"
        title={t("Marketplace", "Marketplace")}
        description={t(
          "Vorlagen, Workflows, Whiteboard-Vorlagen, Erscheinungsbilder und automatische Links im Flowplan Marketplace veröffentlichen und von dort übernehmen. Die Übergabe läuft im Browser – diese Instanz verbindet sich nie selbst mit dem Marketplace.",
          "Publish templates, workflows, whiteboard templates, appearances and automatic links to the Flowplan Marketplace and take them over from there. The hand-over runs in the browser – this instance never connects to the marketplace itself.",
        )}
      >
        <InstanceSwitch
          field="marketplace"
          label={t("Marketplace verwenden", "Use the marketplace")}
          disabled={!data.marketplaceOrigin}
          checked={!!data.marketplaceOrigin && s.marketplace}
          description={
            data.marketplaceOrigin ? (
              <>
                {t("Ausgeschaltet zeigt Flowplan keine Marketplace-Schaltflächen und nimmt keine Vorlagen an. Adresse:", "When off, Flowplan shows no marketplace buttons and accepts no templates. Address:")} <code>{data.marketplaceOrigin}</code>
              </>
            ) : (
              <>
                {t("Abgeschaltet mit", "Switched off with")} <code>FLOWPLAN_MARKETPLACE_URL=off</code>.
              </>
            )
          }
        />
        <SettingRow label={t("So funktioniert der Marketplace", "How the marketplace works")} description={t("Veröffentlichen, übernehmen und Datenschutz.", "Publishing, importing and privacy.")}>
          <FixLink href={docs("marketplace")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="google-embeds"
        title={t("Google-Einbettungen", "Google embeds")}
        description={t(
          "Dateien aus Google Drive, Google Docs, Tabellen, Präsentationen und Formulare sowie Google Maps und My Maps in Seiten und Whiteboards. Sie zeigen zuerst eine Karte; erst ein Klick lädt sie von Google.",
          "Files from Google Drive, Google Docs, Sheets, Slides and Forms as well as Google Maps and My Maps in pages and whiteboards. They show a card first; only a click loads them from Google.",
        )}
      >
        <InstanceSwitch
          field="googleEmbeds"
          label={t("Google-Einbettungen erlauben", "Allow Google embeds")}
          description={t(
            "Ausgeschaltet lassen sich keine neuen einfügen, vorhandene erscheinen als Link-Karte, und die Sicherheitsrichtlinie erlaubt keine Rahmen von Google mehr.",
            "When off, no new ones can be added, existing ones show as link cards and the security policy no longer allows frames from Google.",
          )}
        />
        <SettingRow label={t("Einbettungen", "Embeds")} description={t("Was eingebettet werden kann und was dafür nötig ist.", "What can be embedded and what it needs.")}>
          <FixLink href={docs("media-and-files", "google-einbettungen", "google-embeds")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="nextcloud-embeds"
        title={t("Nextcloud-Einbettungen", "Nextcloud embeds")}
        description={t(
          "Öffentliche Freigabelinks eigener Nextcloud-Server in Seiten. Sie zeigen zuerst eine Karte; erst ein Klick lässt diesen Server die Datei abrufen, angezeigt wird sie in Flowplans eigenen Viewern, ohne Rahmen von Nextcloud.",
          "Public share links of your own Nextcloud servers in pages. They show a card first; only a click makes this server fetch the file, which shows in Flowplan's own viewers, with no frame from Nextcloud.",
        )}
      >
        <NextcloudServers />
        <SettingRow label={t("Einbettungen", "Embeds")} description={t("Was eingebettet werden kann und was dafür nötig ist.", "What can be embedded and what it needs.")}>
          <FixLink href={docs("media-and-files", "nextcloud-einbettungen", "nextcloud-embeds")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <OfficeServerSettings />
      <SettingGroup
        id="webdav"
        title={t("Netzlaufwerk (WebDAV)", "Network drive (WebDAV)")}
        description={t(
          "Alle können ihre Ordner in Finder, Windows-Explorer, unter Linux oder mit rclone öffnen: mit eigenen App-Passwörtern und genau den Rechten, die sie in Flowplan haben. Verschlüsselte Bereiche bleiben außen vor.",
          "Everyone can open their folders in Finder, Windows Explorer, on Linux or with rclone: with app passwords of their own and exactly the permissions they have in Flowplan. Encrypted spaces are left out.",
        )}
      >
        <InstanceSwitch
          field="webdav"
          label={t("Ordner als Netzlaufwerk erlauben", "Allow folders as a network drive")}
          description={t("Ausgeschaltet antwortet die Adresse nicht. App-Passwörter bleiben erhalten und gelten nach dem Einschalten wieder.", "When off, the address does not answer. App passwords are kept and work again once it is on.")}
        />
        <SettingRow label={t("Einrichten", "Set up||action")} description={t("Der Reverse Proxy muss die WebDAV-Methoden durchlassen; Windows braucht HTTPS.", "The reverse proxy has to let the WebDAV methods through; Windows needs HTTPS.")}>
          <FixLink href={docs("network-drive")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="connected-apps"
        title={t("Verbundene Apps", "Connected apps")}
        description={t(
          "KI-Apps wie ChatGPT verbinden sich, indem sich jemand in Flowplan anmeldet und den Zugriff erlaubt: nur lesen oder auch schreiben, immer mit den Rechten dieser Person und nie für die Verwaltung.",
          "AI apps such as ChatGPT connect when someone signs in to Flowplan and allows the access: read only or also write, always with that person's permissions and never for administration.",
        )}
      >
        <InstanceSwitch
          field="connectedApps"
          label={t("Apps per Anmeldung verbinden", "Connect apps by signing in")}
          description={t("Ausgeschaltet haben verbundene Apps keinen Zugriff. Sie bleiben gespeichert und gehen nach dem Einschalten wieder. Persönliche API-Tokens betrifft das nicht.", "When off, connected apps have no access. They are kept and work again once it is on. Personal API tokens are not affected.")}
        />
        <SettingRow label={t("Einrichten", "Set up||action")} description={t("Flowplan braucht dafür eine Adresse mit https, die für die App erreichbar ist.", "Flowplan needs an address with https for this that the app can reach.")}>
          <FixLink href={docs("mcp", "per-anmeldung-verbinden", "connect-by-signing-in")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      {data.imageLibrary && <ImageLibrarySettings view={data.imageLibrary} />}
    </>
  );
}
