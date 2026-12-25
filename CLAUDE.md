# Klarbuch

Lokale Buchhaltung für Kleinunternehmer (§ 19 UStG). Ein Node-Server mit SQLite, eine React-Oberfläche.
Läuft mit echten Finanzdaten: Richtige Beträge und unversehrte Daten gehen vor Tempo und Umfang.

Texte, Kommentare, Commits und Pull Requests sind auf Deutsch.

## Dieses Repository ist öffentlich

- Nie einchecken: Kundennamen, echte Umsätze und Beträge, Kontodaten, Belege, Bildschirmfotos mit echten Daten, Schlüssel, Serveradressen.
- Persönliches steht in `owner.local.json` (nicht im git, Vorlage `owner.example.json`), gelesen über `server/app/owner.ts`. Neue persönliche Regeln dort als Feld anlegen, nicht im Code.
- Zugänge liegen im Zugangsspeicher (`secretVault` in `server/store/secrets.ts`), nie in Einstellungen oder Protokoll.
- Tests und Beispiele nur mit erfundenen Daten.
- Nur den eigenen Branch pushen, nie `git push --all` oder `--tags`.

## Befehle

Node ≥ 24 ist Pflicht. Im Hauptordner npm benutzen; `web/` hat eine eigene `package.json`.

```bash
npm ci
npm run build                     # Oberfläche; vor Browser-Tests nötig, dist/ liegt nicht im git
node tests/<name>.mjs             # ein Test
node tests/neu/<name>.mjs         # ein Bildschirm, im Browser
npm run test:all                  # bauen und alles ohne externe Dienste
npm run probe                     # App mit Beispieldaten, getrennt von echten Daten (Port 8796)
npm run typecheck                 # Server und Oberfläche
```

- Einzelne Tests mit `KLARBUCH_OWNER_CONFIG=owner.example.json` starten, sonst lesen sie die eigene `owner.local.json`. `test:all` macht das selbst.
- Browser- und PDF-Tests brauchen Chrome, sonst `KLARBUCH_CHROME` setzen. Als root (Container) auf ein kleines Skript zeigen lassen, das Chrome mit `--no-sandbox` startet.
- `tests/payment-statement.mjs` braucht Python mit `pypdf`, sonst `KLARBUCH_PYTHON` setzen.
- Die Probe liest `owner.local.json` und `Anleitung.local.txt` mit, wenn es sie gibt.
- Server-Tests starten Klarbuch mit `klarbuch(…)` aus `tests/fixtures/klarbuch.mjs`, Browser-Tests mit `neuTest(…)` aus `tests/fixtures/neu.mjs`. Dort gibt es auch Beispielbuchungen, Wegwerf-Ordner und Zugangsspeicher.
- Neue Tests in `tests/` und `tests/neu/` laufen von selbst mit. Auswahl mit Muster: `node scripts/run-tests.mjs 'bank|match'`.

## Was wo liegt

| Ort | Inhalt |
| --- | --- |
| `web/src/` | Oberfläche unter `/neu`. Aufbau und Bedienregeln: `web/README.md`, vor Änderungen dort lesen |
| `local-server.mjs` | Nur der Einstieg, lädt `server/app/main.ts`. Name und Ort bleiben, die Dienste starten diese Datei |
| `server/app/` | `main` (Port, Zugriffsschutz, Warteschlange, Zeitpläne), `services` (verdrahtet alles, eigene `/api/local/…`), `worker` (übrige `/api/…`), `web` (liefert die Oberfläche) |
| `server/store/`, `drizzle/` | SQLite und Dateien (`storage`), Ablage (`archive`), Sicherung und Wiederherstellen (`backup`, `restore`), Zugangsspeicher, ZIP, PDF, Jahresarchiv, Migrationen |
| `server/books/` | Buchungen, Anlagen, Berichte, Einnahmenübersicht, Zahlungskorrektur |
| `server/bank/` | Bankabruf und Buchungsvorschläge, Abgleich Beleg/Abbuchung/Buchung (`match`), feste Regeln (`rules`) |
| `server/receipts/` | Belege einlesen, Belege aus E-Mails, mehrere Belege vorhandenen Buchungen zuweisen (`batch`) |
| `server/ai/` | „Frag Klarbuch“, KI-Helfer, Sammelaufträge, Verbrauch |
| `server/tax/` | Einkommensteuer (alle Jahre, `TAX_RULES`), ELSTER-Hilfe, Kleinunternehmer-Grenzen |
| `server/invoices/` | Rechnungen, Rechnungsbild, E-Rechnung, PDF, Versand |
| `server/crm/` | Kunden, Verträge von der Website, Stripe-Zahlungen und Bezahllinks |
| `server/finance/` | Bereich Finanzen: Abos, Planung; liest Umsätze nur. `calc` rechnet ohne Node und läuft auch in der Oberfläche |

Viele Module erklären sich im Kommentar am Dateianfang. Den zuerst lesen.

**TypeScript im Server:** Node führt die Dateien direkt aus, ohne Bauen. Deshalb Importe mit Endung `.ts`, `import type` für Typen und keine `enum`, `namespace` oder Parameter-Eigenschaften. Zeilen aus der Datenbank haben den Typ `Row`, Fehler in `catch` liest `errorInfo(e)`, abgelehnt wird mit `fail(…)`. `dist/` ist erzeugt, nie von Hand ändern. Farben, Abstände und Schriften stehen in `web/src/ui/tokens.css`.

