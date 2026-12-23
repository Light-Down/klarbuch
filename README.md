# Klarbuch

Lokale Buchhaltung für Einzelunternehmer (Kleinunternehmer nach § 19 UStG): Rechnungen, Buchungen,
Belege, Bankabgleich, Steuerschätzung. Läuft mit Node ≥ 24 und SQLite auf dem eigenen Rechner oder Server.

## Starten

```bash
npm install
cp owner.example.json owner.local.json   # eigene Angaben eintragen
npm run build                            # Server-Teil und neue Oberfläche
npm run dev
```

## Neue Oberfläche

Die Hauptadresse öffnet die neue Oberfläche unter `/neu` (TypeScript, React, Vite). Die alte bleibt unter `/alt` erreichbar.
Quelltext und Anleitung: [`web/`](web/README.md).

## Tests

```bash
npm run test:all
```

## Was nicht im Repo liegt

Daten, Belege, Sicherungen, Zugänge und die eigene Konfiguration bleiben lokal (siehe `.gitignore`).
Zugänge (API-Schlüssel, Passwörter) liegen im Zugangsspeicher des Geräts, persönliche Angaben in
`owner.local.json`. Ohne diese Datei startet die App mit neutralen Werten.

Rollout auf einen eigenen Server: `scripts/rollout-fuji.sh <kurzname>` (gibt `owner.local.json` mit;
SSH-Ziele stehen dort unter `deployHosts` oder in `KLARBUCH_DEPLOY_HOSTS`). Läuft auf dem Mac oder direkt auf dem
Server; die neue Oberfläche wird dabei vorher gebaut, übertragen werden nur die fertigen Dateien.
