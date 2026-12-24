#!/bin/bash
# Rollout des committeten Klarbuch-Stands auf den Fuji – ein Code-Ordner für Buchhaltung und Testumgebung.
#
#   scripts/rollout-fuji.sh <kurzname>        z. B. scripts/rollout-fuji.sh rechnungsliste
#
# Läuft auf dem Mac (über SSH) und direkt auf dem Fuji (dann ohne SSH, Ziel „lokal“).
#
# Ablauf:
#   0. Neue Oberfläche (web/) in einem Zwischenordner bauen. Der Code-Ordner auf dem Fuji bekommt nur die fertigen
#      Dateien (dist/web), nie den Quelltext, die Bauwerkzeuge oder deren node_modules.
#   1. Abbruch, wenn der git-Arbeitsbaum nicht sauber ist (übertragen wird genau der Commit HEAD).
#   2. Sicherung auf dem Fuji: Code-Ordner (ohne node_modules) und alle Unit-/Drop-in-Dateien nach
#      ~/.local/share/klarbuch/rollout-sicherung-<Datum_Uhrzeit>-<kurzname>.
#   3. rsync ohne --delete in den Code-Ordner (keine Daten, keine Zugänge, keine lokale Konfiguration).
#   4. Node auf dem Server prüfen: Der Server-Teil ist TypeScript und läuft ab Node 24 ohne Bauen.
#   5. Erst klarbuch-test, dann klarbuch neu starten (nie zwischen 23:25 und 23:40, Bankabruf 23:30).
#   6. Prüfen: / leitet weiter, HTTP 200 auf /neu/ und /api/local/status, environment.id, Anzahl Rechnungen/Buchungen
#      unverändert, keine Fehler im Journal seit dem Neustart.
#
# Beide Dienste laufen aus demselben Code-Ordner; nur die Daten (KLARBUCH_DATA_DIR, KLARBUCH_ARCHIVE_DIR,
# KLARBUCH_DRIVE_DIR) und die Unit-Einstellungen unterscheiden sich. Die Grenzen (Bankabruf nur Live,
# Vertragsabgleich nur Live, Stripe Sandbox/Live, Versandsperre bei echten Daten im Test) hängen an
# KLARBUCH_PROFILE und am Datenordner, nicht am Code-Ordner.
set -euo pipefail

NAME="${1:-}"
[[ "$NAME" =~ ^[a-z0-9-]+$ ]] || { echo "Aufruf: scripts/rollout-fuji.sh <kurzname> (nur a-z, 0-9, -)"; exit 2; }

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

# Server erreichen: SSH-Ziele der Reihe nach, aus KLARBUCH_DEPLOY_HOSTS oder "deployHosts" in owner.local.json.
OWNER_FILE="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/owner.local.json"
HOSTS="${KLARBUCH_DEPLOY_HOSTS:-}"
BASE='.local/share/klarbuch'
APP="$BASE/app"
# Direkt auf dem Fuji gestartet: kein SSH auf sich selbst.
if [ -z "$HOSTS" ] && [ "$(uname)" = Linux ] && [ -d "$HOME/$APP" ]; then HOSTS=lokal; fi
if [ -z "$HOSTS" ] && [ -f "$OWNER_FILE" ]; then
  HOSTS="$(python3 -c 'import json,sys;print(" ".join(json.load(open(sys.argv[1])).get("deployHosts",[])))' "$OWNER_FILE")"
fi
[ -n "$HOSTS" ] || { echo "Kein Server eingetragen (deployHosts in owner.local.json oder KLARBUCH_DEPLOY_HOSTS)."; exit 1; }
HOST=""
for h in $HOSTS; do
  if [ "$h" = lokal ]; then HOST=lokal; break; fi
  if ssh -o ConnectTimeout=6 -o BatchMode=yes "$h" true 2>/dev/null; then HOST="$h"; break; fi
done
[ -n "$HOST" ] || { echo "Server nicht erreichbar ($HOSTS)."; exit 1; }

