# Logos

Das Klarbuch-Signet ist ein offenes Buch, dessen rechte Seite mit dem Buchrücken ein **K** bildet. Ein umblätterndes violettes Blatt und das violette Band zeigen Bewegung: Geld, das sauber verbucht wird.

| Datei | Wofür |
|---|---|
| `klarbuch-logo-horizontal-dark.svg` | Logo mit Schriftzug auf dunklem Grund (Login, Berichte-PDF dunkel, Website) |
| `klarbuch-logo-horizontal-light.svg` | Logo mit Schriftzug auf hellem Grund (PDF-Berichte, Rechnungsfuß „erstellt mit“, Light-Theme) |
| `klarbuch-signet-dark.svg` | Signet auf dunklem Grund, Seiten weiß |
| `klarbuch-signet-dark-glow.svg` | Signet mit violettem Leuchten; nur für große Auftritte auf dunklem Grund (Splash, Login) |
| `klarbuch-signet-light.svg` | Signet auf hellem Grund, Seiten in Tinte (`text` Light) |
| `klarbuch-signet-mono-white.svg` / `-mono-black.svg` | Einfarbig; das Band ist ausgespart. Für Stempel, Prägung, einfarbigen Druck |
| `klarbuch-appicon.svg`, `klarbuch-appicon-1024.png` | App-Icon / Kachel: `surface` Dark, Rand `border`, Signet mit Leuchten |
| `klarbuch-favicon.svg` | Favicon und Größen unter 24px: vereinfacht ohne Blätter und Deckel |

**Farben:** Auf Dunkel Seiten `#ffffff`, Blatt links `#c9c4d6` (nur im Logo), Violett `primary` Dark `#a47cff`. Auf Hell Seiten `text` `#17131f`, Blatt `#8f86a8`, Violett `primary` Light `#6d3df0`. Die Tönung unter dem Band ist der einzige Verlauf im System.

**Schriftzug:** „KLARBUCH“ in Geist Bold, Versalien, als Pfad (keine Schrift nötig). Unterzeile „Finanz- & Buchhaltungs-App“ in Geist Medium, Satzschreibung, `text-muted`.

**Regeln:**
- Schutzraum rundum: ein Viertel der Signethöhe. Nichts ragt hinein.
- Mindestgröße: Signet 24px, Logo mit Schriftzug 120px breit. Darunter das Favicon.
- In der App-Kopfleiste steht das Signet 28px groß links vor den Bereichen, ohne Leuchten, in den Theme-Farben (`text`, `text-muted`, `primary`).
- Leuchten nur auf dunklem Grund und nur einmal pro Bildschirm.
- Nicht umfärben, drehen, verzerren, mit Schatten oder weiteren Verläufen versehen, nicht auf unruhige Fotos setzen. Die Unterzeile nicht in Versalien setzen.

## Einbau in die App

```html
<link rel="icon" href="/brand/logo/klarbuch-favicon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/logo/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/brand/logo/apple-touch-icon-180.png">
<meta name="theme-color" content="#0b0a12">
```

Web-App-Manifest (`/brand/manifest.webmanifest`): `icon-192.png` und `icon-512.png` (Hintergrundfarbe `#0b0a12`). Für iOS/macOS-Apps `klarbuch-appicon-ios-1024.png` (quadratisch, das System rundet selbst).

Die Glow-PNGs (App-Icon, `klarbuch-signet-dark-glow-512.png`) haben das Leuchten eingerechnet; die SVGs erzeugen es per Filter im Browser.