## Regeln beim Buchen

- Beträge sind ganze Cent. Das Datum ist der Tag in Berlin (`today()`, `berlinDate()`), nicht UTC.
- Das Bankkonto ist die Quelle der Wahrheit. Belege aus E-Mails werden vorgemerkt und erst mit der Abbuchung gebucht. Zwei Abbuchungen sind zwei Zahlungen, auch bei gleichem Betrag am selben Tag.
- Über Stripe zahlen nur Kunden. Gebucht wird jede Kundenzahlung mit ihrer Gebühr, nie die Auszahlung aufs Konto. `settlePayout` in `server/crm/stripe.ts` klärt mit Stripe, was in einer Auszahlung steckt, bucht Fehlendes nach und hakt den Eingang ab.
- Von allein wird nur gebucht, was eindeutig ist. Sonst schlägt Klarbuch etwas vor oder stellt eine Frage.
- Rechnungen melden sich erst, wenn sie dran sind: `plannedDay` in `web/src/lib/planned.ts` gilt für Navigation, Übersicht, Liste und Kundenakte. Ein Zahlungsplan (`server/invoices/plan.ts`) legt nur Entwürfe an, ausgestellt und gesendet wird von Hand.
- Bei anteiligen Buchungen steht „X €, davon N % geschäftlich“ im Vermerk; `grossOf` in `server/bank/match.ts` liest das. Wortlaut nicht ändern.
- Änderungen an Buchungen, Rechnungen und Zahlungen kommen ins Protokoll (`audit`). Buchungen werden mit Grund storniert, nicht aus der Datenbank gelöscht.
- Gespeichert wird mit `version`. Ist sie veraltet, lehnt der Server ab; das nicht umgehen.
- Speichern, Buchen und Senden nie von selbst wiederholen, wenn die Antwort ausbleibt. Sonst gehen Rechnungen doppelt raus.
- Steuerwerte und ELSTER-Zeilen gelten je Jahr und nur nach amtlicher Quelle. Fehlt ein Jahr, einen Eintrag ergänzen, nichts schätzen.

## Regeln im Server

- **Migrationen:** Angewandte Dateien in `drizzle/` nie ändern, der Server startet sonst nicht (Prüfsumme). Immer eine neue Datei anlegen. Einige Module legen ihre eigenen Tabellen beim Start selbst an.
- **Warteschlange:** Anfragen laufen nacheinander. Langsame Arbeit hält sonst das Speichern auf. Wann ein Leseweg daneben laufen darf, steht in `server/app/read-beside.ts`.
- **Datenbank merken:** `currentDb(store)` benutzen, nicht `store.sqlite` festhalten. Nach dem Wiederherstellen einer Sicherung ist es eine andere Verbindung.
- **Arbeitstage:** `server/app/worklog.ts` merkt sich bewusste Änderungen je Tag und Gerät. Neue Wege zum Bearbeiten dort eintragen, automatische Abrufe nie. Daraus macht `server/tax/home-office.ts` Vorschläge; gezählt wird nur, was bestätigt ist.
- **Zeitstempel und Zähler** von Abrufen gehören in `server/app/runtime.ts`, nicht in die Datenbank. Jede Änderung dort löst eine Sicherung aus.
- **Netz:** Der Server lauscht nur auf `127.0.0.1`. Prüfung von Host und Herkunft nicht lockern.
- **KI:** Summen rechnet Klarbuch, nie das Modell. Nachdenken zählt zu `max_tokens`, deshalb genug Platz lassen und `stop_reason` prüfen. Verbrauch über `server/ai/usage.ts` melden.
- **Abhängigkeiten** im Hauptordner sparsam halten: Ändern sie sich, bricht der Rollout ab, bis sie auf dem Server von Hand installiert sind.

## Umgebungen und Rollout

Live (Port 8787) und Testumgebung (8789, `KLARBUCH_PROFILE=test`) nutzen denselben Code, nur die Daten sind getrennt. Keine Funktionen nur für eine Umgebung einbauen. Verschieden sind allein die Schutzgrenzen: Bankabruf und Vertragsabgleich nur live, Stripe im Test nur Sandbox, kein Versand aus einer Testumgebung mit übernommenen echten Daten.

`scripts/rollout-fuji.sh <kurzname>` bringt den eingecheckten Stand auf den Server und startet erst Test, dann Live neu. Es wirkt auf die echte Buchhaltung: nur mit ausdrücklichem Auftrag, nach grünen Tests und vom aktuellen `main`. Am Ende nennt es den Rückweg.

## Vor dem Pull Request

- Passende Tests einzeln laufen lassen, bei Änderungen an Server oder gemeinsamen Bausteinen `npm run test:all`.
- Oberfläche am Handy (390 px) und am Rechner ansehen, hell und dunkel: `node scripts/fotos-neu.mjs <ordner> <bildschirm>`. Die App wird viel am Handy benutzt.
- Ändert sich, was hier steht, diese Datei im selben Pull Request anpassen. Kurz halten.
