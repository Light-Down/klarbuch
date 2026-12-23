# Neue Oberfläche von Klarbuch

TypeScript, React, Vite und TanStack Query. Läuft unter `/neu`, die Hauptadresse leitet dorthin; die alte Seite liegt unter `/alt`, auf demselben Server und mit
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
node scripts/messen-neu.mjs /tmp/tempo.json     # Tempo am gedrosselten Handy mit vielen erfundenen Daten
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

## Tempo

- **Start:** `src/start/start.js` setzt Hell/Dunkel und fordert die ersten Daten an, bevor das Programm geladen ist.
  `local-neu.mjs` trägt beim Ausliefern die Dateien des gewünschten Bildschirms zum Vorladen ein (`bildschirme.json` aus dem Build).
  Die übrigen Bildschirme lädt die Oberfläche in Ruhe nach oder beim Antippen.
- **Dateien** unter `/neu/assets/` haben einen Namen mit Prüfsumme und bleiben dauerhaft im Browser; `index.html` wird immer
  geprüft. Alles liegt schon gepackt neben dem Original (`.br`, `.gz`). Es gibt bewusst keinen Service Worker.
- **Daten:** `api()` schickt `X-Klarbuch-Ansicht: neu`. Damit packt der Server die Antworten, und reine Lesewege aus
  `local-lesen.mjs` warten nicht in der Warteschlange. Dort steht auch, wann ein Weg in die Liste darf.
- **Verbindung weg:** `src/lib/connection.ts` merkt es, `shell/Connection.tsx` zeigt es und lädt danach neu. Speichern und
  Senden wird nie von selbst wiederholt.

`tests/neu/tempo.mjs` hält die Grenzen fest: Größen, Zwischenspeicher, Zahl der Abrufe, Reaktion beim Antippen.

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

Damit alles gleich aussieht und sich gleich bedient:

- Seitenkopf: `PageHead`. Höchstens ein Hauptknopf, weitere Aktionen in `more` (am Handy immer im Menü „Weitere Aktionen“).
  Reiter eines Bildschirms: `ScreenTabs`. Auswahl und Suche: erst `Segment`, dann `SearchField`, zusammen in `.filter-bar`.
- Dialoge: `Dialog`, links „Abbrechen“, rechts die Aktion. Eigene Blätter nutzen `useModal`. Beide tragen sich in den
  Verlauf ein, damit die Zurück-Taste zuerst das Blatt schließt.
- Anderer Aufbau am Rechner: `useWide()` statt eigener Abfragen der Fensterbreite.
- Kleinunternehmer-Grenzen und ihr Dialog: `src/screens/limits/`, überall dieselben Zahlen und Worte.
- Dateien (Belege, Rechnungen, Verträge) als `<a target="_blank">` verlinken oder mit `openFile` aus `lib/files.ts` öffnen. Am
  Handy erscheinen sie über der Seite mit „Zurück“ (`shell/FileViewer.tsx`): Als App vom Startbildschirm gäbe es sonst keinen Weg zurück.
- Fotos von Belegen gehen durch `screens/receipts/scan/Cropper.tsx`: Ecken im Browser erkennen (`detect.ts`, kleines Netz aus `scanic`,
  braucht `'wasm-unsafe-eval'` in den Sicherheitsregeln für `/neu`), gerade ziehen, als PDF mit einem JPEG ablegen. Der Server gibt der KI
  das Bild daraus (`scannedImage` in `local-receipt-ai.mjs`). `scanic` und `scanic-ml` nur zusammen aktualisieren. Test: `tests/neu/zuschnitt.mjs`.
- Untere Leiste, Breite und Dateien am Handy, neue und alte Ansicht: `tests/neu/handy-app.mjs`.
- Ganzer Ablauf am Handy: `tests/neu/ablauf.mjs`. Zurück-Taste und kurze Wege: `tests/neu/zurueck.mjs`.

Eigene Texte aus `owner.local.json` (`texts`) ersetzt der Server auch hier beim Ausliefern.
Es gibt einen Code-Stand für alle Umgebungen: keine Funktionen nur für die Testumgebung.