# auf: Befehl auf dem Zielrechner im Heimordner ausführen. ZIEL: Anfang der rsync-Adresse.
if [ "$HOST" = lokal ]; then
  auf() { (cd "$HOME" && bash -c "$1"); }
  ZIEL="$HOME/"; PATH="$PATH:$HOME/$BASE/runtime"
else
  auf() { ssh "$HOST" "$1"; }
  ZIEL="$HOST:"
fi

# 1. Sauberer Arbeitsbaum
if [ -n "$(git status --porcelain)" ]; then
  echo "Abbruch: Der git-Arbeitsbaum ist nicht sauber. Erst committen oder beiseitelegen:"
  git status --short
  exit 1
fi
COMMIT="$(git rev-parse --short HEAD)"
echo "Rollout von $COMMIT ($(git log -1 --format=%s | cut -c1-80)) auf $HOST"

# Testdienst muss aus demselben Code-Ordner laufen, sonst trifft der Rollout nur die Buchhaltung.
TESTDIR="$(auf 'systemctl --user show klarbuch-test -p WorkingDirectory --value')"
case "$TESTDIR" in
  */.local/share/klarbuch/app) ;;
  *) echo "Hinweis: klarbuch-test läuft aus $TESTDIR, nicht aus dem gemeinsamen Code-Ordner. Bitte zuerst angleichen."; exit 1 ;;
esac

