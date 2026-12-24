# Klarbuch

Lokale Buchhaltung für Kleinunternehmer (§ 19 UStG). Ein Node-Server mit SQLite, eine React-Oberfläche.
Läuft mit echten Finanzdaten: Richtige Beträge und unversehrte Daten gehen vor Tempo und Umfang.

Texte, Kommentare, Commits und Pull Requests sind auf Deutsch.

## Dieses Repository ist öffentlich

- Nie einchecken: Kundennamen, echte Umsätze und Beträge, Kontodaten, Belege, Bildschirmfotos mit echten Daten, Schlüssel, Serveradressen.
- Persönliches steht in `owner.local.json` (nicht im git, Vorlage `owner.example.json`), gelesen über `local-owner.mjs`. Neue persönliche Regeln dort als Feld anlegen, nicht im Code.
- Zugänge liegen im Zugangsspeicher (`secretVault` in `local-secrets.mjs`), nie in Einstellungen oder Protokoll.
- Tests und Beispiele nur mit erfundenen Daten.
- Nur den eigenen Branch pushen, nie `git push --all` oder `--tags`.

## Befehle

Node ≥ 24 ist Pflicht. Im Hauptordner npm benutzen; `web/` hat eine eigene `package.json`.

```bash
npm ci
npm run build                     # Server-Teil und Oberfläche; vor jedem Test nötig, dist/ liegt nicht im git
node tests/<name>.mjs             # ein Test
node tests/neu/<name>.mjs         # ein Bildschirm der neuen Oberfläche, im Browser
npm run test:all                  # bauen und alles ohne externe Dienste
npm run probe                     # App mit Beispieldaten, getrennt von echten Daten (Port 8796)
npm --prefix web run typecheck
```

- Einzelne Tests mit `KLARBUCH_OWNER_CONFIG=owner.example.json` starten, sonst lesen sie die eigene `owner.local.json`. `test:all` macht das selbst.
- Browser- und PDF-Tests brauchen Chrome, sonst `KLARBUCH_CHROME` setzen. Als root (Container) auf ein kleines Skript zeigen lassen, das Chrome mit `--no-sandbox` startet.
- Neue Tests in `tests/neu/` laufen von selbst mit, andere in `scripts/run-tests.mjs` eintragen.

## Was wo liegt

| Ort | Inhalt |
| --- | --- |
| `web/src/` | **Neue Oberfläche** unter `/neu`, Standard. Aufbau und Bedienregeln: `web/README.md`, vor Änderungen dort lesen |
| `app.html`, `*.js` und `*.css` im Hauptordner | Alte Oberfläche unter `/alt`. Neue Funktionen nur in `web/` |
| `local-server.mjs` | Einstieg: Port, Zugriffsschutz, Warteschlange, Zeitpläne |
| `local-services.mjs` | Verdrahtet die `local-*.mjs` und verteilt `/api/local/…`; Sicherungen |
| `worker.mjs` | Übrige `/api/…`: `ledger-server` (Buchungen), `invoices-v2` (Rechnungen), `assets-server` (Anlagen), `reports-server` (Berichte), `payments-correction` |
| `local-storage.mjs`, `drizzle/` | SQLite, Dateien, Migrationen |
| `local-bank.mjs`, `local-match.mjs`, `local-rules.mjs` | Bankabruf und Buchungsvorschläge, Abgleich Beleg/Abbuchung/Buchung, feste Regeln |
| `local-receipt-ai.mjs`, `local-mail-receipts.mjs`, `local-mail-rules.mjs` | Belege einlesen, Belege aus E-Mails |
| `local-ask*.mjs`, `local-ai-*.mjs` | „Frag Klarbuch“, KI-Helfer, Sammelaufträge, Verbrauch |
| `income-tax-2026.mjs`, `tax-elster*.mjs`, `elster-lines.mjs`, `tax-controls.mjs` | Einkommensteuer (alle Jahre, `TAX_RULES`), ELSTER-Hilfe, Kleinunternehmer-Grenzen |
| `invoice-*.mjs`, `einvoice.mjs`, `local-invoice-pdf.mjs`, `local-delivery.mjs` | Rechnungsbild, E-Rechnung, PDF, Versand |
| `local-crm.mjs`, `local-contract-sync.mjs`, `local-stripe.mjs`, `local-payment-links.mjs` | Kunden, Verträge von der Website, Stripe-Zahlungen und Bezahllinks |
| `local-finance.mjs` | Bereich Finanzen: Abos, Planung; liest Umsätze nur |

