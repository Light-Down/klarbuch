# Neue Oberfläche von Klarbuch

TypeScript, React, Vite und TanStack Query. Läuft unter `/neu` neben der alten Seite, auf demselben Server und mit
denselben `/api`-Wegen. Alte Skripte und Stylesheets werden hier nicht geladen. Der Server braucht nur die gebauten
Dateien aus `dist/web/`; die Werkzeuge stehen deshalb in einer eigenen `package.json`.

## Entwickeln

```bash
npm run build     # im Hauptordner: Server-Teil und Oberfläche bauen (installiert die Werkzeuge beim ersten Mal)
KLARBUCH_PROFILE=test npm run dev   # Testumgebung auf Port 8789, in einem eigenen Terminal
npm run dev:web   # Entwicklungsserver mit sofortiger Aktualisierung; liest Daten der Testumgebung auf Port 8789
node tests/neu-browser.mjs   # Rahmen im Browser testen, braucht Chrome (sonst KLARBUCH_CHROME setzen)
node tests/neu/<name>.mjs    # Test eines Bildschirms
node scripts/fotos-neu.mjs /tmp/fotos entries   # Fotos Handy/Rechner, hell/dunkel; ohne Namen alle Bildschirme
```

Nur ausprobieren, getrennt von allen echten Daten: `npm run probe` startet auf Port 8796 mit eigenem Datenordner und Beispieldaten, `npm run probe -- --handy` gibt sie zusätzlich den eigenen Geräten über Tailscale frei.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/shell/` | Rahmen: Navigation, Kopfzeile, Umgebung, Hell/Dunkel, Zahlen an der Navigation |
| `src/screens/<name>/` | je Bildschirm ein Ordner |
| `src/ui/` | gemeinsame Bausteine: Knöpfe, Felder, Dialoge, Listen, Kennzahlen, Diagramm, Meldungen |
| `src/api/` | Zugriff auf `/api`: `useApi` zum Lesen, `api` und `useAction` zum Ändern |
| `src/lib/` | Adressen, Darstellung, Beträge, Datum |

Farben, Abstände und Schrift kommen beim Bauen aus dem Abschnitt „Tokens“ in `design2.css`, damit alte und neue
Ansicht gleich aussehen.

## Einen Bildschirm umziehen

1. Vorlage ansehen: `npm run fotos:alt` fotografiert alle alten Bildschirme mit erfundenen Daten (`output/fotos-alt/`).
2. Datei `src/screens/<name>/screen.tsx` mit einem `default`-Export anlegen, `<name>` wie in `src/shell/areas.tsx`
   (z. B. `screens/crm/leads/screen.tsx`). Sie wird von selbst eingetragen; die Navigation öffnet den Bildschirm dann hier
   statt in der alten Ansicht. Der Bildschirm bekommt `rest` (Teile der Adresse dahinter) und `query`.
3. Test `tests/neu/<name>.mjs` mit `neuTest` aus `tests/fixtures/neu.mjs`. Er läuft in `npm run test:all` von selbst mit.

Regeln: Datentypen und Hilfen eines Bildschirms liegen in seinem Ordner, nur mehrfach Genutztes kommt nach `src/ui/`,
`src/lib/` oder `src/api/types.ts`. Farben nur über Tokens (`var(--…)`), nie fest. Rückfragen über `confirm()`,
Meldungen über `toast()`. Beträge sind ganze Cent, Eingaben über `MoneyField`. Rechnungen ohne React in eine eigene
`.ts`-Datei, damit ein Node-Test sie direkt laden kann.

Eigene Texte aus `owner.local.json` (`texts`) ersetzt der Server auch hier beim Ausliefern.
Es gibt einen Code-Stand für alle Umgebungen: keine Funktionen nur für die Testumgebung.
