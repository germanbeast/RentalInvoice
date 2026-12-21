# Changelog

Alle bedeutenden Änderungen an diesem Projekt werden in dieser Datei dokumentiert.

Das Format basiert auf [Keep a Changelog](https://keepachangelog.com/de/1.0.0/),
und dieses Projekt folgt [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.75.1] - 2026-12-21

### Sicherheit
- `db.getUserByPhone`: verglich nur die letzten 9 Ziffern; eine Nummer aus einem anderen Land mit gleichem Ende (oder eine WhatsApp-`@lid`-ID) galt als Admin und bekam die WhatsApp-Befehle (Türcode, Rechnung). Jetzt exakter Vergleich der internationalen Nummer (`0151…`, `+49 151…`, `0049…` gleichwertig), `@lid`/`@g.us` werden nie als Nummer genommen
- Neues Passwort (Benutzerverwaltung, Provision-API) beendet alle anderen Sitzungen dieses Benutzers (`db.deleteUserSessions`), die eigene bleibt
- `GET /api/site/settings` (Regel `any`): ohne Recht „Gäste-Webseite“ ohne `wifi_password` und ohne geheimen iCal-Export-Pfad (offener Punkt aus Scan 2)
- `PUT /api/settings` speichert nur noch die Schlüssel des Einstellungen-Formulars (`FORM_SETTINGS`); vorher konnte „Einstellungen bearbeiten“ jeden anderen Schlüssel (z. B. `site`, `tvbox_approved`) überschreiben, weil die Seite alles Gelesene zurückschickt
- `POST /api/update` (git/npm auf dem Server) nur mit vollen Rechten
- SSRF: neues `safe-http.js` (DNS-Auflösung je Verbindung mit Sperre privater/Loopback/Link-local-Adressen, IPv4-in-IPv6, jeder Redirect geprüft) für `/api/calendar/fetch`, Booking/Airbnb-iCal-Abruf und Veranstaltungskalender der Live-Tipps. Die alte Namensprüfung ließ `[::ffff:127.0.0.1]`, Namen mit Ziel 127.0.0.1 und Redirects ins Heimnetz durch
- Puppeteer (Rechnung, Buchungsblatt, Erbverwaltung): nur noch das Hauptdokument, keine iframes zu `file://`, localhost oder dem Heimnetz; Erbverwaltungs-Bericht escaped alle Texte (Beschreibungen aus Paperless)
- TV-Kopplung: Warteliste höchstens 3 Boxen pro Absender-IP und 200 gesamt (vorher 20 gesamt, von außen füllbar); melden mehrere Geräte denselben Code, wird nicht gekoppelt. `/api/tv-app` schreibt Version/„zuletzt gesehen“ nur noch von der gekoppelten Box
- Meldeschein auf „Meine Buchung“: ab dem Anreisetag Ausweisnummer nur mit den letzten 4 Zeichen, Unterschrift-Feld nie an den Gast
- Gäste-Domain mit Pfad (`public_url` = `https://domain/gast`): auf dem Gäste-Host antworten nur noch `/gast/…` und die öffentlichen TV-/Live-Pfade, Admin-Login, `/api/*` und `/uploads` sind dort 404
- Buchungsanfrage der Webseite: neue Session-ID vor dem Gast-Login; `/gast/api/me/details` mit eigenem Limit (20/h); iCal-Export-Token als Bytes verglichen (Umlaute gaben 500)
- Telegram: veralteter Zahlungsart-Knopf ohne laufenden Dialog löst keinen Fehler mehr aus
- npm overrides `unzipper` ^0.12.5 (Zip Slip) und `semver` ^7.8.6 (ReDoS); verbleibende `npm audit`-Meldungen nur im `whatsapp-web.js`-Zweig (puppeteer 24, archiver) ohne Eingaben von außen

## [1.75.0] - 2026-12-21

### Hinzugefügt
- Live-Aktualisierung im Admin: `live-events.js` hängt sich an `Statement#run` von better-sqlite3 und meldet jede Schreibänderung (Tabelle bzw. `settings:<key>`, entprellt 400 ms) per Server-Sent Events über `GET /api/events` (Recht `any`, nur Themen, keine Daten; Heartbeat 25 s für Cloudflare). Ausgenommen: `sessions`, `geo_cache`, `wifi_portal_usage`, `wifi_portal_clients`, `notification_log`. Zusätzlich `tvbox_live`, `tvbox_pending`, `tvbox_latest`
- `public/app.js`: `startLiveUpdates()` nach dem Login; die offene Ansicht lädt neu (Kalender, Buchungen, Startseite, Ausgaben, Auslastung, Finanzen, Gutscheine, Nachlass, Chat, Anfragen, Gästeliste, Rechnungsarchiv), Badges werden aktualisiert. Offene Einstellungsseite lädt neu, wenn ihre Themen betroffen sind; ungespeicherte Eingaben (`settingsDirty`) werden nicht überschrieben, dann ein Hinweis

### Behoben
- `GET /api/settings/tvbox` wartete bei jedem Aufruf auf zwei GitHub-Anfragen, die TV-Box-Seite zeigte bis dahin nur „–“. Ergebnis jetzt 10 Min. zwischengespeichert, höchstens 2,5 s Wartezeit, sonst `latestPending` und Nachladen
- Einstellungen öffnen lädt `loadAllSettings()` neu (vorher Stand vom Seitenaufruf)

## [1.74.2] - 2026-12-21

### Behoben
- Rate-Limit: `globalLimiter` (100/min pro IP) zählte jede Anfrage inkl. Skripte, Bilder, Schriften und alle Admin-API-Aufrufe; ein Seitenaufruf des Admins macht 30–40 Anfragen, nach rund einer Minute Klicken kam überall 429 (Seiten halb leer, Einstellungen nicht gespeichert). Der globale Limiter läuft jetzt nach der Session und überspringt angemeldete Benutzer und statische Dateien. `apiLimiter` zählt angemeldete Benutzer pro Benutzer-ID (600/min), ohne Anmeldung weiter 120/min pro IP (`ipKeyGenerator`)
- `renderRevenueChart` bricht ab, wenn Chart.js (CDN) nicht geladen ist, statt die Startseiten-Statistik mit `ReferenceError` abzubrechen

## [1.74.1] - 2026-12-21

### Behoben
- Admin-Anmeldung „passiert nichts“: Toasts lagen mit `z-index: 300` unter der Anmeldeseite (`9999`), jede Fehlermeldung beim Login war unsichtbar. Toasts jetzt darüber, zusätzlich Fehlerfeld `#login-error` im Anmeldeformular. Antworten ohne JSON (Cloudflare-Access-Seite, Proxy-Fehler, 429) und Netzwerkfehler werden lesbar gemeldet. Nach dem Login wird geprüft, ob das Sitzungs-Cookie wirklich ankommt
- Zwischenspeicher: `index.html` wird mit Inhalts-Hash für `app.js`/`styles.css` ausgeliefert (vorher fest `?v=4.2`/`?v=5.5`, alte Dateien aus Browser/Cloudflare liefen gegen neue Seiten). `index.html`, `app.js`, `styles.css`: `Cache-Control: no-cache`; alle `/api/`-Antworten: `no-store, private`, dazu `CDN-Cache-Control`/`Cloudflare-CDN-Cache-Control: no-store`. Der Browser holt `/api/` immer mit `cache: 'no-store'`
- Einstellungen „vergessen“: `saveAllSettings` speichert nur, wenn `loadAllSettings` vollständig durchlief, und bricht ab, wenn die aktuellen Einstellungen nicht gelesen werden können (vorher wurde mit `{}` zusammengeführt bzw. ein leeres Formular gespeichert)
- 401 einer API-Anfrage im angemeldeten Zustand → Hinweis und Neuladen zur Anmeldeseite
- Skripte mit `data-cfasync="false"` (Cloudflare Rocket Loader verzögert/verändert sie nicht), Hinweis auf der Anmeldeseite, wenn `app.js` nicht startet; `POST /` (Formular ohne Skript) leitet auf `/` um statt 404
- „Paperless synchronisieren“ (Nebenkosten) hatte ein Inline-`onclick`, das die CSP blockiert

## [1.74.0] - 2026-12-21

### Hinzugefügt
- Uhrzeit für Türcodes wählbar. Neue Spalte `bookings.door_time` ("HH:MM", deutsche Zeit): die für den Gast gewählte Startzeit des Codes, zugleich die Check-in-Zeit, die der Gast sieht (Meine Buchung, Gästenachricht, Anfahrts-Assistent, Notfall-Öffnen, Buchungsblatt). Leer = Standard
- Telegram: Schritt „Türcode ab“ in `/pin` und `/rechnung` (Standard, 12–20 Uhr per Knopf oder eintippen, z. B. `16:30`); bei vorhandenem Code wird nicht gefragt, über ✏️ Ändern aber änderbar. `/uhrzeit`, Knöpfe „🕒 Uhrzeit ändern“ bei `/codes`, `/anreisen` und in der Meldung zu neuen Buchungen
- Admin: Türcode-Dialog mit Uhrzeit für Beginn und Ende (nur geänderte Zeiten werden geschickt), Uhrzeit bei „Buchung eintragen“ und im Rechnungsformular, Einstellungen → Nuki „Neue Türcodes gelten ab“ (`nuki.fromTime`, Standard 11:00)
- `bot-logic.js`: `parseClock`, `berlinIso`, `berlinParts`, `defaultFromTime`, `changeBookingDoorTime`, `rememberDoorTime`; `syncBookingCode` versteht `fromTime`/`untilTime`, `reuseStayCode` und `createNukiPinDirect` nehmen eine Startzeit

### Geändert
- Türcode-Zeiten werden in Europe/Berlin gerechnet und als UTC an Nuki gegeben (vorher fest `T11:00:00.000Z` = 12 Uhr im Winter). Beim Verschieben des Zeitraums bleibt die Uhrzeit des Codes erhalten statt auf 11 Uhr gesetzt zu werden
- `reconcileBookingCodes` verschiebt keine 15-Uhr-Codes mehr auf 11 Uhr (die Umstellung aus 1.33.1 ist durch)
- `createNukiPin` in `server.js` nutzt `createNukiPinDirect` statt einer eigenen Kopie

## [1.73.0] - 2026-12-20

### Hinzugefügt
- Telegram: „✍️ Gast anschreiben“ (Hauptmenü, `/schreiben`, nach „Namen eintragen“ und bei der Gästenachricht). Schreibt dem Gast einer Buchung direkt, bevorzugt per E-Mail an die Booking.com-Adresse, sonst WhatsApp/SMS (Auswahl per Knopf, wenn mehrere Wege gehen). Fehlt die Adresse, fragt der Bot danach und speichert sie beim Gast bzw. an der Unterhaltung. Auf die Bestätigung antworten schreibt weiter; Antworten des Gastes kommen wie bisher per Telegram (IMAP-Abruf nötig)
- Telegram „Namen eintragen“ fragt danach nach der E-Mail-Adresse (Booking.com-Adresse, überspringbar, bekannte Adresse wird vorgeschlagen)
- `guest-chat.js`: `bookingContact`, `setBookingEmail`, `sendForBooking`, `linkTelegram`; Bot-Recht `gastchat` = Nachrichten bearbeiten

## [1.72.0] - 2026-12-20

### Hinzugefügt
- Apps per APK auf die TV-Box (`tv-apk.js`): Admin → Einstellungen → TV-Box → „App installieren (APK)“ lädt die Datei in 8-MB-Stücken hoch (max. 300 MB, Cloudflare-Grenze 100 MB pro Anfrage), gespeichert unter `tvbox-apk/` (nicht in `uploads/`, also nicht in jeder Datensicherung). Die gekoppelte Box bekommt beim Sync den ältesten offenen Auftrag (`apkInstall`), lädt über `/api/tv-box/apk/:id` (nur mit Box-Schlüssel), prüft SHA-256 und installiert per `PackageInstaller` (als Geräte-Eigentümer still). Stand (`apkJob`: wartet/lädt/installiert/installiert/fehlgeschlagen mit Grund) kommt mit dem nächsten Sync zurück; nach Erfolg wird die Datei gelöscht und die App auf Wunsch als Kachel angehängt (`tvApps.addTile`). Fehlgeschlagene Aufträge: „Nochmal versuchen“ (`tries`)
- Knopf „Aufs Dashboard“ bei installierten APKs ohne Kachel (`POST /api/settings/tvbox/apk/:id/tile`); ob die App auf dem Welcome-Screen ist, wird live aus `tvbox_tiles` angezeigt
- TV-App 1.14 (`ApkInstaller.java`), die Welcome-App selbst wird weiter nur über „Update freigeben“ aktualisiert

- WLAN-Karte über den Drucker der Wohnung: `POST /api/site/wifi/portal/codes/:id/print` legt einen Druckauftrag `kind = 'wifi'` an (`print_jobs.ref_id` = `wifi_portal_codes.id`), die TV-Box holt ihn wie Buchungsblätter als PDF. Ohne Drucker antwortet die Route mit `noPrinter`, der Admin öffnet dann die Browser-Ansicht
- `GET /api/site/wifi/portal/codes/:id/card` (`?print=1` druckt im Browser) mit derselben Karte (`wifi.portalCardHtml`), QR als Inline-SVG

## [1.71.0] - 2026-12-20

### Hinzugefügt
- WLAN-Karte über den Drucker der Wohnung: `POST /api/site/wifi/portal/codes/:id/print` legt einen Druckauftrag `kind = 'wifi'` an (`print_jobs.ref_id` = `wifi_portal_codes.id`), die TV-Box holt ihn wie Buchungsblätter als PDF. Ohne Drucker antwortet die Route mit `noPrinter`, der Admin öffnet dann die Browser-Ansicht
- `GET /api/site/wifi/portal/codes/:id/card` (`?print=1` druckt im Browser) mit derselben Karte (`wifi.portalCardHtml`), QR als Inline-SVG

## [1.70.0] - 2026-12-20

### Hinzugefügt
- WLAN „immer eingeschaltet“: `POST /api/site/wifi/portal/power` mit `mode: 'always'` setzt eine dauerhafte Übersteuerung (`portal_power: { state: 'on', forever: true }`, `powerState().reason = 'pinned'`), aufgehoben mit „Automatik“. Knopf im Admin (Webseite → WLAN) und in Telegram `/wlan` (`wl:pw:always` / `wl:pw:auto`)
- Zugang für Privatgäste: `wifi_portal_codes` bekommt `valid_from` und `privat`. `createExtraCode({ checkin, checkout, note })` gilt wie eine Buchung (Anreisetag 00:00 bis Check-out + Nachlauf), schaltet das WLAN bei Leerstand-Automatik ein und begrüßt mit dem Vornamen. Vor der Anreise lehnt die Anmeldeseite den Code mit „gilt ab dem Anreisetag“ ab
- Admin: `POST /api/site/wifi/portal/codes` (Name + Anreise/Abreise oder `hours`), `DELETE /api/site/wifi/portal/codes/:id`; Liste mit „Text kopieren“, „Karte drucken“ (QR + Code) und „Löschen“. Telegram `/wlan` zeigt bei künftigen Zugängen „ab …“

## [1.69.0] - 2026-12-14

### Hinzugefügt
- Hinweise an den Gast auf dem Fernseher (`tv-notices.js`): per Telegram `/tv Text` (auch `/tv 3d …`, `/tv 6h …`, `/tv heute …`, `/tv bis 20.12. …`, `/tv aus`, ohne Text mit Eingabe-Dialog; Menü-Knopf „📺 Hinweis aufs TV“; Recht Gast-Nachrichten: Bearbeiten) oder Admin → Einstellungen → TV-Box → „Hinweise an den Gast“ (`GET/POST/DELETE /api/settings/tv-notices`). Ohne Angabe sichtbar bis morgen 23:59 Uhr, höchstens 3 gleichzeitig, gespeichert in `tv_notices` (serverseitig)
- Ein Hinweis gilt nur für die Buchung, die beim Senden auf dem TV ist (ohne Gast: für den nächsten). `/api/welcome` liefert `notices`, zusätzlich fragt der Welcome-Screen jede Minute `GET /api/tv-box/notices` ab (nur gekoppelte Box oder Admin)
- `welcome.html`: neuer Hinweis erscheint einmal als Fenster mit „OK, verstanden“, danach als Leiste unter der Uhr bis zum Ablauf. „OK“ ruft `POST /api/tv-box/notices/:id/read` auf und meldet „👀 TV-Hinweis gelesen“ an den Telegram-Chat, der ihn geschickt hat (Admin-Vorschau zählt nicht)
- Optional übersetzt in die Sprache des Gastes (EN/NL/PL) mit dem Claude-Schlüssel der Beleg-KI (Haiku); ohne KI erscheint der Text wie geschrieben

## [1.67.0] - 2026-12-13

### Hinzugefügt
- Eigene App-Kacheln auf dem TV-Welcome-Screen (`tv-apps.js`): die gekoppelte Box schickt bei `/api/tv-box/sync` ihre startbaren Apps (Paketname, Name, Symbol als 96-px-PNG, Kennzeichen TV-Launcher) mit, aber nur wenn sich ihr Prüfwert `appsHash` von dem auf dem Server unterscheidet (`tvbox_apps`, serverseitig). Admin → Einstellungen → TV-Box → „Apps auf dem Welcome-Screen“: bis zu 6 Apps auswählen, Name ändern, Reihenfolge (`GET/PUT /api/settings/tvbox/apps`, Bereich Einstellungen, `tvbox_tiles`). `/api/welcome` liefert `apps`; Symbole über `/api/tv-box/app-icon?pkg=` (nur gekoppelte Box oder Admin). Nicht mehr installierte Apps werden auf dem Fernseher ausgeblendet
- `welcome.html`: Kacheln mit App-Symbol neben „Fernsehen schauen“ / „Vor-Ort-Informationen“; Spaltenzahl passt sich an, ab 5 Kacheln Symbol über dem Namen, ab 7 ohne Überschrift
- TV-App 1.13 (`InstalledApps.java`): sammelt die Apps (Leanback + Launcher), schickt die Liste nur bei Änderung; der Offline-Welcome-Screen zeigt die gewählten Kacheln mit dem Symbol von der Box. Gestartet wird über den bestehenden `intent://`-Weg, der die App im Kiosk-Modus freigibt

## [1.65.0] - 2026-12-07

### Hinzugefügt
- Einstellungen → E-Mail (SMTP): „Test-Mail senden“ an eine frei wählbare Adresse. Neuer Endpunkt `POST /api/settings/smtp/test` (Bereich Einstellungen): prüft erst Verbindung + Anmeldung (`verify`), sendet dann eine echte Mail und zeigt die Antwort des Servers. Getestet wird das Formular, auch vor dem Speichern; die Passwort-Maske gilt nur bei unverändertem Host/Benutzer (`formSecret`). Fehler werden verständlich erklärt (Anmeldung, Host, Port/Verschlüsselung, Zertifikat, Empfänger abgelehnt)

### Behoben
- Port 465 (SSL/TLS) beim Rechnungsversand (`/api/send-email`) funktionierte nicht, weil `secure` nie gesetzt wurde; jetzt wie im Gäste-Chat `secure: port === 465` (gemeinsame `smtpTransport`)
- „Absender Name“ ohne @ wurde beim Rechnungsversand und auf der Gäste-Webseite als Absenderadresse benutzt; jetzt „Name <Benutzer>“

## [1.64.2] - 2026-12-07

### Sicherheit
- `puppeteer` 24 → 26 für die eigenen PDFs (behebt die Lücken in `@puppeteer/browsers`, `get-uri`, `basic-ftp`, `proxy-agent`, `chromium-bidi`/`zod` dieses Zweigs). Laden über `puppeteer-load.js`: Puppeteer 26 ist ESM und braucht Node.js ≥ 22.12 für `require()`; sonst Rückfall auf das Puppeteer 24 von `whatsapp-web.js`, die App startet weiter
- `node-telegram-bot-api` bleibt bei 0.67 (2.x ist eine Neuentwicklung ohne Kompatibilität); per `overrides` nutzt es `@cypress/request` 4 statt 3, und `request` (Peer von `request-promise-core`, nie geladen) wird durch `@cypress/request` ersetzt. Damit fallen `request`, `form-data` 2.x, `uuid`, `qs`, `tough-cookie` 2.x weg. Getestet: Polling, `sendMessage`, `sendDocument` (Pfad + Stream), `downloadFile`, `editMessageReplyMarkup` gegen eine nachgebaute Bot-API
- `basic-ftp` per `overrides` auf 6.2.6
- Rest (12 Meldungen): nur im Zweig von `whatsapp-web.js`, das `puppeteer` 24.38.0 fest vorgibt (und `browser.isConnected()` nutzt, das es in 26 nicht mehr gibt): `extract-zip` (nur beim Browser-Download), `zod` 3 in `chromium-bidi`/`@anthropic-ai/sdk`, `glob`/`minimatch` in `archiver` (nur `RemoteAuth`, die App nutzt `LocalAuth`)

## [1.64.1] - 2026-12-07

### Sicherheit
- Gäste-WLAN (`wifi-portal.js`): `/api/wlan/hello` und `/api/wlan/login` nehmen nur noch fas-Daten mit dem Gateway-Namen des eigenen Routers an (`portal.gateway`, zufällig). Vorher ließen sich mit erfundenen fas-Strings und ständig neuen MAC-Adressen Zugangscodes aus dem Internet durchprobieren (die Sperre zählte pro MAC und pro selbst gewähltem Gateway-Namen)
- Gespeicherte Geheimnisse an geänderte Ziele: die Maske `••••••••` steht nur noch für das gespeicherte Passwort, solange Adresse/Benutzer gleich bleiben. Betrifft FRITZ!Box (`wifi.js`, Speichern + Test; Bereich „Webseite“, also auch Manager), SMTP und Paperless (`/api/settings`, Paperless-Test), SMS-Gateway und IMAP (`guest-chat.js`). Sonst 400 „bitte neu eintragen“
- 2FA: wird auch verlangt, wenn WhatsApp nicht verbunden ist (Code per Telegram, `users.telegram_id`). Ohne Zustellweg nur aus dem Heimnetz ohne Code (`isHomeNetworkRequest`: private IP, keine `CF-*`-Header), sonst 503
- `GET /api/settings`: `receipts` (Claude-API-Schlüssel), `printer`, `emergency_card`, `arrival_guide`, `tv_guest`, `towel_requests`, `site_live`, `site_video`, `tvbox_remote` sind serverseitig (eigene Endpunkte), weder gesendet noch per `PUT /api/settings` überschreibbar
- `tg_ids`, `wa_phones`, `twofactor_enabled` per `PUT /api/settings` und `POST /api/settings/telegram/approve` nur mit vollen Rechten (sonst wäre „Einstellungen bearbeiten“ ein Weg zu allen Bereichen über den Bot). Neue Regel-Art `'full'` in `permissions.js`
- `/api/migrate` nur mit vollen Rechten und überschreibt keine vorhandenen Rechnungen mehr
- Paperless: TLS-Zertifikat wird geprüft (vorher `rejectUnauthorized: false`); hochgeladenes Zertifikat gilt als zusätzliche CA bzw. genau dieses selbst signierte Zertifikat; Notausgang `PAPERLESS_TLS_INSECURE=1`
- Notfallkarte: Tür-QR (enthält den Notfall-Schlüssel) nur für Benutzer mit Recht „Türcodes & Notfall-Öffnen“
- Benutzer-Schnittstelle (`provision.js`): Passwörter aller Konten mit vollen Rechten (nicht nur Inhaber) nur mit `PROVISION_OWNER_PASSWORD=1`
- `ADMIN_PASSWORD` in der `.env` wird ignoriert, wenn es ein Beispielwert oder kürzer als 10 Zeichen ist (setzte sonst bei jedem Start das Admin-Passwort zurück)
- HSTS (180 Tage, ohne Subdomains), Gast-Abmeldung erzeugt eine neue Sitzung, Passwörter höchstens 72 Byte (bcrypt) und keine Trivial-Passwörter
- `npm audit fix` ohne Major-Updates (cross-spawn 7.1.2, whatsapp-web.js 1.34.8)
## [1.64.0] - 2026-12-06

### Neu
- Logo „Haus-Monogramm“ (Haus-Umriss mit Schornstein und „B“, Wortmarke „Beckhome“ in Instrument Serif, „FERIENWOHNUNG“ in Hanken Grotesk, Rost #8a4b2a / Tinte #1f1c18). Quellen in `tools/brand/` (`build.py` schreibt die SVGs mit Schrift als Pfad, `raster.js` die PNG-Icons)
- Rechnung: `public/icons/logo.svg` oben links statt Logo-Text (Admin-Vorschau, Druck und `invoice-template.js`/PDF als Data-URI). Neue Template-Option `useBrandLogo` (Standard an, Häkchen „Beckhome-Logo verwenden“), ein hochgeladenes Bild-Logo hat Vorrang
- Admin: Logo auf der Anmeldeseite (hell/dunkel), Zeichen + Wortmarke in der Seitenleiste (eingeklappt nur das Zeichen), Favicon (`favicon.svg`, `favicon-32.png`), neue App-Icons `icon-192/512`, `apple-touch-icon`, `badge-96`
- Gäste-Webseite, Meine Buchung, Notfall-Öffnen, Gäste-WLAN: Zeichen vor dem Namen in der Kopfzeile (über dem Titelbild einfarbig), Fußzeile mit Zeichen, `guest-site/favicon.svg` + `apple-touch-icon.png`; TV-Welcome: Zeichen vor dem Namen

## [1.63.0] - 2026-12-06

### Neu
- Notfallkarte zum Ausdrucken (`emergency-card.js`, Webseite → Einrichtung): A4-Blatt für die Wohnung, eine Seite pro gewählter Sprache (DE/EN/NL/PL), Druckansicht `/api/notfallkarte/druck` (`?lang=xx` für eine Sprache)
- Inhalt: Adresse der Wohnung für den Notruf (leer = Adresse der Webseite), 112/110, Ärztlicher Bereitschaftsdienst 116 117, Apotheken-Notdienst (22 8 33 mobil, 0800 00 22 8 33 Festnetz), Gastgeber (leer = Vermieter-Daten), Arzt, Apotheke, weitere Nummern, „Gut zu wissen“, fünf W-Fragen
- QR-Codes: WLAN (Name + Kennwort, nur wenn das Kennwort nicht pro Buchung wechselt; beim Anmeldeportal Hinweis auf den Zugangscode), Notfall-Öffnen (nur wenn eingeschaltet), „Meine Buchung“
- Einstellung `emergency_card`; Rechte: Bereich „Webseite“; `wifi.cardView()` liefert die WLAN-Daten für die Karte

## [1.62.1] - 2026-12-06

### Behoben
- Rechnungsnummern sind eindeutig: `db.saveInvoice` hat bisher per Rechnungsnummer „upgesertet“, eine neue Rechnung mit einer vergebenen Nummer hat also die alte (eines anderen Gastes) überschrieben. Jetzt: neue Rechnung mit vergebener Nummer → `409` mit nächster freier Nummer; Bearbeiten nur per Datenbank-ID (`invoiceId` aus dem Formular), Nummer darf dabei nur auf eine freie geändert werden. Vergleich getrimmt und ohne Groß-/Kleinschreibung, alles in einer Transaktion
- Telegram, WhatsApp und Gast-Rechnung (`autoNumber`): ist die Nummer beim Speichern vergeben, wird sie durch die nächste freie ersetzt, bevor das PDF entsteht
- `getNextInvoiceNumber` zählt numerisch (nach `2026-999` kommt `2026-1000`) und überspringt belegte Nummern
- Admin-Formular: neue Rechnung/Entwurf gleicht die Nummer mit dem Server ab (`GET /api/invoices/number-check`), Hinweis unter dem Feld bei vergebener Nummer, Prüfung vor Drucken/E-Mail/Paperless
- Ältere Entwürfe ohne `invoiceId`: gleiche Nummer gilt nur als dieselbe Rechnung, wenn Buchung oder Gast + Aufenthalt übereinstimmen

## [1.62.0] - 2026-12-02

### Neu
- Zentrale Benutzerverwaltung (`provision.js`): kleine interne Schnittstelle auf einem eigenen Port, über die das NAS-Rechte-Panel (`benutzer-zentral.sh`) Konten anlegt und Passwörter angleicht. Wer im Panel angelegt wird oder dort bzw. unter `/mein` sein Passwort ändert, meldet sich mit demselben Namen und Passwort auch in der Ferienwohnungs-App an
- Nur aktiv mit `PROVISION_LISTEN`, `PROVISION_ALLOW` und `PROVISION_TOKEN_SHA256` in der `.env`; lauscht nie auf allen Adressen, nimmt nur die eingetragenen Absender-IPs an (direkte Verbindung, Anfragen mit `CF-*`/`X-Forwarded-For`/`Forwarded` werden abgewiesen), Schlüssel als SHA-256 gespeichert, nach 10 Fehlversuchen 10 Minuten Sperre
- Kann: Benutzer auflisten (ohne Passwörter), Konto mit der Rolle aus `PROVISION_DEFAULT_ROLE` anlegen (Standard „Reinigung“, `custom` = keine Rechte), Passwort setzen (Groß-/Kleinschreibung des Namens egal). Kann nicht: löschen, Rollen ändern, Inhaber/Admin anlegen; das Passwort des Inhabers nur mit `PROVISION_OWNER_PASSWORD=1`

## [1.61.2] - 2026-12-02

### Behoben
- Gäste-WLAN (`guest-site/wlan.js`): „Weiter ins Internet“ führte zur Prüfadresse des Handys (`originurl`, z. B. `captive.apple.com/hotspot-detect.html`) und zeigte eine weiße Seite „Success“. Bekannte Prüfadressen (Apple, Android `generate_204`, Windows, Firefox, Linux, Huawei/Xiaomi) werden jetzt erkannt; der Knopf öffnet dann `https://www.google.com/`, eine echte Zielseite (Laptop-Browser) bleibt erhalten
- Nach erfolgreicher Anmeldung wird die Startseite als echte Seite neu geladen (`wlan?status=1`, Anzeige-Daten über `sessionStorage`): iOS und Android prüfen die Verbindung nach jedem Seitenaufruf im Anmeldefenster selbst, iOS zeigt dann „Fertig“, Android erkennt das Internet ohne die Testseite
- Hinweistext unter den Knöpfen angepasst (DE/EN/NL/PL)

## [1.61.1] - 2026-12-01

### Behoben
- Server-Wächter: prüft die App jetzt auf der Adresse aus `LISTEN_HOST` (z. B. Container-IP im Proxmox-LXC) statt fest auf `127.0.0.1`. Seit dem Umzug lauscht die App nur auf der Container-IP, deshalb kam dauerhaft der Fehlalarm „App nicht erreichbar, Verbindung abgelehnt (App läuft nicht)“. `0.0.0.0`, `::` und `localhost` werden weiter über `127.0.0.1` geprüft, `WATCHDOG_LOCAL_URL` überschreibt wie bisher.

## [1.61.0] - 2026-11-26

### Neu
- Automatische Datensicherung (`backup.js`): täglich zur eingestellten Uhrzeit ein konsistenter SQLite-Schnappschuss plus `.env`, `users.json`, `uploads/` (optional `.wwebjs_auth/`) als tar.gz, verschlüsselt mit AES-256-CBC/PBKDF2 im `openssl enc`-Format, mit `MANIFEST.json` (SHA-256 je Datei)
- Ziele: lokal `backups/` (Rotation), S3-kompatibel (Cloudflare R2, Backblaze, Hetzner; eigene SigV4-Signatur ohne neue Abhängigkeit), WebDAV (Nextcloud, Hetzner Storage Box), Telegram-Datei; alte externe Sicherungen werden nach Anzahl gelöscht
- Admin: Einstellungen → Datensicherung (nur Inhaber/Admin) mit Status, Verbindungstest, „Jetzt sichern“ und Download; Hinweis im Dashboard bei ausgeschalteter, fehlgeschlagener oder veralteter Sicherung; Fehlermeldung über alle Benachrichtigungswege
- `backup-restore.js`: entschlüsselt, prüft Prüfsummen und spielt mit `--apply` zurück (alte Daten nach `pre-restore-*/`); Anleitung in `BACKUP.md`

## [1.60.0] - 2026-11-26

### Neu
- Server-Wächter `watchdog.js` als eigener PM2-Prozess `beckhome-watchdog` (unabhängig von der App). Prüft jede Minute und meldet direkt über die Telegram-Bot-API an die Benachrichtigungs-IDs:
  - App antwortet nicht auf `http://127.0.0.1:<PORT>/api/health` (3 Fehlversuche in Folge)
  - Domain aus der „Öffentlichen Adresse“ über Cloudflare/Tunnel nicht erreichbar (5 Fehlversuche, mit Zustand des `cloudflared`-Dienstes)
  - Festplatte unter 10 % oder 2 GB frei
  - Server neu gestartet (mit letztem Lebenszeichen davor)
  - Wiederherstellung wird gemeldet, Erinnerung alle 6 Stunden, nicht zugestellte Meldungen werden nachgeschickt
- Optional `WATCHDOG_HEARTBEAT_URL` in der `.env` (z. B. healthchecks.io): Dead-Man-Switch für einen Totalausfall des Servers
- App-seitig (`server-watch.js`): Warnung, wenn der Wächter länger als 10 Minuten nicht geprüft hat; Telegram-Befehl `/server` (Recht „Einstellungen ansehen“); Übersicht unter Einstellungen → Telegram Bot; `watchdog` in `/api/status`
- `update.sh`, `setup.sh` und das Update im Admin starten bzw. aktualisieren den Wächter; läuft die App unter PM2 ohne Wächter, startet sie ihn einmal selbst (`WATCHDOG_AUTOSTART=0` schaltet das ab)
- `node watchdog.js --test` zeigt das Prüfergebnis und schickt eine Testnachricht

### Geändert
- `/api/health` prüft die Datenbank mit, wird nicht mehr auf die Gäste-Webseite umgeleitet (auch auf der Domain erreichbar) und ist nicht cachebar

## [1.59.1] - 2026-11-26

### Behoben
- `geo-check.js`: Fehler bei Nominatim (403/429/Zeitüberschreitung) brachen den ganzen Abgleich ab → jetzt Ersatz über Photon (photon.komoot.io), Nominatim wird nach einem Fehler 10 Minuten übersprungen; Gesamtbudget 12 s statt 15-s-Race mit bis zu 5 Anfragen à 6 s
- Fehlermeldung im Bot nennt den Grund (`reasonOf`), Log `[Geo]` mit Statuscode und Antwortanfang

## [1.59.0] - 2026-11-25

### Neu
- Belege per Telegram: Foto oder PDF an den Bot schicken (`tg-receipts.js`). Texterkennung auf dem Server (`receipt-scan.js`: tesseract für Fotos, `pdf-parse` für PDFs, eingescannte PDFs als Bild der ersten Seite) erkennt Händler, Datum, Endbetrag, MwSt, Zahlart, Beleg-Nr. und Kategorie; Rückfrage mit Knöpfen (Speichern, Betrag/Datum/Händler/Kategorie/Beschreibung ändern, Paperless an/aus, Verwerfen). Fotos ohne Bildunterschrift werden automatisch als Beleg oder Anschrift-Screenshot erkannt (`looksLikeReceipt`), Bildunterschrift „Beleg“ erzwingt Beleg. `/beleg` (auch `/beleg 12,50 REWE Putzmittel` ohne Foto), `/ausgaben` (Monat, Jahr, Kategorien, letzte Belege), Hauptmenü-Knöpfe. Bot-Recht `beleg` = Finanzen bearbeiten
- Optional KI-Erkennung über die Claude API (`@anthropic-ai/sdk`, strukturierte Ausgabe als JSON-Schema, Modell wählbar, Standard `claude-opus-5-5`, Server-Fallback bei Ablehnung). Fällt die KI aus, wird die Texterkennung benutzt
- Ausgaben-Tabelle erweitert (Migration in `receipts.js`): Händler, MwSt-Satz, Vorsteuer, Zahlart, Beleg-Nr., Belegdatei (`uploads/receipts/`, nur über `/api/expenses/:id/receipt`), erkannter Text, Paperless-Status
- Paperless-ngx: Beleg hochladen mit Titel, Datum, Korrespondent = Händler, Dokumenttyp, Tags (Namen, fehlende werden angelegt), Kategorie als Tag, Betrag ins Benutzerfeld (monetary/float/string); Aufgabe wird abgefragt bis zur Dokument-ID, Duplikate werden verknüpft. Übernahme aus Paperless (Tag als Name oder ID, alle Seiten, Betrag aus Benutzerfeld oder OCR-Text, Korrespondent als Händler), optional stündlich automatisch mit Meldung
- Admin „Ausgaben“ neu: Kennzahlen, Filter Jahr/Kategorie/Suche, Beleg-Chips (Foto/PDF, Paperless ✓/⚠/→), Dialog „Neue Ausgabe“ mit Datei-Upload und sofortiger Erkennung, Drag & Drop, Bearbeiten, Handy-Ansicht, Dunkelmodus
- Einstellungen → „Belege & KI-Erkennung“ (`/api/receipts/settings`, Recht Einstellungen; API-Schlüssel wird nie zurückgegeben), KI-Test, Paperless-Prüfung
- Finanz-Auswertung: Blatt „Ausgaben“ mit Händler, Beleg-Nr., Zahlart, MwSt-Satz, Vorsteuer, Beleg; Übersicht mit „darin Vorsteuer“; neuer Export „Alle Belege als ZIP“ (`/api/finance/receipts.zip`, Dateien `Datum_Händler_Betrag`, mit CSV)

## [1.58.0] - 2026-11-24

### Neu
- TV-Box Fernwartung (`tv-remote.js`): ws-scrcpy (Live-Bild + Steuerung) über einen ADB-Tunnel, den die Box selbst aufbaut. TV-App 1.12 (`AdbTunnel.java`, OkHttp) öffnet bei `remote.adbTunnel` aus `/api/tv-box/sync` eine WebSocket-Verbindung zu `/api/tv-box/adb-tunnel` (Header `x-tvbox-auth`) und leitet sie an `127.0.0.1:5555` der Box weiter; der Server bietet sie als `127.0.0.1:15555` an (`TV_ADB_PORT`) und führt `adb connect` aus
- ws-scrcpy läuft als PM2-Prozess `ws-scrcpy` nur auf `127.0.0.1:8000` (`WS_SCRCPY_URL`) und ist nur über den Admin erreichbar: `/tv-fernwartung/` (HTTP) und WebSockets `/?action=…`, beide mit Admin-Sitzung, Recht „Einstellungen: Bearbeiten“, gleicher Origin, nicht auf dem Gast-Host
- `GET/PUT /api/settings/tvbox/remote`, `POST /api/settings/tvbox/remote/reconnect`; Sync meldet `adbLocal`
- `tools/tv-fernwartung.sh`: installiert adb, baut ws-scrcpy v0.8.1 (auf 127.0.0.1 gepatcht) nach `/opt/ws-scrcpy`, PM2 als App-Benutzer, Prüfung (`status`)
- `TV-Box-Fernwartung.bat` (neu) und optionaler Schritt in `TV-Box-einrichten.bat`: `setprop persist.adb.tcp.port 5555` (falls erlaubt) + `adb tcpip 5555`
- Abhängigkeit `ws`

## [1.57.0] - 2026-11-23

### Neu
- Admin: Dunkelmodus mit Umschalter Hell / Dunkel / Automatisch oben rechts (`<html data-theme>`, Skript im `<head>` gegen Aufblitzen). Wahl je Benutzer in `users.theme` (Migration), `PUT /api/me/theme`, `/api/me` liefert `theme`; das Gerät merkt sich die letzte Wahl in `localStorage.adminTheme`
- `styles.css`: feste Hellfarben im App-Look durch Variablen ersetzt (hell unverändert), Block „DUNKELMODUS“ nur `@media screen`; Diagramme lesen `--chart-*`, Leaflet-Kacheln werden abgedunkelt

## [1.56.0] - 2026-11-23

### Neu
- WLAN-Startseite nach der Anmeldung (`guest-site/wlan.js`, `wifi-portal.js`): Wetterkarte mit 3-Tage-Vorschau (aus `api/live`), „Tipp des Tages“ (`tipOfDay`: Ausflugstipps `site.tips` täglich rotierend, versetzt um die Buchungs-ID; Fallback Abschnitt der Gästemappe), Handtuch-Karte, Abreise-Karte am Abreisetag (Hinweise aus `tv_guest`), danach „Jetzt geöffnet?“ und Veranstaltungen
- `POST /gast/api/wlan/towels` (JSON, 5/min): Buchung aus der WLAN-Sitzung oder „Meine Buchung“, ruft `tvGuest.requestTowels(…, { source: 'wlan' })` (gleiche 30-Minuten-Sperre wie der TV). Vorschau sendet nichts. Kein Handtuch-Knopf am Abreisetag
- Die Anmeldung wird in der Sitzung gemerkt (`req.session.wlan`), `POST /gast/api/wlan/home` und `hello` mit `status` liefern die Startseite erneut
- Admin: Handtuch-Anfragen von der WLAN-Seite sind im Protokoll markiert
- Gastgeber- und Zusatz-Codes bekommen ebenfalls `welcome` (Wetter, Tipp, Kontakt)

## [1.55.1] - 2026-11-23

### Behoben
- `setup.sh`: Startprüfung von openNDS wartet bis zu 90 s (alle 5 s `ndsctl status`) statt fest 12 s. `/etc/beckhome-wlan.conf` wird vor Schritt 6 geschrieben, damit das Selbst-Update auch dann eingerichtet ist

## [1.55.0] - 2026-11-23

### Neu
- TV-Welcome-Screen am Abreisetag (`tv-guest.js`, `public/welcome.html`): „Danke, <Name>!“, Check-out-Zeit, Abschiedstext und eine Liste mit Hinweisen zum Check-out, in der Sprache des Gastes. Die vorgegebenen Hinweise sind in `guest-site/i18n.js` übersetzt, eigene erscheinen wie eingegeben. Einstellbar unter Einstellungen → TV-Box → „Abreisetag & Handtücher“ (Setting `tv_guest`)
- Am Wechseltag zeigt der Fernseher den abreisenden Gast bis 30 Minuten nach der Check-out-Zeit (ohne Zeit bis 12:30), danach den neuen Gast (`tvGuest.pickCurrent`). Vorher stand der neue Gast schon morgens auf dem Bildschirm
- Knopf „Neue Handtücher“ dezent rechts unten auf dem TV, nur während eines Aufenthalts. Rückfrage mit Fokus auf „Abbrechen“, danach `POST /api/tv-box/towels` (nur gekoppelte Box oder Admin-Vorschau, JSON) → Nachricht an alle Empfänger (Telegram, WhatsApp, Push, Typ `towels`) mit Gast und Aufenthalt. Höchstens eine Nachricht pro Buchung alle 30 Minuten, der Gast sieht eine Bestätigung. Die letzten Anfragen stehen im Admin (Setting `towel_requests`)

## [1.54.0] - 2026-11-22

### Neu
- `site-video.js`: Hintergrund-Video der Wohnung. Upload in 8-MB-Stücken (`/api/site/video/start|chunk|finish`, bis 2 GB, Cloudflare-Limit 100 MB pro Anfrage), ffmpeg erzeugt Master (1280 px, ohne Ton, max. 60 s), unscharfe Fassung (960 px, `gblur` eingerechnet) und Standbild; neue Unschärfe wird aus dem Master gerechnet. Ohne ffmpeg: MP4/WebM bis 60 MB unverändert, Unschärfe per CSS. Einstellungen in `site_video` (Startseite, Meine Buchung, TV, Handys)
- Öffentlich unter `/hintergrund-video/<datei>` (vor der Gäste-Domain-Umleitung, Range-Anfragen, nur aktuelle Dateien), Skript `guest-site/bg-video.js` (auch `/bg-video.js` für den TV): lädt erst bei Sichtbarkeit, pausiert außerhalb des Bildschirms, kein Video bei reduzierter Bewegung/Datensparmodus/2G/3G
- `/gast/api/info` liefert `video.site`/`video.account`, `/api/welcome` liefert `video`; TV-Welcome mit abgedunkeltem Video-Hintergrund
- TV-App 1.11: `setMediaPlaybackRequiresUserGesture(false)`
- `setup.sh` installiert ffmpeg, `update.sh` weist darauf hin, wenn es fehlt

## [1.53.0] - 2026-11-22

### Neu
- Selbst-Update des Routers: `setup.sh` trägt `SETUPURL`/`SETUPVER` (Hash ohne Zeitstempel) ein und schreibt `/etc/beckhome-wlan.conf`. `beckhome-wlan-sync` meldet `ver=`, der Server antwortet `setup=<version>` (und `now=1` nach „Jetzt aktualisieren“). Bei Abweichung lädt der Router das Skript und führt es aus, 3–5 Uhr Ortszeit, ohne angemeldete Gäste oder sofort auf Wunsch, je Version höchstens ein Versuch pro Tag. Admin zeigt den Stand (`update` in adminState, `POST /api/site/wifi/portal/update`)

## [1.51.0] - 2026-11-22

### Neu
- Telegram `/wlan [Dauer] [Notiz]` und Menü-Knopf „📶 WLAN-Codes“: zusätzliche 6-stellige Zugangscodes (Tabelle `wifi_portal_codes`, Geräte mit `kind = 'code'` und `code_id`), gültig ab sofort, gleiches Geräte-Limit wie eine Buchung. Löschen meldet die Geräte ab. Recht: Webseite bearbeiten
- Buchungsblatt (`print-jobs.js`): WLAN, WLAN-Kennwort und WLAN-Code über `wifi.printView()`

### Behoben
- „Vergessen“ im Admin meldet das Gerät auch am Router ab: Die Antwort auf die Router-Meldung alle 2 Minuten enthält `kick=<mac>,…`, `beckhome-wlan-sync` führt `ndsctl deauth` aus. Bestehende Router brauchen den Einrichtungsbefehl noch einmal

## [1.50.6] - 2026-11-22

### Behoben
- `setup.sh` (`wifi-portal.js`): openNDS `authenticated_users` nur noch `allow all`. openNDS 10.3.1 mit nftables (OpenWrt 25.12) legt `block to 10.0.0.0/8` usw. ohne Adress-Bedingung an, die Kette `ndsAUT` verwirft dadurch jedes Paket freigeschalteter Geräte. Private Netze sperrt weiterhin die fw4-Regel `gaeste_privat`

## [1.50.5] - 2026-11-22

### Behoben
- Begrüßungsseite (`guest-site/wlan.js`): Knopf „Weiter ins Internet“ führt zur `originurl` aus dem openNDS-`fas` (z. B. `http://captive.apple.com/hotspot-detect.html`, Rückfall genau diese). Erst dieser Seitenaufruf lässt das Captive-Network-Fenster von iOS die Freischaltung erkennen („Fertig“, WLAN-Symbol)

## [1.50.4] - 2026-11-22

### Behoben
- Globaler Rate-Limiter (100/min pro IP) überspringt `/wlan` und `/wlan.`: openNDS-authmon pollt etwa sekündlich (`wget_request` → `GET faspath?auth_get=…`) von der gemeinsamen Hausadresse und bekam 429 (`failed with status 8`), dadurch keine Freischaltungen und kein Router-Kontakt. Die Anfragen sind per Gateway-Hash bzw. HMAC geprüft
- Anmeldeseite: Hinweis unter der Begrüßung, dass das Captive-Portal-Fenster (iOS „Fertig“, Android zurück) von Hand geschlossen wird
- Ursache von „status 8“ am echten Router war Cloudflare (403 für die openNDS-Kennung mit Anführungszeichen); behoben per Cloudflare-Einstellung, nicht im Code

## [1.50.3] - 2026-11-22

### Behoben
- `/wlan` und `/wlan.` lesen jetzt auch `application/x-www-form-urlencoded` und `text/plain` (openNDS-authmon und libopennds posten so). Vorher gab es ohne JSON-Body ein 404, openNDS loggte `failed with status 8` und kein Router-Kontakt kam an. Ohne Parameter antworten die Pfade nie mit einem Fehler

## [1.50.2] - 2026-11-20

### Geändert
- Admin Webseite → WLAN: Kurzanleitung für den Router auf den GL.iNet GL-A1300 (Slate Plus, ipq40xx) umgestellt, Flashen per GL.iNet-Menü (Local Upgrade, sysupgrade) statt Cudy-Übergangs-Firmware. Der Cudy WR3000 V2 (HiSilicon) hat kein OpenWrt

### Behoben
- `GET /wlan.` antwortet jetzt mit 200: openNDS 10.3.1 prüft beim Start die FAS-Erreichbarkeit mit `faspath` plus Punkt und meldete sonst `uclient-fetch … failed with status 8`
- Anmeldeseite (`guest-site/wlan.js`): Eingabe auf 6 Ziffern gekürzt, der 8-stellige Gastgeber-Code war so nicht nutzbar. Jetzt 6 oder 8 Ziffern, engere Schrift ab der 7. Ziffer

## [1.50.1] - 2026-11-18

### Behoben
- Admin „Rechnung erstellen“ an einer Buchung (`invoiceFromBooking`): setzte nur Felder mit Wert, die Anschrift gar nicht. Anschrift, E-Mail, Türcode und Gutschein der vorherigen Rechnung (Entwurf im Formular) blieben stehen. Jetzt `GET /api/invoices/prefill/:bookingId` (Gast der Buchung, Meldeschein als Rückfall), alle Gastfelder werden ersetzt, `bookingId`/`guestId` reisen mit der Rechnung
- Speichern (`POST /api/invoices`, Telegram-Rechnung aus Buchung): `address-check.bindInvoiceGuest()` bindet die Rechnung an den Gast der Buchung (Platzhalter → `applyGuestName`) und aktualisiert nur dessen Anschrift
- `db.findOrCreateGuest`: überschreibt keine gespeicherte Anschrift mehr (füllt nur leere); E-Mail-Treffer zählt nur bei passendem Namen
- Bereits vergebene Rechnungsnummer wird beim Erstellen aus einer Buchung durch die nächste freie ersetzt (höhere aus lokalem Zähler und Server)
- Meldeschein und Gast-Rechnung: vom Gast bestätigte Anschrift ersetzt die gespeicherte
- Gäste-Dialog: Adresse als `textarea`

### Neu
- `address-check.js` + Dialog „Anschriften prüfen“ (Hinweis unter Start/Kalender): Rechnungen mit derselben Anschrift wie eine frühere Rechnung einer anderen Person oder abweichend vom Meldeschein; Gäste mit fremder Anschrift. `POST /api/invoices/:id/address` (alter Wert bleibt in `addressCorrections`), `POST /api/guests/:id/address`, `POST /api/invoices/address-check/ack`

## [1.49.0] - 2026-11-17

### Neu
- `geo-check.js`: Abgleich der erkannten Anschrift mit OpenStreetMap Nominatim (strukturierte Suche mit Rückfallstufen, 1 Anfrage/s, Cache im Speicher, 15 s Zeitlimit). Ergänzt leere PLZ/Ort und korrigiert die Schreibweise des Orts; Widersprüche nur als Vorschlag (`ageo:map`), `ageo:off`/`ageo:on` schaltet zwischen erkannt und abgeglichen
- `address-parser`: Land wird vor der Zuordnung gesucht (egal wo es steht); ohne PLZ ist das letzte namensartige Feld nach der Straße der Ort


### Behoben
- `address-parser`: Anzahl-Angaben („Erwachsener 1“, „2 Adults“) fallen weg; Beschriftungen ohne Doppelpunkt mitten im Text („Bevorzugte Sprache“, „Land/Region“) samt Wert; „37 Slowakei“ → Land + Restnummer; PLZ passt nicht zum Land → Hausnummer + Straße (`ZIP_FORMATS`); unbekannte „Beschriftung: Wert“-Zeilen werden ignoriert
- Screenshots: Icons als Buchstaben („X“, „XI“, Flagge „ET“) werden entfernt; Länderwert mit Icon-Präfix wird erkannt; „Straße 3118“ mit PLZ, die nicht zum Land passt, wird als Straße + Hausnummer gelesen, die echte PLZ folgt separat; Beschriftung „Gesamtzahl der Gäste“
- Straße + Land ohne Ort gilt als Anschrift (`looksLikeAddress`, Rechnungsdialog, Bereinigung gespeicherter Adressen)

## [1.48.1] - 2026-11-17

### Behoben
- Rechnungsdialog (Telegram): Die Adresse wird aus dem ganzen eingefügten Text mit `address-parser` bestimmt (Datum vorher entfernt); nicht zuordenbare Zeilen (Wohnungsname, Erwachsene, Sprache) fallen weg. Längerer Text ohne erkennbare Anschrift wird nicht mehr übernommen, der Bot fragt nach. Gespeicherte Gast-Adressen werden beim Vorbefüllen bereinigt.
- `address-parser`: Beschriftungen „Land/Region“, „Erwachsener“, „Bevorzugte Sprache“, „Unterkunft“ u. a.; ein Satz nach dem Namen wird nicht mehr als Firma gelesen; SK/CZ-PLZ mit Leerzeichen

## [1.48.0] - 2026-11-17

### Neu
- Gäste-Seiten mehrsprachig (Deutsch, Englisch, Niederländisch, Polnisch): `guest-site/i18n.js` mit Wörterbuch (deutscher Text als Schlüssel), `T()` für eigene und `TX()` für Server-Texte (Fehler, Wetter, Öffnungszeiten); Sprachumschalter auf Meine Buchung (Login, Kopfleiste, Menü), WLAN-Anmeldeseite und Notfall-Öffnen; TV-Welcome lädt `/guest-i18n.js`
- `guest-lang.js`: Sprache pro Buchung, Reihenfolge Admin (`bookings.guest_lang`) > Wahl des Gastes (`bookings.guest_lang_pick`, `POST /gast/api/me/lang`) > erkannt aus Meldeschein, Land der Anschrift (über `address-parser.js`), Telefonvorwahl, E-Mail-Domain; ohne Hinweis Browser-Sprache (Gästeseiten) bzw. Deutsch (TV, Nachrichten)
- Admin: Sprache im Buchungs-Popup (`GET/PUT /api/bookings/:id/lang`), Telefon und Anschrift im Popup
- Gästenachricht (`guest-message.js`) und Anreise-Nachricht (`arrival-guide.js`) auch auf Niederländisch und Polnisch, Standard ist die Sprache des Gastes
- Meldeschein und Rechnungsformular auf Meine Buchung sind mit der gespeicherten Anschrift vorausgefüllt (`address-parser.splitAddress`); Länder werden in der Sprache des Gastes angezeigt, gespeichert bleibt der deutsche Name

## [1.47.0] - 2026-11-17

### Neu
- `address-parser.js`: erkennt in unformatiertem Text Name, Firma, Straße/Hausnummer, Zusatz, PLZ, Ort, Bundesstaat, Land, Telefon, E-Mail; mit/ohne Beschriftungen (DE/EN/NL/PL), eine Zeile mit Kommas oder ganz ohne Trenner, Formate DE/AT/CH/NL/BE/PL/CZ/GB/US/FR u. a.
- Land aus Text, PLZ-Präfix (D-, CH-), PLZ-Format, bekannten Städten oder Telefonvorwahl; Ausgabe im App-Format (Straße Nr. / PLZ Ort / Land außer Deutschland)
- Telegram: eingefügte Anschrift ohne Datum startet „Anschrift einfügen“ (mit Datum bleibt es der Rechnungsdialog), `/adresse`, Menü-Knopf; Buchungsauswahl mit Namensabgleich, Zusammenfassung, Speichern in `guests.address/phone/email`, bei Platzhalter-Gast über `applyGuestName`
- Recht `adresse` = Buchungen & Gäste bearbeiten
- Screenshots: Foto oder Bilddatei an den Bot → Texterkennung mit `tesseract.js` auf dem Server (`screenshot-ocr.js`, Sprachdaten Deutsch/Englisch als npm-Pakete `@tesseract.js-data/deu|eng`, entpackt nach `.ocr-data/`), Statusleiste/App-Knöpfe werden herausgefiltert, bekannte Gastnamen haben Vorrang; Bild nur als temporäre Datei, nach dem Speichern wird die Foto-Nachricht per `deleteMessage` aus dem Chat entfernt

## [1.46.0] - 2026-11-17

### Neu
- WLAN für Gäste (enthält PR #45): `wifi.js` mit den Modi „Festes Passwort“, „FRITZ!Box“ (eigenes Passwort pro Buchung über TR-064, `fritzbox.js`) und neu „Anmeldeseite“ (`wifi-portal.js`)
- Anmeldeseite für einen eigenen Router mit OpenWrt + openNDS (Forward Authentication, `fas_secure_enabled 4`): `/wlan` (Gast-Host) zeigt `guest-site/wlan.html`, Login mit 6-stelligem Code pro Buchung (`bookings.wifi_code`), Gastgeber-Code, Wiedererkennung per MAC (`wifi_portal_devices`), Login über die „Meine Buchung“-Sitzung
- Der authmon-Daemon des Routers holt die Freischaltungen über `/wlan?auth_get=…` ab (HMAC `authmac` von openNDS 11 wird geprüft, ohne authmac nur mit dem zufälligen Gateway-Namen)
- `/wlan/setup.sh?k=…`: Einrichtungs-Skript für OpenWrt (opkg und apk): openNDS, dnsmasq-full, eigenes Gäste-Netz `br-gaeste` mit Firewall (kein Zugriff aufs Heimnetz), WLAN, openNDS-Konfiguration mit Walled Garden
- Admin Webseite → WLAN: Router-Status, Einrichtungs-Befehl, Anleitung, Zugangscodes, angemeldete Geräte; Telegram, wenn der Router 15 Minuten schweigt
- Begrüßungsseite nach dem Login (`guest-site/wlan.js`): Check-out, Hausregeln (`site.house_rules`), Live-Tipps aus `api/live`, WhatsApp-Knopf aus dem Gäste-Chat, Telefon
- Router meldet alle 2 Minuten per Cron (`/usr/bin/beckhome-wlan-sync`, `send_to_fas_custom "stats1 …"`) die angemeldeten Geräte mit Datenvolumen aus `ndsctl json`; Server zählt Deltas in `wifi_portal_clients`, `wifi_portal_usage` (pro Tag) und `wifi_portal_devices.down_kb/up_kb`
- Leerstand: Option `vacant_off`, die Antwort `ack wifi=on|off` schaltet die Gäste-WLANs am Router um (bei fehlender Antwort bleibt es an); manuelle Übersteuerung 24 Std. an/aus über `POST /api/site/wifi/portal/power`

## [1.45.0] / TV-App 1.10 - 2026-11-11

### Neu
- Neue Buchungen automatisch ausdrucken (`print-jobs.js`): Jede neue Buchung aus dem Kalender-Abgleich, jede bestätigte Webseiten-Anfrage und (abschaltbar) jede im Admin eingetragene Buchung legt einen Druckauftrag an (Tabelle `print_jobs`)
- Die gekoppelte TV-Box bekommt offene Aufträge in der Antwort von `/api/tv-box/sync` (`print`), lädt das Buchungsblatt als PDF von `/api/tv-box/print/:id/pdf` (nur mit Box-Schlüssel) und druckt es per IPP 1.1 (Port 631, `application/pdf`) oder direkt an Port 9100; Modus „Automatisch“ weicht auf 9100 aus, wenn IPP nicht erreichbar ist. Ergebnis an `/api/tv-box/print/:id/result`, unbeantwortete Aufträge werden nach 10 Minuten erneut ausgegeben (max. 4 Versuche)
- TV-App 1.10 sucht alle 30 Minuten per mDNS nach IPP-Druckern und meldet sie, im Admin lassen sie sich mit einem Klick übernehmen
- Einstellungen → Drucker mit Testseite, Muster-Blatt (PDF) und Auftragsliste; „Ausdrucken“ im Buchungs-Popup (`POST /api/bookings/:id/print`)
- Telegram/WhatsApp-Hinweis bei endgültig fehlgeschlagenem Druck oder wenn ein Auftrag 2 Stunden offen bleibt

## TV-App 1.9.2 - 2026-11-07

### Behoben
- Die TV-Box zeigte immer „Willkommen“ statt des Gastnamens: Die App hängte `?welcome=Willkommen` an die Welcome-Seite, und dieser Wert hatte Vorrang vor dem Namen aus der aktuellen Buchung. Jetzt kommt der Name vom Server, nur ein per adb gesetzter `guest_name` überschreibt ihn

## TV-App 1.9.1 - 2026-11-07

### Neu
- Test-Update für die Selbst-Aktualisierung: Nach einem Update zeigt die Box kurz „App aktualisiert auf Version …“ an

## [1.44.1] - 2026-11-07

### Verbessert
- TV-App 1.9: Bei Internet- oder Server-Ausfall keine Fehlerseite mehr. Eine geladene Welcome-Seite bleibt stehen; sonst zeigt die App einen Offline-Welcome-Screen im selben Look (zuletzt bekannter Gastname, Kontakt, Check-in/-out aus `POST /api/tv-box/sync` → `welcome`, Uhr, Knopf „Fernsehen schauen“). Im Hintergrund prüft sie alle 20 s `/api/health` und lädt die echte Seite erst, wenn der Server wieder antwortet. Auch 5xx (z.B. Cloudflare 502) und „Vor-Ort-Informationen“ ohne Netz landen dort

## [1.44.0] - 2026-11-07

### Sicherheit
- `/welcome.html` und `/api/welcome` (Vorname und Daten des aktuellen Gastes) nur noch für die gekoppelte TV-Box (Cookie `tvbox_auth` = Geräte-Kennung + Schlüssel, serverseitig gegen den SHA-256-Hash geprüft) oder eine angemeldete Admin-Sitzung (Vorschau). Alle anderen bekommen 403
- Kopplung nur noch per 6-stelligem Code, den die Box (TV-App 1.8) auf dem Fernseher zeigt; wartende Boxen liegen nur im Speicher

### Neu
- TV-App 1.8: Kopplungs-Bildschirm mit Code und Verbindungsstatus; ohne Netzwerk Knöpfe „WLAN einrichten“ und „Netzwerk / LAN-Einstellungen“ (vor der Kopplung frei, danach nur über die PIN). Alter Server ohne `/api/tv-box/sync` (404): Welcome-Seite wie bisher
- Admin: Code-Eingabe statt „Diese Box koppeln“, Knopf „Welcome-Seite ansehen“

## [1.43.0] - 2026-11-07

### Neu
- TV-Box-Fernsteuerung: Die Box (TV-App 1.7) meldet sich jede Minute bei `POST /api/tv-box/sync` mit eigener Zufalls-Kennung und Schlüssel. Nach dem Koppeln unter Einstellungen → TV-Box bekommt sie Kiosk an/aus, Ruhezeit und Admin-PIN (`PUT /api/settings/tvbox/config`) sowie Befehle (`POST /api/settings/tvbox/command`: Welcome-Screen, neu laden, Update suchen, Android-Einstellungen, Neustart als Geräte-Eigentümer). Der Admin zeigt den Live-Status. Ungekoppelte Boxen bekommen nichts außer „nicht gekoppelt“; die PIN verlässt den Server nur zur gekoppelten Box
- TV-App 1.7: Nach 4 Stunden ohne Tastendruck kehrt die Box aus jeder App (z.B. Waipu) zum Welcome-Screen zurück. Eine Bedienungshilfe (`KeyWatchService`) merkt sich nur den Zeitpunkt des letzten Tastendrucks; `TV-Box-einrichten.bat` schaltet sie ein und erteilt `WRITE_SECURE_SETTINGS`, damit die App sie selbst wieder aktiviert. Ohne Bedienungshilfe zählen die 4 Stunden ab dem Verlassen des Welcome-Screens

## [1.42.0] - 2026-11-06

### Neu
- TV-Box-Selbst-Update: Einstellungen → „TV-Box (Welcome-Screen)“ zeigt installierte, freigegebene und neueste App-Version (GitHub-Release `tvbox`, `version.json` mit SHA-256) und gibt Updates frei (`GET /api/settings/tvbox`, `POST /api/settings/tvbox/approve`). Die Box fragt öffentlich `GET /api/tv-app` (meldet dabei ihre Version), lädt die freigegebene APK, prüft die Prüfsumme und installiert sie (TV-App 1.6, im Kiosk-Modus ohne Rückfrage)
- Workflow signiert mit festem Schlüssel aus den Secrets `TV_KEYSTORE_B64`/`TV_KEYSTORE_PASSWORD`; `tvbox_*`-Einstellungen werden vom allgemeinen Speichern nicht mehr überschrieben

## [1.41.3] - 2026-11-06

### Geändert
- TV-Box-App 1.5: dauerhafter Wächter-Dienst erkennt Aus/Ein auf mehreren Wegen (Standby, Bildschirm aus, Bildschirmschoner, HDMI getrennt wenn nur der Fernseher ausgeht, Anzeige-Status alle 3 Sekunden) und holt den Welcome-Screen zurück. Das Einrichtungs-Skript lässt die Box per HDMI-CEC mit dem Fernseher schlafen

## [1.41.2] - 2026-11-06

### Geändert
- TV-Box-App 1.4: Einstellungen/PIN nur noch über die Zurück-Taste (10 Sekunden halten), OK- und Menü-Taste öffnen sie nicht mehr. Nach Aus/Ein an der Fernbedienung (Bildschirm aus/an) erscheint immer der Welcome-Screen statt der zuletzt benutzten App

## [1.41.1] - 2026-11-06

### Geändert
- TV-Welcome-Screen (`welcome.html`): nur noch zwei Knöpfe, „Fernsehen schauen“ (Waipu TV) und „Vor-Ort-Informationen“ (urlaub.saarland im Welcome-Fenster)
- TV-Box-App 1.3 (`android-tv-kiosk`): PIN-Schutz für die App-Einstellungen mit WLAN-/Android-Einstellungen und „Kiosk beenden (bis zum Neustart)“, WLAN bleibt wach (WifiLock, `wifi_sleep_policy`), Apps werden auch unter abweichendem Paketnamen gefunden (z.B. Waipu), Zurück-Taste und 10-Minuten-Rückkehr von externen Seiten, Fehlergrund auf dem Offline-Bildschirm
- `TV-Box-einrichten.bat`: fragt die PIN ab, versucht zuerst den echten Kiosk-Modus und schaltet den Startbildschirm nur ohne ihn ab; `TV-Box-zuruecksetzen.bat` geht auch per USB

## [1.41.0] - 2026-11-02

### Neu
- Gutscheine (`vouchers.js`, Tabelle `vouchers`): Arten Gratisnächte / Betrag / Prozent, Code `GS-XXXXXX` oder eigener Code, optional Gast, einlösbar ab/bis (Datum der Einlösung), Mindestaufenthalt, interne Notiz, Text auf dem Gutschein. Einmalig einlösbar; Status offen / vorgemerkt / eingelöst / abgelaufen / entwertet
- Admin-Seite „Gutscheine“ (Seitenleiste): Übersicht mit Kennzahlen, Filter, Anlegen/Bearbeiten, Drucken (`GET /api/vouchers/:id/print`, A5 quer), Text für den Gast mit Link `?gutschein=CODE#buchen`, Entwerten, Wieder aktivieren, von Hand einlösen
- Webseite: Feld „Gutscheincode“ in der Buchungsanfrage, `/gast/api/quote` zeigt den Rabatt (max. 20 Code-Prüfungen pro 15 Min.); die Anfrage merkt den Gutschein vor (`booking_requests.voucher_code/voucher_discount`), Bestätigen löst ihn ein, Ablehnen/Stornieren gibt ihn frei
- „Buchung eintragen“: optionaler Gutscheincode mit Live-Prüfung; Löschen der Buchung gibt den Gutschein wieder frei
- Rechnungsformular: „Gutschein einlösen“ fügt eine Rabatt-Position hinzu (`GET /api/vouchers/check`), Speichern markiert den Gutschein als eingelöst. Rechnung aus einer Buchung mit Gutschein übernimmt ihn automatisch
- `bot-logic.buildInvoiceData()` und die Gast-Rechnung auf „Meine Buchung“ ergänzen die Rabatt-Position eines für den Aufenthalt eingelösten Gutscheins
- Rechte-Bereich `vouchers` („Gutscheine“, Manager: Bearbeiten); die Code-Prüfung ist auch mit Rechnungen- oder Buchungen-Bearbeiten erlaubt

### Geändert
- Einzelpreis einer Rechnungsposition darf negativ sein (Rabatte)
- Kalender-Popup zeigt einen eingelösten Gutschein und bietet „Gutschein schenken“

## [1.40.0] - 2026-11-02

### Neu
- Anfahrts-Assistent (`arrival-guide.js`, Setting `arrival_guide`): Texte und Fotos für Anfahrt, Parken, Haustür und Öffnungs-Schritte unter Webseite → Ankunft (Rechte-Bereich „Gäste-Webseite“, Senden: „Nachrichten“). Fotos als `uploads/site/arr-*`, für Gäste nur mit laufender Buchung über `/gast/api/me/ankunft/bild/:file`
- Automatischer Versand am Anreisetag (alle 5 Min. geprüft, Uhrzeit einstellbar) über `guestChat.sendToBooking`: WhatsApp → SMS (kurzer Text ohne Emoji) → E-Mail; ohne Kanal oder nach 3 Versuchen (alle 15 Min.) Text per Telegram. Spalten `arrival_*` an `bookings`, verschobene Buchungen werden am neuen Tag erneut versendet
- Sprache Englisch automatisch, wenn der Meldeschein eine andere Staatsangehörigkeit als DE/AT/CH nennt
- Direktlink `/b/<token>/ankunft` öffnet „Meine Buchung“ im neuen Tab „Ankunft“
- Admin-Endpunkte `GET/PUT /api/site/arrival`, `POST /api/site/arrival/photo`, `GET /api/site/arrival/preview/:id`, `POST /api/site/arrival/send/:id`; Push-Typ `arrival_guide`

## [1.39.0] - 2026-11-02

### Neu
- Live-Tipps (`local-live.js`, Setting `site_live`): Wetter, Veranstaltungen und Öffnungszeiten auf dem TV-Welcome-Screen und in „Meine Buchung“ (Tab Umgebung). Öffentlich über `GET /api/live?for=tv|app[&from&to]` (auch `/gast/api/live`), vor dem Gast-Domain-Rewrite registriert
- Wetter: Open-Meteo (ohne Schlüssel), Ort per Open-Meteo-Geocoding, 30 Min. Cache
- Öffnungszeiten: Orte von Hand oder aus OpenStreetMap (Overpass, Umkreissuche im Admin); übernommene Orte holen ihre Zeiten täglich neu. `opening-hours.js` liest das OSM-Format (Wochentage, mehrere Zeiten, über Mitternacht, Monate, `PH` mit bundesweiten Feiertagen, `24/7`)
- Veranstaltungen: eigene Termine, bis zu 5 iCal-Links (inkl. Wiederholungen) und optional Ticketmaster Discovery API (Schlüssel bleibt auf dem Server); 3 h Cache, Duplikate werden zusammengefasst
- Admin: Webseite → Live-Tipps mit Ortssuche, OSM-Suche, Terminliste und Vorschau (Rechte-Bereich „Gäste-Webseite“)

### Geändert
- TV-Welcome-Screen neu im Boutique-Stil (dunkle Variante), feste 16:9-Aufteilung ohne Scrollen, Listen kürzen sich auf den verfügbaren Platz; Fokus auf der ersten App für die Fernbedienung
- `/api/welcome` liefert zusätzlich Anreise-/Abreisezeit und Titel der Webseite

## [1.36.1] - 2026-11-01

### Sicherheit
- Gast-Domain wird nur noch am `Host`-Header erkannt, nicht mehr über `req.hostname` (das bevorzugt `X-Forwarded-Host`). Vorher erreichte `beckhome.cloud` + `X-Forwarded-Host: admin.beckhome.cloud` die Admin-API an Cloudflare Access vorbei
- `case sensitive routing` an, und die Rechte-Prüfung erkennt API-Pfade unabhängig von Groß-/Kleinschreibung. Vorher übersprang `/API/…` die Prüfung, Express lieferte aber trotzdem die Route aus
- `escapeHtml` im Admin maskiert auch `"` und `'` (Werte stehen oft in `title="…"`/`href="…"`); Link-Erkennung in Chat-Nachrichten damit sicher; iCal-Vorschau maskiert den Titel
- 2FA: kein Login mehr ohne zweiten Faktor, wenn WhatsApp nicht sendet; Fallback auf Telegram (verknüpfte Chat-ID des Benutzers), sonst Fehler mit Hinweis auf den Recovery-Key. Code per `crypto.randomInt`, Vergleich zeitkonstant, max. 5 Versuche pro Code
- `/api/generate-pdf`: Puppeteer lässt nur noch die eigene Seite und `data:` zu (vorher auch iframes auf `http://localhost/…` und das lokale Netz)
- Erbverwaltung-Upload: Endung und MIME-Typ exakt geprüft, Dateiname mit `crypto.randomBytes`
- `npm audit fix` (qs 6.14.3)

## [1.36.0] - 2026-11-01

### Neu
- Gäste-Webseite direkt auf der Domain: ist die „Öffentliche Adresse“ nur eine Domain ohne Pfad (z. B. `https://beckhome.cloud`), werden Anfragen dieses Hosts intern auf `/gast` abgebildet (`/`, `/meine-buchung`, `/notfall`, `/api/info` …). `/gast` und `/gast/` leiten auf `/` um, tiefere `/gast/…`-Links (QR-Code, iCal, Direktlinks) funktionieren unverändert. `/admin` leitet dort auf `https://admin.<domain>/` um
- Mit `https://<domain>/gast` als Adresse bleibt das bisherige Verhalten (Domain leitet auf `/gast/` um)

## [1.35.0] - 2026-11-01

### Neu
- Eigene Domain: entspricht der Host der Anfrage der „Öffentlichen Adresse“ der Webseite (z. B. `https://beckhome.cloud/gast`), leitet `/` auf `/gast/` weiter. Andere Host-Namen (z. B. `admin.beckhome.cloud`, Heimnetz-IP) zeigen weiter den Admin-Login; zusätzlich ist der Admin unter `/admin` erreichbar

### Geändert
- Neue Option `LISTEN_HOST` in der `.env`: mit `127.0.0.1` lauscht die App nur lokal (für Cloudflare Tunnel/Proxy auf demselben Server), Port 3000 ist dann von außen nicht mehr erreichbar
- Session-Cookie `secure: 'auto'`: hinter Cloudflare Tunnel/Reverse-Proxy (X-Forwarded-Proto https) als Secure, im Heimnetz über http weiter nutzbar

### Behoben
- Fehlt `ADMIN_PASSWORD` in der `.env`, wurde das Admin-Passwort bei jedem Start auf `admin123` gesetzt; jetzt wird nur noch synchronisiert, wenn die Variable gesetzt ist

## [1.34.1] - 2026-11-01

### Behoben
- WhatsApp-Bot: Admin-Befehle kamen bei Absendern mit `@lid`-ID nicht an, weil `wa-commands.js` den Benutzer erneut über `msg.from` suchte. Der in `server.js` über die Telefonnummer gefundene Benutzer wird jetzt durchgereicht
- WhatsApp Web wird immer live geladen (`webVersionCache: none`), statt eine alte, im lokalen Cache festgehaltene Version zu nutzen
- Nach `disconnected` wird ein neuer Client gebaut statt `initialize()` auf dem geschlossenen alten aufzurufen; fehlgeschlagene Starts werden mit wachsender Wartezeit (30 s bis 10 min) wiederholt; Ereignisse alter Clients werden ignoriert
- Watchdog prüft alle 2 Minuten `getState()` und startet neu, wenn WhatsApp nicht antwortet oder über 5 Minuten beim Verbinden hängt
- Vor dem Start werden verwaiste Chromium-Prozesse des WhatsApp-Profils beendet und `SingletonLock` entfernt; beim Beenden (auch beim Update aus der App) wird der Browser geschlossen
- `takeoverOnConflict`: wird die Bot-Nummer anderswo in WhatsApp Web geöffnet, übernimmt der Server die Sitzung wieder
- „Trennen“ funktioniert auch ohne Antwort von WhatsApp, löscht die Kopplung und startet genau einen neuen Client
- `sendWhatsApp` fragt die Chat-ID per `getNumberId` ab; Rufnummern mit `00` werden erkannt
- `getUserByPhone` vergleicht nur Ziffern, auch bei gespeicherten Nummern mit `-`, `/` oder Klammern

### Neu
- `POST /api/whatsapp/restart` und Knopf „Neu verbinden“; Status zeigt „Verbindung wird aufgebaut“ und den letzten Fehler

## [1.34.0] - 2026-11-01

### Neu
- Gäste-Chat: E-Mail als dritter Kanal neben WhatsApp und SMS, gedacht für die Booking.com-Gastadresse (`…@guest.booking.com`). Die Adresse wird von Hand gepflegt (Dialog „E-Mail eintragen“ in der Unterhaltung oder Feld „E-Mail“ bei „Neue Nachricht“) und beim Gast gespeichert, wenn dort noch keine steht
- Versand über den SMTP-Zugang aus Einstellungen → E-Mail; Antworten mit `In-Reply-To` und „Re:“-Betreff. Booking.com leitet nur Mails von der im Extranet hinterlegten Adresse weiter
- Optionaler Abruf per IMAP (`imapflow` + `mailparser`), alle 2 Minuten, nur lesend (UID-Stand in `guest_chat_mail_state`, beim ersten Abruf ab „jetzt“). Übernommen werden Mails von Booking.com-Gastadressen, von Adressen bekannter Unterhaltungen und von Gästen aktueller Buchungen; zitierter Text und Booking.com-Antwortmarker werden abgeschnitten, erster Anhang wird gespeichert
- Neue Routen `PUT /api/chat/thread/:conv/email`, `POST /api/chat/mail/check` (Recht Einstellungen); Spalten `guest_chat_contacts.email`, `guest_chat_messages.subject`

### Behoben
- Chat-Dialoge waren durch den globalen `margin: 0`-Reset oben links statt mittig

## [1.33.0] - 2026-10-31

### Neu
- Benutzerverwaltung mit Rechten (`permissions.js`): Rollen Inhaber, Admin, Manager, Reinigung und „Eigene Rechte“. Pro Bereich Kein Zugriff / Ansehen / Bearbeiten für Kalender & Startseite, Buchungen/Gäste/Anfragen, Rechnungen, Finanzen & Exporte, Türcodes & Notfall-Öffnen, Gast-Nachrichten & Chat, Meldescheine, Gäste-Webseite, Einstellungen & Integrationen, Benutzerverwaltung
- Serverseitige Prüfung per Middleware vor allen `/api`-Routen und `/uploads`: GET braucht „Ansehen“, alles andere „Bearbeiten“. Routen ohne Regel sind nur mit vollen Rechten erreichbar. Rechte werden bei jedem Zugriff frisch aus der Datenbank gelesen, gelöschte Benutzer sind sofort abgemeldet
- Niemand kann Rechte vergeben, die er selbst nicht hat; der Inhaber kann nicht gelöscht oder herabgestuft werden; die eigene Rolle kann man nicht ändern
- Kalender/Buchungen liefern Türcode, E-Mail, Gästecode und Meldeschein nur mit dem passenden Recht; `GET /api/settings` liefert ohne Einstellungs-Recht nur Vermieter-, Bank- und Preisdaten (für Rechnungen)
- Telegram-Bot: ist die Chat-ID bei einem Benutzer eingetragen, gelten dessen Rechte; nur unter Einstellungen freigegebene IDs behalten vollen Zugriff. WhatsApp-Bot: Rechte des Benutzers mit der Handynummer
- Push-Benachrichtigungen nur an Geräte von Benutzern mit passendem Recht (Kalender, Türcodes, Nachrichten)
- Admin: Seite „Benutzer & Rechte“ mit Rollen-Auswahl und Rechte-Tabelle, Menü blendet Bereiche ohne Recht aus

### Geändert
- Migration: der Benutzer „admin“ (sonst der älteste) wird Inhaber, alle anderen bisherigen Benutzer behalten volle Rechte (Rolle Admin)

### Behoben
- Ein gelöschter Benutzer „admin“ wurde beim Neustart mit dem Standard-Passwort neu angelegt; jetzt nur noch bei leerer Datenbank
## [1.32.0] - 2026-10-31

### Neu
- Gäste-Chat „Nachrichten“ im Admin (`guest-chat.js`, Tabellen `guest_chat_contacts`, `guest_chat_messages`, `guest_chat_tg`): Gäste schreiben per WhatsApp an die gekoppelte Nummer, bisher wurden Nachrichten von Nicht-Admins ignoriert. Unterhaltungen links, Verlauf rechts, Antworten per WhatsApp oder SMS, Bilder, Sprachnachrichten und Standorte, Suche, „Ungelesen“, Löschen, Zähler in der Seitenleiste. Auf dem Handy eine Spalte mit Zurück-Knopf
- Automatische Zuordnung zur Buchung: Buchungscode im Text (BH-XXXXXX, der Knopf auf „Meine Buchung“ schreibt ihn vor), sonst die Telefonnummer beim Gast, in der Anfrage oder im Meldeschein. Von Hand änderbar („Buchung zuordnen“). Eine über den Code erkannte Nummer wird beim Gast gespeichert
- Vor der ersten WhatsApp an eine Nummer wird geprüft, ob es sie bei WhatsApp gibt (`getNumberId`). Ohne WhatsApp schaltet das Postfach auf SMS um, es wird nichts blind verschickt. Hinweis mit „Erneut prüfen“
- „Nachricht“ im Kalender-Popup und in der Buchungsliste öffnet den Chat mit dem Gast; „Gästenachricht einfügen“ (Deutsch/Englisch) setzt den fertigen Text mit Link und Türcode ein
- Neue Gastnachricht per Telegram (auf die Nachricht antworten schickt die Antwort an den Gast) und als Web-Push (`guest_chat`, öffnet `/?view=chat`). Nachrichten, die direkt auf dem WhatsApp-Handy geschrieben werden, erscheinen auch im Verlauf
- SMS über ein Android-Handy mit der App „SMS Gateway for Android“ (sms-gate.app): Cloud- oder Local-Server, SIM-Wahl, Test-SMS, Einrichtung eingehender SMS per Webhook (`POST /gast/sms-hook/<geheim>`)
- Webseite: schwebender WhatsApp-Knopf und WhatsApp-Link im Fußbereich; „Meine Buchung“: „Per WhatsApp schreiben“ im Kontakt, in der Gästemappe und im Menü
- Einstellungen → „Gäste-Chat & SMS“ (Server-only-Einstellung `guest_chat`, Passwort maskiert). Verläufe und Bilder werden 13 Monate nach der letzten Nachricht gelöscht

### Behoben
- Zähler in der Seitenleiste zeigten „0“ statt zu verschwinden

## [1.31.1] - 2026-10-31

### Geändert
- Kalender-Startseite, „Bevorstehende Buchungen“: eine Karte pro Buchung statt je einer für Check-in und Check-out. Oben Gast, Plattform, Status (reist heute an/ab, im Haus), Türcode und Nächte, darunter Check-in → Check-out mit Datum und Uhrzeit. Sortiert nach dem nächsten Termin; ein bereits erfolgter Check-in wird blass angezeigt

## [1.31.0] - 2026-10-31

### Neu
- „Meine Buchung“ als App: Titelbild mit schwebender Kopfzeile und Menü, Karten „Buchungscode“ und „Gebucht von“, Abschnitt „Gebucht“ mit Foto-Karussell und Aufenthaltsdaten, Tab-Leiste Gäste / Aufenthalt / A – Z / Umgebung (Handy: unten fixiert, ab 900 px oben unter dem Titelbild). Gleiche Boutique-Tokens wie die Webseite (`guest-site/app.css`)
- Gästemappe A – Z: WLAN, Türcode, An- & Abreise, Adresse, Parken, Hausregeln, Kontakt und alle „Gut zu wissen“-Abschnitte alphabetisch zum Aufklappen
- Umgebung: Anfahrt mit Routen-Link und die Ausflugstipps aus „Inhalte“
- Online-Meldeschein (`meldeschein.js`, Tabelle `guest_registrations`): Familienname, Vornamen, Geburtsdatum, Staatsangehörigkeit, Anschrift, Ausweisart und -nummer (Pflicht bei ausländischer Staatsangehörigkeit), Anzahl der Personen und für jede weitere Person (auch Kinder) Vorname, Familienname und Geburtsdatum als Pflicht, Bestätigung per Häkchen (keine Unterschrift). Änderbar bis zum Anreisetag. Füllt fehlende Gastnamen, Adresse und Kontakt beim Gast auf
- Admin „Anfragen“ → „Meldescheine“: Liste nach Jahr/Monat, Drucken einzeln (`GET /api/meldescheine/:id/druck`) oder gesammelt (`/api/meldescheine/druck`), CSV-Export (`/api/meldescheine/export.csv`), Löschen, offene Meldescheine der nächsten 30 Tage. Im Kalender-Popup: Status „Meldeschein“ und Knopf zum Drucken
- Einstellung „Online-Meldeschein“ (Webseite → Einrichtung), Telegram-Nachricht bei neuem oder geändertem Meldeschein, Hinweis in der Gästenachricht
- Automatische Löschung 13 Monate nach Abreise (Aufbewahrung 1 Jahr nach § 30 Abs. 4 BMG)

## [1.30.1] - 2026-10-31

### Behoben
- Bei Booking.com geschlossene Zeiträume (z. B. 02.–08.11.) wurden nur teilweise als belegt angezeigt. Liefert ein Kalender mehrere Einträge mit derselben UID, hat der iCal-Parser sie zu einem zusammengefasst und die übrigen Tage galten als frei. Jeder VEVENT wird jetzt einzeln gelesen (`ical-events.js`); weitere Blöcke derselben UID werden als eigene Einträge `UID#Anreise` gespeichert, ohne zweiten Türcode und ohne „Neue Buchung“-Nachricht. Eine schon gespeicherte Buchung behält ihre UID und ihren Türcode
- Einträge ohne DTEND (oder mit Ende am selben Tag) zählen als ein Tag statt übersprungen zu werden
- Auch die Kalender-Vorschau (`POST /api/calendar/fetch`) zeigt alle Einträge

### Neu
- Bei Airbnb gesperrte Tage („Airbnb (Not available)“) werden in der neuen Tabelle `calendar_blocks` gespeichert und blockieren auf der Webseite Kalender und Anfragen. Sie werden keine Buchungen, bekommen keinen Türcode und stehen nicht in Auswertungen

 - 2026-10-31

### Neu
- „Türcode bearbeiten“ im Buchungsfenster des Kalenders: Name im Schloss sowie gültig ab/bis direkt im Nuki-Schloss ändern, die Ziffern bleiben gleich. Ist kein Code (mehr) da, wird einer angelegt. Bei selbst eingetragenen Buchungen wahlweise auch den Buchungszeitraum ändern. Endpunkte `GET/PUT /api/bookings/:id/nuki`
- Gast in der Gästeliste umbenannt → Türcodes seiner laufenden und kommenden Buchungen werden umbenannt

### Behoben
- Bei geänderter An-/Abreise wurde ein neuer Türcode angelegt und der alte blieb im Schloss. Jetzt wird der vorhandene Code der Buchung (per gespeicherter ID oder per PIN gefunden) auf den neuen Zeitraum verschoben: beim Kalender-Abgleich, bei „Keypad-PIN generieren“ in der Rechnung, im Telegram/WhatsApp-Ablauf, bei „Verlängern“ und „PIN erstellen“ in der Gästeliste
- Name des Türcodes änderte sich nicht, wenn beim Anlegen die Nuki-ID nicht gespeichert werden konnte. Der Code wird jetzt über die PIN gefunden und die ID nachgetragen
- Stündlicher Abgleich benennt Codes wie „Gast: Booking 12.03.“ / „Gast: Airbnb …“ nach dem eingetragenen Gastnamen um. Von Hand vergebene Namen bleiben unverändert
- Abgelaufene Codes einer Buchung werden auch dann gelöscht, wenn sie von Hand umbenannt wurden

## [1.30.0] - 2026-10-31

### Neu
- „Türcode bearbeiten“ im Buchungsfenster des Kalenders: Name im Schloss sowie gültig ab/bis direkt im Nuki-Schloss ändern, die Ziffern bleiben gleich. Ist kein Code (mehr) da, wird einer angelegt. Bei selbst eingetragenen Buchungen wahlweise auch den Buchungszeitraum ändern. Endpunkte `GET/PUT /api/bookings/:id/nuki`
- Gast in der Gästeliste umbenannt → Türcodes seiner laufenden und kommenden Buchungen werden umbenannt

### Behoben
- Bei geänderter An-/Abreise wurde ein neuer Türcode angelegt und der alte blieb im Schloss. Jetzt wird der vorhandene Code der Buchung (per gespeicherter ID oder per PIN gefunden) auf den neuen Zeitraum verschoben: beim Kalender-Abgleich, bei „Keypad-PIN generieren“ in der Rechnung, im Telegram/WhatsApp-Ablauf, bei „Verlängern“ und „PIN erstellen“ in der Gästeliste
- Name des Türcodes änderte sich nicht, wenn beim Anlegen die Nuki-ID nicht gespeichert werden konnte. Der Code wird jetzt über die PIN gefunden und die ID nachgetragen
- Stündlicher Abgleich benennt Codes wie „Gast: Booking 12.03.“ / „Gast: Airbnb …“ nach dem eingetragenen Gastnamen um. Von Hand vergebene Namen bleiben unverändert
- Abgelaufene Codes einer Buchung werden auch dann gelöscht, wenn sie von Hand umbenannt wurden

## [1.28.0] - 2026-10-31

### Neu
- Menüpunkt „Auslastung“: der Jahresrückblick ist von der Startseite auf eine eigene Seite umgezogen und erweitert um Umsatz pro Monat (mit Vorjahr), Umsatz je Buchungskanal, Belegung Tag für Tag (12 × 31 Raster), Tabelle „Monate im Überblick“ (Nächte, Auslastung, Anreisen, Umsatz, pro Nacht, Vorjahr) und „Jahresvergleich“ über alle Jahre. Excel-Export der Seite (`GET /api/review/export.xlsx`)
- Menüpunkt „Finanz-Auswertung“ (unter Finanzen): Zeitraum als Jahr, Quartal, Monat oder frei; nach Rechnungsdatum oder Zahlungseingang (Zuflussprinzip, EÜR); Rechnungen gelöschter Gäste wahlweise mit. Kennzahlen (brutto, netto, USt, Kurtaxe, Ausgaben, Ergebnis, offen), Monatsübersicht, USt nach Steuersatz, Einnahmen nach Art, Ausgaben nach Kategorie, Rechnungsliste
- Massen-Export: Excel mit allen Tabellen als Blätter (Übersicht, Monate, Umsatzsteuer, Rechnungen, Positionen, Kurtaxe, Ausgaben, Kategorien, Belegung), jede Tabelle einzeln als CSV (Semikolon, Dezimalkomma, UTF-8 mit BOM), alle CSV als ZIP und alle Rechnungs-PDFs des Zeitraums als ZIP
- `xlsx-writer.js` (ZIP, XLSX, CSV ohne zusätzliche Abhängigkeit) und `finance-report.js`; Endpunkte `GET /api/finance`, `/api/finance/export.xlsx`, `/api/finance/export.csv?kind=…`, `/api/finance/export-csv.zip`, `/api/finance/invoices.zip`

### Geändert
- Startseite ohne Jahresrückblick (steht jetzt unter „Auslastung“); Telegram `/jahr` verweist dorthin

## [1.27.0] - 2026-10-31

### Neu
- Admin-Bereich neu aufgebaut nach dem Vorbild gängiger Ferienwohnungs-Software: helle Oberfläche (weiß, Blau als Akzent, Inter), Seitenleiste mit Gruppen „Finanzen“ und „Konfiguration“, einklappbar auf Symbole; Kopfzeile mit „Buchung eintragen“, Suche (Gast, Datum, Portal) und Benutzer
- Kalender ist die neue Startseite: Zeitleiste über 8 Wochen mit Balken je Plattform (Booking.com blau, Airbnb rot, Direkt grün, Manuell gelb) und einer Zeile für offene Webseiten-Anfragen; Monatsauswahl, ±2 Wochen blättern, Auslastung des Monats
- Klick auf einen Balken: Details (Zeitraum, Nächte, Quelle, Türcode, Gastcode) mit Name ändern, Rechnung erstellen, Gastlink kopieren und, bei selbst eingetragenen Buchungen, Löschen
- „Bevorstehende Buchungen“ (Check-in/Check-out mit Uhrzeit aus den Webseiten-Einstellungen, Nächte, Türcode-Status) und „Aktivitätsfeed“ (neue Buchungen, Anfragen, Rechnungen, Anreisen) unter dem Kalender
- Buchung eintragen: `POST /api/bookings` speichert als Direktbuchung (blockiert Booking.com/Airbnb über den Kalender-Export, bekommt einen Gastcode), legt auf Wunsch den Nuki-Code an und warnt bei Überschneidungen; `DELETE /api/bookings/:id` nur für selbst eingetragene Buchungen
- `GET /api/activity` für den Aktivitätsfeed

### Geändert
- „Dashboard“ heißt jetzt „Start“, „Neue Rechnung“ heißt „Rechnungen“; Ausgaben und Erbverwaltung liegen unter „Finanzen“, Einstellungen und TV Welcome unter „Konfiguration“
- Buchungsliste hat den Filter „Alle“ (wird von der Suche oben genutzt)

## [1.26.1] - 2026-10-31

### Behoben
- Nuki-Cleanup: `nuki_delete_requests` wurde nur flach kopiert, Änderungen an bestehenden Einträgen (`warned`, `lastTry`, `gone`) wurden daher nie gespeichert. Folge: „Türcode nach 24 Stunden noch im Schloss“ kam stündlich. Jetzt tiefe Kopie und Vergleich gegen den gespeicherten Stand

## [1.26.0] - 2026-10-30

### Neu
- Jahresrückblick im Dashboard (unter den Diagrammen) mit Jahresauswahl: Auslastung, Aufenthalte (Ø und längster), Umsatz (davon offen), Umsatz pro belegter Nacht, Ergebnis nach Ausgaben, Gäste und Stammgäste. Jeweils mit Vergleich zum Vorjahr
- Belegte Nächte pro Monat (mit Vorjahr), Buchungskanäle (Booking.com, Airbnb, Direkt, Manuell, nur Rechnung) und stärkster Monat
- Landkarte „Woher die Gäste kommen“ mit Länder- und Ortsliste. Die Herkunft kommt aus der Adresse des Gastes oder der Rechnung zum Aufenthalt (PLZ, Ort, Land; auch „A-1010 Wien“, „1012 AB Amsterdam“). Orte werden über OpenStreetMap (Nominatim) gesucht, dabei gehen nur PLZ, Ort und Land raus, nie Namen. Ergebnisse werden in der Tabelle `geo_cache` gespeichert. Karte mit Leaflet und OpenStreetMap-Kacheln, lädt erst im Dashboard
- Aufenthalte zählen nach Anreisejahr. Belegte Nächte kommen aus Buchungen und Rechnungen, doppelte Einträge für denselben Aufenthalt zählen einmal. Umsatz wie im Dashboard nach Rechnungsdatum
- Telegram `/jahr` (oder `/jahr 2025`): Rückblick als Nachricht. Im Januar zeigt `/jahr` das Vorjahr
- Doppelbuchungs-Alarm: tägliche Erinnerung um 8 Uhr, solange die Überschneidung besteht. Knopf „✅ Ist in Ordnung“ in der Telegram-Meldung und „ist in Ordnung“ im Dashboard beendet die Erinnerungen (z. B. bei verknüpften Kalendern)
- Warnung, wenn eine neue Buchung aus Booking.com oder Airbnb eine offene Webseiten-Anfrage überschneidet
- Nuki-Offline-Warnung: Ist das Schloss länger als 30 Minuten offline (Bridge/WLAN), kommt eine Meldung per Telegram und Push, später die Entwarnung. Ist Nuki Web länger als 2 Stunden nicht erreichbar, ebenfalls einmal eine Meldung
- Nuki vor der Anreise: Reist innerhalb von zwei Tagen ein Gast an, während das Schloss offline oder die Schloss- oder Keypad-Batterie fast leer ist, kommt einmal pro Buchung ein Hinweis
- „Nuki-Batterie fast leer“ wird täglich wiederholt, bis die Batterien getauscht sind
- Dashboard „To-do & Warnungen“ zeigt Batterie- und Offline-Probleme aus der letzten Schloss-Prüfung
- `/schloss` zeigt an, wenn das Schloss offline ist

### Geändert
- Push-Typ `nuki_offline` gilt als wichtige Meldung
- Content-Security-Policy erlaubt Leaflet-CSS von cdnjs und Kartenkacheln von tile.openstreetmap.org

## [1.25.0] - 2026-10-30

### Neu
- Rechnung selbst erstellen: Auf „Meine Buchung“ (auch über den Direktlink ohne Anmeldung) ergänzt der Gast Name, Adresse und bei Bedarf Firma und USt-IdNr. Die Rechnung wird sofort erstellt und als PDF heruntergeladen. Vorher sieht der Gast Positionen und Gesamtbetrag
- Beträge wie im Telegram-Bot aus Einstellungen → Preise & Gebühren, bei Direktbuchungen der vereinbarte Preis. Booking.com- und Airbnb-Buchungen gelten als „bezahlt via Booking.com/Airbnb“, Direktbuchungen als offen mit Bankverbindung
- Telegram-Nachricht an dich bei jeder vom Gast erstellten Rechnung (Nummer, Betrag, Empfänger, Aufenthalt)
- Nach dem Erstellen sind die Daten fest (GoBD). Der Gast kann nur noch „Korrektur anfragen“, das kommt als Telegram-Nachricht bei dir an
- Einstellung unter Webseite → Einrichtung: „Gäste erstellen ihre Rechnung selbst“ bei allen Buchungen, nur bei Direktbuchungen oder aus
- Enthält die Gästemappe und den Rechnungs-Download aus PR #16: Türcode, WLAN, An- und Abreise, Adresse, Parken, Hausregeln und eigene Abschnitte auf „Meine Buchung“

### Geändert
- Rechnungs-PDFs (Gast-Download und Telegram-Bot) haben jetzt dasselbe Layout wie die Rechnung im Admin: Aufbau aus der Rechnungsvorschau, Farben, Schriften, Logo-Text, Anrede und Einleitung aus dem Rechnungs-Template. Zusätzlich stehen im PDF Rechnungs-Nr., Datum und Aufenthalt sowie Netto und MwSt. (Pflichtangaben). Bei Firmenrechnungen wird die Person angesprochen, nicht die Firma. „Offen“ wird orange statt grün angezeigt. Nichts wird mehr unten abgeschnitten

### Sicherheit
- Name und Adresse auf der Rechnung werden im PDF und in der Vorschau im Admin als Text ausgegeben, nicht als HTML

## [1.24.0] - 2026-10-30

### Neu
- Fertige Gästenachricht per Telegram: Bei jeder neuen Buchung aus Booking.com oder Airbnb schickt der Bot zusätzlich einen kopierfertigen Text für den Gast (antippen kopiert ihn). Inhalt: Anrede mit Vorname, An- und Abreise mit Uhrzeit, Türcode, persönlicher Link zu „Meine Buchung“, Link zum Notfall-Öffnen, Buchungscode, Telefonnummer
- Abrufbar mit `/nachricht` oder „✉️ Gästenachricht“ im Hauptmenü, Knopf „🇬🇧 English“ für die englische Version, „📋 Nur Link kopieren“
- Nach „Namen eintragen“ kommt die Nachricht automatisch noch einmal mit dem Namen des Gastes
- Persönlicher Direktlink `/gast/b/<token>`: meldet den Gast ohne Buchungscode an. Der Link `/gast/b/<token>/notfall` öffnet direkt die Notfall-Seite

### Sicherheit
- Pro Buchung ein zufälliger Schlüssel (43 Zeichen), gültig bis einen Tag nach der Abreise; bei Storno endet er sofort
- Im Bot „🔒 Link sperren“ oder „🔁 Neuer Link“: Wer mit dem alten Link angemeldet ist, wird abgemeldet
- Begrenzung gegen Durchprobieren (20 falsche Links pro 15 Minuten und Besucher), neue Sitzung bei jedem Öffnen
- Die Tür lässt sich weiterhin nur von der Anreise-Uhrzeit bis zur Abreise-Uhrzeit öffnen
- Die Gästenachricht geht nur an Telegram, nicht an WhatsApp oder Push

## [1.23.0] - 2026-10-30

### Hinzugefügt
- Gäste-Webseite, Bewertungen: Gesamtnoten von Booking.com (von 10), Airbnb und Google (von 5) mit Sternen und Anzahl, verlinkbar auf die Plattform, dazu einzelne Bewertungen mit Sternen, Plattform, Name und Monat. Ab sieben Bewertungen gibt es „Alle Bewertungen“. Die Plattformen haben keine offene Schnittstelle, deshalb werden Noten und Texte im Admin unter Webseite → Inhalte → Bewertungen gepflegt. Die bisherigen „Gästestimmen“ werden weiter angezeigt
- Vollbild-Galerie: „Alle Fotos“ unter den Bildern, Vorschaubilder unten, Wischen auf dem Handy, Pfeiltasten, Vergrößern (Lupe oder Doppelklick), echtes Vollbild wo der Browser es erlaubt; Nachbarbilder werden vorgeladen
- Grundriss: eigenes Bild (Webseite → Inhalte → Grundriss), öffnet über den Knopf „Grundriss“ im Vollbild auf weißem Grund
- Abschnitt „Lage & Umgebung“: Adresse mit „Route planen“ (Google Maps), Anfahrt, Ausflugstipps (Name, Entfernung, Beschreibung, Link) und eine Google-Maps-Karte ohne API-Schlüssel. Die Karte lädt erst nach Klick auf „Karte laden“, vorher wird nichts an Google übertragen (DSGVO). Dafür erlaubt die Content-Security-Policy jetzt Frames von google.com
- Hausregeln stehen jetzt in einem eigenen Abschnitt unter „Lage & Umgebung“

## [1.22.0] - 2026-10-30

### Sicherheit
- Sperren nach Fehlversuchen gelten pro Besucher: Die App vertraut jetzt Proxys/Tunneln auf demselben Rechner und im Heimnetz (`trust proxy`) und sieht so die echte IP. Vorher konnte ein Fremder mit ein paar falschen Versuchen Admin-Login, Gast-Login und Notfall-Öffnen für alle sperren. Anpassbar mit `TRUST_PROXY` in der `.env`
- Wiederherstellungs-Schlüssel (Recovery-Key) werden nur noch als Hash gespeichert (vorhandene Schlüssel gelten weiter) und nicht mehr in der Benutzerliste angezeigt. Neue Schlüssel sind 24 Zeichen lang und werden nur einmal angezeigt: beim Anlegen eines Benutzers oder über „Neuer Recovery-Key“
- Passwörter und Tokens (Paperless, SMTP, Nuki, Telegram) gehen nicht mehr an den Browser. Die Einstellungen zeigen `••••••••`; unverändert gespeichert bleibt der alte Wert. Notfall-QR-Schlüssel, iCal-Export-Token und Push-Schlüssel lassen sich über die Einstellungen weder lesen noch überschreiben
- Abhängigkeiten aktualisiert (`npm audit fix`, nodemailer 10), bekannte Lücken von 31 auf 20

### Behoben
- Das Rechnungstemplate wurde beim Speichern der Einstellungen auf die Standardwerte zurückgesetzt (das Logo-Speichern überschrieb das Template mit `{}`)
- Die Check-in-E-Mail nutzt die SMTP-Zugangsdaten aus den Einstellungen

## [1.20.1] - 2026-10-30

### Behoben
- Gäste-Webseite: Abmelden war nur ganz unten auf „Meine Buchung“ möglich und auf der Notfall-Seite gar nicht. Jetzt steht „Abmelden“ nach dem Login oben rechts in der Kopfzeile (auf „Meine Buchung“ anstelle von „Zur Startseite“). Die Notfall-Seite zeigt zusätzlich „Angemeldet mit Buchung BH-…“ mit Abmelde-Link

## [1.20.0] - 2026-10-30

### Hinzugefügt
- Notfall-Öffnen über die Gäste-Webseite: Ist das Tastenfeld an der Tür defekt, scannt der Gast den Notfall-QR-Code, meldet sich mit Buchungscode und Anreisedatum an und lässt das Nuki-Schloss die Tür öffnen (Falle ziehen). Seite `/gast/notfall`, Modul `emergency-door.js`
- Sicherheit: standardmäßig ausgeschaltet; der QR-Link enthält einen geheimen Schlüssel (ohne Scan kein Öffnen-Knopf), nur bestätigte Buchungen, nur vom Anreisetag ab Check-in-Zeit bis Abreisetag zur Check-out-Zeit, Rückfrage vor dem Öffnen, höchstens 3 Öffnungen pro Stunde und Buchung, zusätzlich Sperre pro IP
- Jede Öffnung (und jeder Fehlschlag) wird in `door_emergency_log` protokolliert und sofort per Telegram und Push gemeldet (Push-Typ `nuki_emergency`, gilt als wichtig)
- Admin → Webseite → Einrichtung: Karte „Notfall-Öffnen“ mit Schalter, druckbarem QR-Aushang (A5), „Neuen QR-Code erzeugen“ (alter Aushang wird ungültig) und Protokoll der letzten Versuche

## [1.18.1] - 2026-10-30

### Sicherheit
- `/api/whatsapp/qr` stand auf der Auth-Whitelist. Damit konnte jeder ohne Login den QR-Code abrufen und ein eigenes WhatsApp-Konto mit dem Server koppeln. Der Endpunkt verlangt jetzt eine Admin-Sitzung wie `/api/whatsapp/status` und `/api/whatsapp/logout`. Die Kopplung in den Einstellungen läuft unverändert, weil sie nur nach dem Login abgefragt wird.

## [1.18.0] - 2026-10-30

### Geändert
- Gäste-Webseite: „Meine Buchung“ ist jetzt eine eigene Login-Seite unter `/gast/meine-buchung` statt eines Bereichs unten auf der Startseite (geteilte Ansicht mit Foto und Anmeldeformular, nach dem Login Buchungsstatus in voller Breite)
- Nach einer Direktanfrage landet der Gast automatisch angemeldet auf der neuen Seite
- Links in E-Mails, im Gastlink und alte Lesezeichen auf `#status` führen auf die neue Seite

## [1.17.2] - 2026-10-30

### Behoben
- Druckansicht der Rechnung: Seit dem Admin-Design (1.17.0) liefen Ränder, Abstände und der Rahmen der Vorschau in den Druck. Die Rechnung war nach rechts verschoben, rechts abgeschnitten, hatte einen beigen Rahmen und es kam eine leere zweite Seite. Eigene Druckregeln am Ende von styles.css setzen das zurück.

## [1.17.1] - 2026-10-30

### Behoben
- Rechnung: Empfänger (Name und Anschrift des Gastes) fehlte in Vorschau, Druck, E-Mail-PDF und Paperless-PDF, weil das Web-Layout den Block per CSS ausblendete. Die Anschrift steht jetzt über der Anrede.

## [1.17.0] - 2026-10-30

### Geändert
- Admin-Oberfläche („Invoice Beckhome“) im gleichen Boutique-/Magazin-Design wie die Gäste-Webseite: Papierton, Tinte und Rost als Farben, Instrument Serif für Titel und Zahlen, Hanken Grotesk für Text, feine Linien statt Schatten, eckige Knöpfe
- Oberfläche passt sich der Bildschirmgröße an: Schrift wächst auf großen Monitoren mit (16–20 px), Inhalt steht mittig mit max. 1680 px Breite und mitwachsenden Rändern, auf sehr breiten Monitoren bekommt die Rechnungsvorschau mehr Platz
- TV-Willkommensseite, Login, Einstellungen und Gäste-Verwaltung im neuen Stil; Diagrammfarben angepasst
- Weniger Rechenlast auf schwachen Geräten: keine großen Unschärfe-Schatten und Farbverläufe mehr

### Behoben
- Gäste-Verwaltung: Kopfzeile und Inhalt hatten keinen Innenabstand
- Einstellungen: Menüspalte lief bei kleineren Fensterhöhen über den Rand hinaus
- Knöpfe nutzten teils die Browser-Standardschrift statt der App-Schrift
## [1.16.0] - 2026-10-30

### Geändert
- Gäste-Webseite neu gestaltet im Boutique-/Magazin-Stil: ganzseitiges Titelbild, Serifenschrift (Instrument Serif + Hanken Grotesk), warmer Papierton, Bildstrecke, Ausstattung als Liste, dunkler Fußbereich
- Bildergalerie mit Vor/Zurück und Tastatursteuerung; Impressum, Datenschutz und Galerie als native `<dialog>`
- Kopfzeile liegt transparent über dem Titelbild und wird beim Scrollen fest
- Ruhige Bewegung: Fotos öffnen sich beim ersten Hineinscrollen wie ein Vorhang, Titelbild mit leichter Tiefe beim Scrollen, gezeichnete Unterstreichungen, weiche Bildwechsel in der Galerie; bei „Bewegung reduzieren“ alles aus
- Layout wächst auf großen Bildschirmen mit (Inhaltsbreite bis 1920 px, Schriftgröße skaliert mit der Fensterbreite)

### Hinzugefügt
- Einstellungen unter „Webseite → Inhalte“: Wohnfläche, Schlafzimmer und Gästestimmen („Text | Name“)

## [1.15.0] - 2026-10-28

### Hinzugefügt
- Öffentliche Gäste-Webseite unter `/gast/`: Beschreibung, Bilder, Ausstattung, Belegungskalender (ohne Namen) und Preisberechnung aus „Preise & Gebühren“
- Buchungsanfragen über die Webseite; Benachrichtigung per Telegram/WhatsApp, Bestätigen/Ablehnen/Stornieren im Admin unter „Webseite“, E-Mails an den Gast über SMTP
- Bestätigte Direktbuchungen werden als Buchung (Quelle „Direkt“) angelegt und bekommen automatisch einen Nuki-Türcode
- Gäste-Login mit Buchungscode + Anreisedatum; jede Buchung erhält einen Code (`bookings.guest_code`), Airbnb-Gäste können auch ihren HM-Code nutzen
- Statusseite für Gäste: Stand der Anfrage, Aufenthaltsdaten, Zahlungsinfos, Anreise-Infos, optional Türcode X Tage vor Anreise; Portal-Gäste können Namen, Kontakt und Ankunftszeit ergänzen
- „Gastlink“-Knopf bei jeder Buchung kopiert eine fertige Nachricht mit Link und Code für den Booking.com-/Airbnb-Chat
- iCal-Export der Direktbuchungen zum Import in Booking.com und Airbnb

### Geändert
- Kalender-Sperren aus Booking.com/Airbnb mit exakt den Daten einer Direktbuchung werden nicht als neue Buchung angelegt (gespiegelte Sperre)

## [1.14.0] - 2026-10-26

### Hinzugefügt
- Installierbare Web-App (PWA) für Android und iOS: Manifest, App-Icons, Service Worker
- Web-Push-Benachrichtigungen (VAPID, Abhängigkeit `web-push`): neue Buchung, Storno und Doppelbuchung; pro Gerät wahlweise alle Meldungen
- Einstellungen → „Handy-App & Push“: Gerät aktivieren/deaktivieren, Geräteliste, Test senden
- Endpunkte `/api/push/*`; Tippen auf eine Buchungs-Meldung öffnet die Buchungsliste (`/?view=bookings`)
- Login: „Angemeldet bleiben (30 Tage)“ (in der installierten App vorausgewählt); Sitzungen liegen in SQLite (Tabelle `sessions`) und überstehen Neustarts/Updates; ohne Häkchen endet die Sitzung nach 8 Stunden ohne Aktivität
- Nuki-Überwachung alle 10 Minuten: Warnung bei schwacher (≤ 25 %) und fast leerer Schloss-Batterie sowie leerer Keypad-/Türsensor-Batterie
- Warnung „Wohnung ist nicht abgeschlossen“, wenn das Schloss 30 Minuten offen ist und gerade kein Gast da ist (Anreisetag ab 15 Uhr bzw. erstem Zutritt, Abreisetag bis 11 Uhr), mit Telegram-Knopf „Jetzt abschließen“
- Telegram: `/schloss` (Status, Batterie), `/zu` (abschließen), `/auf` (aufschließen oder öffnen, nur nach Rückfrage, die nach 5 Minuten verfällt); Knopf „🚪 Schloss“ im Hauptmenü

## [1.13.3] - 2026-10-26

### Behoben
- Update-Knopf und `update.sh` holen `origin/main` per `git fetch` + `git reset --hard` statt `git pull` + `git stash pop`; ein hängengebliebener Merge-Konflikt (z. B. in `package-lock.json`) blockiert Updates nicht mehr. Lokale Änderungen an versionierten Dateien bleiben in `git stash list`.

## [1.13.2] - 2026-10-26

### Behoben
- Vergangene Buchungen mit Türcode, der in Nuki nicht mehr existiert, werden beim stündlichen Nuki-Abgleich bereinigt – jetzt auch, wenn nur der PIN ohne `nuki_auth_id` gespeichert war
- Bereits bestätigt gelöschte Nuki-Codes werden 30 Tage gemerkt; taucht ein Eintrag in der Nuki-Web-Liste wieder auf, wird er still erneut gelöscht statt neu gemeldet

## [1.13.1] - 2026-10-26

### Geändert
- Schneller auf schwachen Geräten: Blur-Effekte entfernt, ungenutzte PDF-Bibliothek (html2pdf) nicht mehr geladen, Chart.js gepinnt (4.4.1) und mit `defer` geladen
- Kein Polling im Hintergrund-Tab; TV-Uhr zeichnet nur noch minütlich neu

## [1.13.0] - 2026-10-26

### Hinzugefügt
- Belegungskalender (Buchungen → Kalender) mit Auslastung und freien Lücken der nächsten 120 Tage
- Endpunkt `GET /api/calendar?month=YYYY-MM`

### Behoben
- Dashboard zählte Rechnungen gelöschter Gäste weiter mit; Umsatz-Diagramm wurde nicht neu gezeichnet
- Manuelle Buchungen gelöschter Gäste blieben in der Heute-Übersicht stehen
- „Nächte“ statt „Nachte“
- Fehlende Abhängigkeit `multer`

### Entfernt
- `error.txt`, `fix-db.js`, `repair_db.js`, `test-users-api.js`, Android-Build-Ausgabe, Abhängigkeit `cors`

## [1.12.1] - 2026-10-25

### Behoben
- Menüpunkt „TV Welcome“ zeigte eine leere Seite; öffnet jetzt `/welcome.html` in einem neuen Tab

## [1.12.0] - 2026-10-25

### Hinzugefügt
- Dashboard-Bereich „Heute“ (im Haus, An-/Abreisen, To-dos, Warnungen, Kalender jetzt abfragen)
- Seite „Buchungen“ mit Filter, Suche, Namenseingabe (benennt Nuki-Code um) und Rechnung aus Buchung
- Statuspunkte in den Einstellungen; Menüpunkt „Booking.com & Airbnb“
- Öffentlicher Endpunkt `/api/welcome` (nur Vorname/Aufenthalt/Telefon) für den TV Welcome Screen

### Behoben
- Handy-Layout: Einstellungen und Rechnungsseite liefen seitlich über

## [1.11.0] - 2026-10-25

### Hinzugefügt
- Doppelbuchungs-Warnung bei Überschneidung zwischen Booking.com und Airbnb
- Storno-Erkennung mit Schutzmechanismen; Türcode wird gelöscht, Buchung entfernt, Benachrichtigung gesendet
- Anreise-Meldung über das Nuki-Zutrittsprotokoll (alle 10 Minuten)
- Neue Spalten in `bookings`: source, missing_count, arrived_at (automatische Migration)

## [1.10.1] - 2026-10-25

### Behoben
- Stündlich wiederkehrende Meldung "Türcode gelöscht": Nuki bestätigt das Löschen sofort, entfernt den Eintrag aber erst nach Synchronisation mit dem Schloss. Anforderungen werden jetzt gemerkt (einmal melden, nach 6 h still wiederholen, nach 24 h einmalig warnen)

## [1.10.0] - 2026-10-25

### Hinzugefügt
- Gastnamen nachtragen: Button in der Telegram-Meldung zur neuen Buchung und Befehl /namen; benennt Gast und Nuki-Code um
- Nach dem Namen: Rechnung mit vorbelegten Daten direkt erstellbar

### Behoben
- Anpassen/Verlängern bestehender Nuki-Codes verwendete einen nicht unterstützten API-Aufruf (PUT) und schlug fehl; jetzt POST /smartlock/{lockId}/auth/{id} mit vollständigem Datensatz

## [1.9.1] - 2026-10-25

### Hinzugefügt
- Manuelle Kalenderabfrage: Button in den Einstellungen und Telegram-Befehl /sync (Booking.com und Airbnb)

## [1.9.0] - 2026-10-25

### Hinzugefügt
- Airbnb iCal URL in den Einstellungen; Buchungen aus Booking.com und Airbnb erhalten automatisch einen Tür-Code
- Stündliches Löschen abgelaufener Türcodes im Nuki-Schloss mit Telegram-/WhatsApp-Benachrichtigung

### Geändert
- Gesperrte Airbnb-Tage ("Not available") und bereits vergangene Aufenthalte werden nicht mehr zu Türcodes
- Neutrale Gastnamen ("Booking TT.MM." / "Airbnb TT.MM.") wenn der Kalender keinen Namen enthält

## [1.8.2] - 2026-10-25

### Geändert
- Telegram /codes fragt die Türcodes live bei der Nuki-API ab (statt aus der lokalen Datenbank)

## [1.8.1] - 2026-10-25

### Behoben
- iCal-Ganztagstermine wurden auf Servern mit Zeitzone Europa/Berlin einen Tag zu früh eingelesen (Türcode lief einen Tag zu früh ab)

### Hinzugefügt
- Telegram: Befehl /codes und Menü-Button „Türcodes“ zeigen alle angelegten Türcodes
- Bestehende Türcodes werden automatisch angepasst, wenn sich der Zeitraum einer Buchung ändert

## [1.8.0] - 2026-10-25

### Hinzugefügt
- Telegram-Bot: Hauptmenü mit Buttons und gefülltes /-Befehlsmenü
- Zurück und Abbrechen in jedem Dialogschritt (Button oder Text)
- Zusammenfassung mit Bestätigung vor dem Anlegen von Tür-Code und Rechnung

### Verbessert
- Bot fragt nur nach fehlenden Angaben (Slot-Filling)
- Befehlserkennung nur am Textanfang, Session-Timeout, HTML-Escaping
- Datumserkennung: Jahreswechsel, Plausibilitätsprüfung (gilt auch für WhatsApp)

## [1.7.1] - 2026-02-20

### Hinzugefügt
- Zoom-Funktionalität im Rechnungsdesigner (+/- Buttons, 30%-150%)
- Template-Presets: "Modern", "Klassisch", "Minimal"
- Falzmarken ein/ausblenden Option
- Vollbild-Designer mit optimiertem Layout

### Verbessert
- Preview-Größe deutlich erhöht (nutzt 100% Höhe)
- Split-Screen Layout optimiert (380px Editor + Rest Preview)
- Save-Button mit Loading-State
- Template wird nach Speichern sofort auf Hauptrechnung angewendet

### Behoben
- Template-Speichern übernimmt jetzt korrekt alle Änderungen
- Preview-Skalierung verbessert

## [1.7.0] - 2026-02-20

### Hinzugefügt
- 🎨 **Rechnungsdesign-Baukasten** mit visuellem Editor
- Live-Vorschau für Rechnungsdesign mit Split-Screen Layout
- Text-Bausteine anpassbar (Logo, Begrüßung, Intro, Footer)
- Farb-Anpassungen (Primärfarbe, Tabellen, Text)
- Schriftarten-Auswahl für Logo und Body
- Logo-Upload-Funktion (Bild statt Text)
- Layout-Optionen (Logo, Steuernummer, Datum ein/ausblenden)
- Template-Konfiguration persistent in Datenbank

### Geändert
- "Ferienwohnung Beckhome" Logo in Georgia Serif (italic)
- PDF-Export auf 1 Seite optimiert (scale: 0.85)
- Kompakteres Layout mit reduzierten Abständen
- "Jede Stadt" Feld ausgeblendet

## [1.6.0] - 2026-02-20

### Hinzugefügt
- CHANGELOG.md zur Versionsverwaltung hinzugefügt
- Automatische Versionsnummer-Anzeige in den Einstellungen
- Telegram Bot Verbindungsstatus-Anzeige (ähnlich wie WhatsApp)
- Neues modernes Rechnungsdesign mit verbesserter Typografie

### Geändert
- Version wird nun automatisch aus package.json geladen

## [1.5.0] - 2026-02-20

### Behoben
- Null-Rechnungen werden nicht mehr in offenen Rechnungen gezählt
- Nuki PIN wird beim Zurücksetzen des Formulars automatisch gelöscht
- Rechnungen können jetzt in der Gästedetailansicht gelöscht werden
- Dashboard-Statistiken aktualisieren sich automatisch nach Änderungen

## [1.4.0] - 2026-02-19

### Behoben
- Einstellungen gehen nicht mehr verloren beim Speichern
- Merge mit existierenden Settings implementiert
- Nuki-Cleanup funktioniert jetzt auch für Buchungen ohne gespeicherte auth_id
- Total Amount wird korrekt berechnet beim Bot-Rechnungserstellen
- Top-Gäste zeigt nur noch aktive Gäste an

## [1.3.0] - 2026-02-18

### Behoben
- Nuki PIN kann jetzt gelöscht werden, auch ohne gespeicherte auth_id
- Live Lookup per PIN-Code implementiert
- Nuki authId wird nach PIN-Erstellung korrekt abgerufen via GET /auth
- Archiv-Modal entfernt, Archive-Funktionen in Gäste-Ansicht integriert

## [1.2.0] - 2026-02-17

### Hinzugefügt
- Nuki PIN-Verwaltung direkt in der Gästedetailansicht
- Archiv-Funktionen in Gäste-Ansicht
- Live Auto-Refresh für Rechnungsvorschau

### Behoben
- Rechnungsbetrag 0€ wurde korrigiert
- PDF-Download funktioniert wieder
- Telegram Email-Versand repariert
- Nuki PIN in Gästeansicht wird korrekt angezeigt

## [1.1.0] - 2026-02-16

### Behoben
- Telegram Re-Registrierung nach Ablehnung möglich
- Hard Delete implementiert
- Persistente Einstellungen: kein Datenverlust mehr
- WhatsApp Status Badge funktioniert
- Telegram Revoke-Funktion repariert
- Live Polling verbessert

## [1.0.0] - 2026-02-15

### Hinzugefügt
- Initiale Version der Ferienwohnung-Rechnungsverwaltung
- Rechnungserstellung mit Positionsverwaltung
- Gästeverwaltung mit Detailansicht
- Dashboard mit Statistiken und Charts
- Nuki Smart Lock Integration
- WhatsApp & Telegram Integration
- Paperless-ngx Integration
- E-Mail Versand via SMTP
- Automatische Buchungsimporte via iCal
- PDF-Generierung für Rechnungen
- Mehrwertsteuer-Berechnung (optional Kleinunternehmer-Regelung)