Viele Module erklären sich im Kommentar am Dateianfang. Den zuerst lesen.

**Erzeugte Dateien** nie von Hand ändern: `dist/`, `night-base.css`, `light-base.css`, `atelier-theme.js`. Die Farben, Abstände und Schriften beider Oberflächen kommen aus dem Abschnitt „Tokens“ in `design2.css`. `DESIGN.md` beschreibt noch das frühere Design „Atelier“ und gilt dafür nicht.

## Regeln beim Buchen

- Beträge sind ganze Cent. Das Datum ist der Tag in Berlin (`today()`, `berlinDate()`), nicht UTC.
- Das Bankkonto ist die Quelle der Wahrheit. Belege aus E-Mails werden vorgemerkt und erst mit der Abbuchung gebucht. Zwei Abbuchungen sind zwei Zahlungen, auch bei gleichem Betrag am selben Tag.
- Von allein wird nur gebucht, was eindeutig ist. Sonst schlägt Klarbuch etwas vor oder stellt eine Frage.
- Bei anteiligen Buchungen steht „X €, davon N % geschäftlich“ im Vermerk; `grossOf` in `local-match.mjs` liest das. Wortlaut nicht ändern.
- Änderungen an Buchungen, Rechnungen und Zahlungen kommen ins Protokoll (`audit`). Buchungen werden mit Grund storniert, nicht aus der Datenbank gelöscht.
- Gespeichert wird mit `version`. Ist sie veraltet, lehnt der Server ab; das nicht umgehen.
- Speichern, Buchen und Senden nie von selbst wiederholen, wenn die Antwort ausbleibt. Sonst gehen Rechnungen doppelt raus.
- Steuerwerte und ELSTER-Zeilen gelten je Jahr und nur nach amtlicher Quelle. Fehlt ein Jahr, einen Eintrag ergänzen, nichts schätzen.

## Regeln im Server

- **Migrationen:** Angewandte Dateien in `drizzle/` nie ändern, der Server startet sonst nicht (Prüfsumme). Immer eine neue Datei anlegen. Einige `local-*.mjs` legen ihre eigenen Tabellen beim Start selbst an.
- **Warteschlange:** Anfragen laufen nacheinander. Langsame Arbeit hält sonst das Speichern auf. Wann ein Leseweg daneben laufen darf, steht in `local-lesen.mjs`.
- **Datenbank merken:** `currentDb(store)` benutzen, nicht `store.sqlite` festhalten. Nach dem Wiederherstellen einer Sicherung ist es eine andere Verbindung.
- **Zeitstempel und Zähler** von Abrufen gehören in `local-runtime.mjs`, nicht in die Datenbank. Jede Änderung dort löst eine Sicherung aus.
- **Netz:** Der Server lauscht nur auf `127.0.0.1`. Prüfung von Host und Herkunft nicht lockern.
- **KI:** Summen rechnet Klarbuch, nie das Modell. Nachdenken zählt zu `max_tokens`, deshalb genug Platz lassen und `stop_reason` prüfen. Verbrauch über `local-ai-usage.mjs` melden.
- **Abhängigkeiten** im Hauptordner sparsam halten: Ändern sie sich, bricht der Rollout ab, bis sie auf dem Server von Hand installiert sind.

## Umgebungen und Rollout

Live (Port 8787) und Testumgebung (8789, `KLARBUCH_PROFILE=test`) nutzen denselben Code, nur die Daten sind getrennt. Keine Funktionen nur für eine Umgebung einbauen. Verschieden sind allein die Schutzgrenzen: Bankabruf und Vertragsabgleich nur live, Stripe im Test nur Sandbox, kein Versand aus einer Testumgebung mit übernommenen echten Daten.

`scripts/rollout-fuji.sh <kurzname>` bringt den eingecheckten Stand auf den Server und startet erst Test, dann Live neu. Es wirkt auf die echte Buchhaltung: nur mit ausdrücklichem Auftrag, nach grünen Tests und vom aktuellen `main`. Am Ende nennt es den Rückweg.

## Vor dem Pull Request

- Passende Tests einzeln laufen lassen, bei Änderungen an Server oder gemeinsamen Bausteinen `npm run test:all`.
- Oberfläche am Handy (390 px) und am Rechner ansehen, hell und dunkel: `node scripts/fotos-neu.mjs <ordner> <bildschirm>`. Die App wird viel am Handy benutzt.
- Ändert sich, was hier steht, diese Datei im selben Pull Request anpassen. Kurz halten.
