# Neue Oberfläche von Klarbuch

TypeScript, React, Vite und TanStack Query. Läuft unter `/neu` neben der alten Seite, auf demselben Server und mit
denselben `/api`-Wegen. Alte Skripte und Stylesheets werden hier nicht geladen. Der Server braucht nur die gebauten
Dateien aus `dist/web/`; die Werkzeuge stehen deshalb in einer eigenen `package.json`.

## Entwickeln

```bash
npm run build     # im Hauptordner: Server-Teil und Oberfläche bauen (installiert die Werkzeuge beim ersten Mal)
KLARBUCH_PROFILE=test npm run dev   # Testumgebung auf Port 8789, in einem eigenen Terminal
npm run dev:web   # Entwicklungsserver mit sofortiger Aktualisierung; liest Daten der Testumgebung auf Port 8789
node tests/neu-browser.mjs   # Browser-Test, braucht Chrome (sonst KLARBUCH_CHROME setzen)
```

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/shell/` | Rahmen: Navigation, Kopfzeile, Umgebung, Hell/Dunkel, Zahlen an der Navigation |
| `src/screens/<name>/` | je Bildschirm ein Ordner |
| `src/api/` | Datentypen und lesender Zugriff auf `/api` |
| `src/lib/` | Adressen, Darstellung, Datum |

Farben, Abstände und Schrift kommen beim Bauen aus dem Abschnitt „Tokens“ in `design2.css`, damit alte und neue
Ansicht gleich aussehen.

## Einen Bildschirm umziehen

1. Vorlage ansehen: `npm run fotos:alt` fotografiert alle alten Bildschirme mit erfundenen Daten (`output/fotos-alt/`).
2. Ordner `src/screens/<name>/` anlegen und in `src/screens/index.ts` eintragen. Die Navigation öffnet ihn dann hier
   statt in der alten Ansicht.
3. `tests/neu-browser.mjs` ergänzen.

Eigene Texte aus `owner.local.json` (`texts`) ersetzt der Server auch hier beim Ausliefern.
Es gibt einen Code-Stand für alle Umgebungen: keine Funktionen nur für die Testumgebung.