# Abhängigkeiten des Servers: Bei Änderungen nicht stillschweigend weitermachen. In package.json zählen nur die
# "dependencies"; Skripte und Entwicklungswerkzeuge dürfen sich ändern. web/package.json betrifft den Fuji nicht.
abhaengigkeiten() { python3 -c 'import hashlib,json,sys
text=sys.stdin.read()
print(json.dumps(json.loads(text).get("dependencies",{}),sort_keys=True) if sys.argv[1]=="package.json" else hashlib.sha256(text.encode()).hexdigest())' "$1"; }
for f in package.json package-lock.json; do
  l="$(git show "HEAD:$f" | abhaengigkeiten "$f")"
  r="$(auf "cat $APP/$f" | abhaengigkeiten "$f")"
  if [ "$l" != "$r" ]; then
    echo "Abbruch: Die Abhängigkeiten in $f unterscheiden sich vom Fuji. Erst dort im Code-Ordner 'npm install --omit=dev' einplanen."
    exit 1
  fi
done

# 4. Der Server-Teil ist TypeScript ohne Bauschritt. Das kann erst Node 24.
auf "$BASE/runtime/node -e 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)'" || { echo "Abbruch: Auf dem Fuji fehlt Node 24 oder neuer ($BASE/runtime/node)."; exit 1; }

# Exportierten Commit vorbereiten (genau HEAD, keine ungetrackten Dateien).
EXPORT="$(mktemp -d)"
trap 'rm -rf "$EXPORT"' EXIT
git archive HEAD | tar -x -C "$EXPORT"

# 0. Neue Oberfläche hier bauen, bevor auf dem Fuji irgendetwas geändert wird.
command -v npm >/dev/null || { echo "Abbruch: npm fehlt auf diesem Rechner. Die neue Oberfläche (web/) wird vor dem Übertragen hier gebaut."; exit 1; }
echo "Baue die neue Oberfläche …"
(cd "$EXPORT" && node scripts/build-web.mjs) || { echo "Abbruch: Die neue Oberfläche ließ sich nicht bauen. Auf dem Fuji wurde nichts geändert."; exit 1; }
[ -f "$EXPORT/dist/web/index.html" ] || { echo "Abbruch: dist/web/index.html fehlt nach dem Bauen."; exit 1; }
# Name des Hauptskripts mit Prüfsumme: daran erkennt die Prüfung am Ende, dass wirklich dieser Stand ausgeliefert wird.
NEU="$(basename "$(ls "$EXPORT"/dist/web/assets/index-*.js)")"

EXCLUDES=(--exclude=.git --exclude=node_modules --exclude=dist --exclude=/final --exclude=/docs
  --exclude=/website --exclude=/web --exclude=/output --exclude=/tmp --exclude=/mac --exclude=local-config.json
  --exclude=.local-data --exclude='.env' --exclude='.env.*' --exclude=.DS_Store --exclude='*.tar.gz'
  --exclude=contract-sync.json --exclude=online-sync.json --exclude=fuji-live --exclude=/runtime
  --exclude=private-credentials)

# Zählstände vorher (nur lesen).
zaehlen() {
  auf 'for port in 8787 8789; do
    s=$(curl -s -m 10 http://127.0.0.1:$port/api/local/status | python3 -c "import json,sys;print(json.load(sys.stdin)[\"environment\"][\"id\"])" 2>/dev/null || echo "?")
    i=$(curl -s -m 20 http://127.0.0.1:$port/api/invoices | python3 -c "import json,sys;print(len(json.load(sys.stdin)))" 2>/dev/null || echo "?")
    e=$(curl -s -m 20 http://127.0.0.1:$port/api/entries | python3 -c "import json,sys;print(len(json.load(sys.stdin)))" 2>/dev/null || echo "?")
    echo "$port $s $i $e"; done'
}
VORHER="$(zaehlen)"
echo "Vorher (Port Umgebung Rechnungen Buchungen):"; echo "$VORHER"

# 2. Sicherung
STAMP="$(date +%Y-%m-%d_%H%M%S)"
SICHERUNG="$BASE/rollout-sicherung-$STAMP-$NAME"
auf "set -e; mkdir -p $SICHERUNG/units; chmod 700 $SICHERUNG
  rsync -a --exclude=node_modules $APP/ $SICHERUNG/app/
  cp -a ~/.config/systemd/user/klarbuch.service ~/.config/systemd/user/klarbuch-test.service $SICHERUNG/units/
  for d in klarbuch.service.d klarbuch-test.service.d; do [ -d ~/.config/systemd/user/\$d ] && cp -a ~/.config/systemd/user/\$d $SICHERUNG/units/; done
  echo $COMMIT > $SICHERUNG/neuer-commit.txt"
echo "Sicherung: ~/$SICHERUNG"

# 3. Übertragen (ohne --delete)
# Persönliche Einstellungen stehen nicht im git und werden einzeln mitgegeben (auch bei Aufruf aus einem worktree).
OWNER="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/owner.local.json"
if [ -f "$OWNER" ]; then
  rsync -tp --checksum "$OWNER" "$ZIEL$APP/owner.local.json"
elif ! auf "test -f $APP/owner.local.json"; then
  echo "Abbruch: owner.local.json fehlt hier und auf dem Fuji (Vorlage: owner.example.json)."; exit 1
fi
for f in Anleitung.local.txt Anleitung.local.pdf; do
  if [ -f "$(dirname "$OWNER")/$f" ]; then rsync -t --checksum "$(dirname "$OWNER")/$f" "$ZIEL$APP/$f"; fi
done
echo "Geänderte Dateien:"
rsync -rlt --checksum -i "${EXCLUDES[@]}" "$EXPORT/" "$ZIEL$APP/" | { grep -v '^\.d\|^cd' || true; }
# Neue Oberfläche: erst die Dateien mit Prüfsumme im Namen, dann die Startseite, die auf sie zeigt. Ältere bleiben
# liegen, damit offene Fenster weiterlaufen und der Rückweg stimmt.
auf "mkdir -p $APP/dist/web/assets"
rsync -rlt --checksum "$EXPORT/dist/web/assets/" "$ZIEL$APP/dist/web/assets/"
rsync -rlt --checksum -i --exclude=/assets "$EXPORT/dist/web/" "$ZIEL$APP/dist/web/" | { grep -v '^\.d\|^cd' || true; }

# 5. Neustart, nicht im Fenster des Bankabrufs
warte_bankfenster() {
  while :; do
    hm=$(auf 'date +%H%M'); hm=$((10#$hm))
    if [ "$hm" -ge 2325 ] && [ "$hm" -le 2340 ]; then echo "Bankabruf-Fenster 23:25–23:40, warte 60 s …"; sleep 60; else break; fi
  done
}

pruefen() { # $1 Dienst, $2 Port, $3 erwartete Umgebung
  auf "svc=$1 port=$2 want=$3 neu=$NEU"' bash -s' <<'PRUEF'
set -u
for i in $(seq 1 60); do curl -s -m 3 -o /dev/null http://127.0.0.1:$port/api/local/status && break; sleep 1; done
ok=1
# Die Hauptadresse leitet auf die Oberfläche (302).
c0=$(curl -s -m 30 -o /dev/null -w '%{http_code}' http://127.0.0.1:$port/)
c3=$(curl -s -m 30 -o /dev/null -w '%{http_code}' http://127.0.0.1:$port/neu/)
c2=$(curl -s -m 30 -o /dev/null -w '%{http_code}' http://127.0.0.1:$port/api/local/status)
env=$(curl -s -m 30 http://127.0.0.1:$port/api/local/status | python3 -c 'import json,sys;print(json.load(sys.stdin)["environment"]["id"])' 2>/dev/null)
echo "$svc: / $c0, /neu/ $c3, /api/local/status $c2, environment $env"
[ "$c0" = 302 ] && [ "$c2" = 200 ] && [ "$c3" = 200 ] && [ "$env" = "$want" ] || ok=0
curl -s -m 30 http://127.0.0.1:$port/neu/ | grep -qF "$neu" || { echo "$svc: /neu/ liefert nicht den neuen Stand"; ok=0; }
since=$(systemctl --user show $svc -p ActiveEnterTimestampMonotonic --value)
pid=$(systemctl --user show $svc -p MainPID --value)
log=$(journalctl --user -u $svc --no-pager -o cat _PID=$pid 2>/dev/null; journalctl --user -u $svc --no-pager -o cat -p err --since "-3min" 2>/dev/null)
echo "$log" | grep -E '^(Daten|Ablage):' | sort -u
if echo "$log" | grep -E 'Error|Fehler beim|fehlgeschlagen|Cannot find|EADDRINUSE|Uncaught' | grep -v 'Klarbuch request error' ; then echo "$svc: Fehler im Journal"; ok=0; fi
[ $ok = 1 ]
PRUEF
}

VORSATZ="ssh $HOST"; [ "$HOST" = lokal ] && VORSATZ='bash -c'
ROLLBACK="Rückweg: $VORSATZ 'rsync -a ~/$SICHERUNG/app/ ~/$APP/ && cd ~/$APP && { [ ! -f build.mjs ] || ../runtime/node build.mjs; } && systemctl --user restart klarbuch-test klarbuch'"

warte_bankfenster
auf 'systemctl --user restart klarbuch-test'
if ! pruefen klarbuch-test 8789 test; then echo "Testumgebung läuft nicht sauber – Buchhaltung wird NICHT neu gestartet."; echo "$ROLLBACK"; exit 1; fi

warte_bankfenster
auf 'systemctl --user restart klarbuch'
if ! pruefen klarbuch 8787 main; then echo "Buchhaltung läuft nicht sauber!"; echo "$ROLLBACK"; exit 1; fi

# 6. Zählstände nachher
NACHHER="$(zaehlen)"
echo "Nachher (Port Umgebung Rechnungen Buchungen):"; echo "$NACHHER"
if [ "$VORHER" != "$NACHHER" ]; then echo "Achtung: Zählstände haben sich verändert (kann an gleichzeitigen Änderungen liegen)."; echo "$ROLLBACK"; exit 1; fi
echo "Fertig: $COMMIT läuft in Buchhaltung und Testumgebung. Sicherung ~/$SICHERUNG"
echo "$ROLLBACK"
