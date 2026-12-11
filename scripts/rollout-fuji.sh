#!/bin/bash
# Rollout des committeten Klarbuch-Stands auf den Fuji – ein Code-Ordner für Buchhaltung und Testumgebung.
#
#   scripts/rollout-fuji.sh <kurzname>        z. B. scripts/rollout-fuji.sh rechnungsliste
#
# Ablauf:
#   1. Abbruch, wenn der git-Arbeitsbaum nicht sauber ist (übertragen wird genau der Commit HEAD).
#   2. Sicherung auf dem Fuji: Code-Ordner (ohne node_modules) und alle Unit-/Drop-in-Dateien nach
#      ~/.local/share/klarbuch/rollout-sicherung-<Datum_Uhrzeit>-<kurzname>.
#   3. rsync ohne --delete in den Code-Ordner (keine Daten, keine Zugänge, keine lokale Konfiguration).
#   4. Bauen mit runtime/node build.mjs.
#   5. Erst klarbuch-test, dann klarbuch neu starten (nie zwischen 23:25 und 23:40, Bankabruf 23:30).
#   6. Prüfen: HTTP 200 auf / und /api/local/status, environment.id, Anzahl Rechnungen/Buchungen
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
if [ -z "$HOSTS" ] && [ -f "$OWNER_FILE" ]; then
  HOSTS="$(python3 -c 'import json,sys;print(" ".join(json.load(open(sys.argv[1])).get("deployHosts",[])))' "$OWNER_FILE")"
fi
[ -n "$HOSTS" ] || { echo "Kein Server eingetragen (deployHosts in owner.local.json oder KLARBUCH_DEPLOY_HOSTS)."; exit 1; }
HOST=""
for h in $HOSTS; do
  if ssh -o ConnectTimeout=6 -o BatchMode=yes "$h" true 2>/dev/null; then HOST="$h"; break; fi
done
[ -n "$HOST" ] || { echo "Server nicht erreichbar ($HOSTS)."; exit 1; }

BASE='.local/share/klarbuch'
APP="$BASE/app"

# 1. Sauberer Arbeitsbaum
if [ -n "$(git status --porcelain)" ]; then
  echo "Abbruch: Der git-Arbeitsbaum ist nicht sauber. Erst committen oder beiseitelegen:"
  git status --short
  exit 1
fi
COMMIT="$(git rev-parse --short HEAD)"
echo "Rollout von $COMMIT ($(git log -1 --format=%s | cut -c1-80)) auf $HOST"

# Testdienst muss aus demselben Code-Ordner laufen, sonst trifft der Rollout nur die Buchhaltung.
TESTDIR="$(ssh "$HOST" 'systemctl --user show klarbuch-test -p WorkingDirectory --value')"
case "$TESTDIR" in
  */.local/share/klarbuch/app) ;;
  *) echo "Hinweis: klarbuch-test läuft aus $TESTDIR, nicht aus dem gemeinsamen Code-Ordner. Bitte zuerst angleichen."; exit 1 ;;
esac

# Abhängigkeiten: Bei geänderter package.json/package-lock.json nicht stillschweigend weitermachen.
for f in package.json package-lock.json; do
  l="$(git show HEAD:$f | shasum -a 256 | cut -d' ' -f1)"
  r="$(ssh "$HOST" "sha256sum $APP/$f 2>/dev/null | cut -d' ' -f1")"
  if [ "$l" != "$r" ]; then
    echo "Abbruch: $f unterscheidet sich vom Fuji. Erst dort im Code-Ordner 'npm install --omit=dev' einplanen."
    exit 1
  fi
done

# Exportierten Commit vorbereiten (genau HEAD, keine ungetrackten Dateien).
EXPORT="$(mktemp -d)"
trap 'rm -rf "$EXPORT"' EXIT
git archive HEAD | tar -x -C "$EXPORT"

EXCLUDES=(--exclude=.git --exclude=node_modules --exclude=dist --exclude=/final --exclude=/docs
  --exclude=/website --exclude=/output --exclude=/tmp --exclude=/mac --exclude=local-config.json
  --exclude=.local-data --exclude='.env' --exclude='.env.*' --exclude=.DS_Store --exclude='*.tar.gz'
  --exclude=contract-sync.json --exclude=online-sync.json --exclude=fuji-live --exclude=/runtime
  --exclude=private-credentials)

# Zählstände vorher (nur lesen).
zaehlen() {
  ssh "$HOST" 'for port in 8787 8789; do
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
ssh "$HOST" "set -e; mkdir -p $SICHERUNG/units; chmod 700 $SICHERUNG
  rsync -a --exclude=node_modules $APP/ $SICHERUNG/app/
  cp -a ~/.config/systemd/user/klarbuch.service ~/.config/systemd/user/klarbuch-test.service $SICHERUNG/units/
  for d in klarbuch.service.d klarbuch-test.service.d; do [ -d ~/.config/systemd/user/\$d ] && cp -a ~/.config/systemd/user/\$d $SICHERUNG/units/; done
  echo $COMMIT > $SICHERUNG/neuer-commit.txt"
echo "Sicherung: ~/$SICHERUNG"

# 3. Übertragen (ohne --delete)
# Persönliche Einstellungen stehen nicht im git und werden einzeln mitgegeben (auch bei Aufruf aus einem worktree).
OWNER="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/owner.local.json"
if [ -f "$OWNER" ]; then
  rsync -tp --checksum "$OWNER" "$HOST:$APP/owner.local.json"
elif ! ssh "$HOST" "test -f $APP/owner.local.json"; then
  echo "Abbruch: owner.local.json fehlt hier und auf dem Fuji (Vorlage: owner.example.json)."; exit 1
fi
for f in Anleitung.local.txt Anleitung.local.pdf; do
  if [ -f "$(dirname "$OWNER")/$f" ]; then rsync -t --checksum "$(dirname "$OWNER")/$f" "$HOST:$APP/$f"; fi
done
echo "Geänderte Dateien:"
rsync -rlt --checksum -i "${EXCLUDES[@]}" "$EXPORT/" "$HOST:$APP/" | grep -v '^\.d\|^cd' || true

# 4. Bauen
ssh "$HOST" "cd $APP && ../runtime/node build.mjs"

# 5. Neustart, nicht im Fenster des Bankabrufs
warte_bankfenster() {
  while :; do
    hm=$(ssh "$HOST" 'date +%H%M'); hm=$((10#$hm))
    if [ "$hm" -ge 2325 ] && [ "$hm" -le 2340 ]; then echo "Bankabruf-Fenster 23:25–23:40, warte 60 s …"; sleep 60; else break; fi
  done
}

pruefen() { # $1 Dienst, $2 Port, $3 erwartete Umgebung
  ssh "$HOST" "svc=$1 port=$2 want=$3"' bash -s' <<'PRUEF'
set -u
for i in $(seq 1 60); do curl -s -m 3 -o /dev/null http://127.0.0.1:$port/api/local/status && break; sleep 1; done
ok=1
c1=$(curl -s -m 30 -o /dev/null -w '%{http_code}' http://127.0.0.1:$port/)
c2=$(curl -s -m 30 -o /dev/null -w '%{http_code}' http://127.0.0.1:$port/api/local/status)
env=$(curl -s -m 30 http://127.0.0.1:$port/api/local/status | python3 -c 'import json,sys;print(json.load(sys.stdin)["environment"]["id"])' 2>/dev/null)
echo "$svc: / $c1, /api/local/status $c2, environment $env"
[ "$c1" = 200 ] && [ "$c2" = 200 ] && [ "$env" = "$want" ] || ok=0
since=$(systemctl --user show $svc -p ActiveEnterTimestampMonotonic --value)
pid=$(systemctl --user show $svc -p MainPID --value)
log=$(journalctl --user -u $svc --no-pager -o cat _PID=$pid 2>/dev/null; journalctl --user -u $svc --no-pager -o cat -p err --since "-3min" 2>/dev/null)
echo "$log" | grep -E '^(Daten|Ablage):' | sort -u
if echo "$log" | grep -E 'Error|Fehler beim|fehlgeschlagen|Cannot find|EADDRINUSE|Uncaught' | grep -v 'Klarbuch request error' ; then echo "$svc: Fehler im Journal"; ok=0; fi
[ $ok = 1 ]
PRUEF
}

ROLLBACK="Rückweg: ssh $HOST 'rsync -a ~/$SICHERUNG/app/ ~/$APP/ && cd ~/$APP && ../runtime/node build.mjs && systemctl --user restart klarbuch-test klarbuch'"

warte_bankfenster
ssh "$HOST" 'systemctl --user restart klarbuch-test'
if ! pruefen klarbuch-test 8789 test; then echo "Testumgebung läuft nicht sauber – Buchhaltung wird NICHT neu gestartet."; echo "$ROLLBACK"; exit 1; fi

warte_bankfenster
ssh "$HOST" 'systemctl --user restart klarbuch'
if ! pruefen klarbuch 8787 main; then echo "Buchhaltung läuft nicht sauber!"; echo "$ROLLBACK"; exit 1; fi

# 6. Zählstände nachher
NACHHER="$(zaehlen)"
echo "Nachher (Port Umgebung Rechnungen Buchungen):"; echo "$NACHHER"
if [ "$VORHER" != "$NACHHER" ]; then echo "Achtung: Zählstände haben sich verändert (kann an gleichzeitigen Änderungen liegen)."; echo "$ROLLBACK"; exit 1; fi
echo "Fertig: $COMMIT läuft in Buchhaltung und Testumgebung. Sicherung ~/$SICHERUNG"
echo "$ROLLBACK"
