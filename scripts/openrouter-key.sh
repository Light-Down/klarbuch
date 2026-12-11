#!/bin/bash
# OpenRouter-Schlüssel für die Jev-Vorstufe in die laufende Buchhaltung eintragen.
#   scripts/openrouter-key.sh                  – Schlüssel eintragen
#   scripts/openrouter-key.sh --modus vergleich – Schlüssel eintragen und den 14-Tage-Vergleich starten
#   (Modi: aus | vergleich | an)
# Der Schlüssel wird verdeckt abgefragt und nur über stdin weitergegeben: er steht weder in der Shell-History
# noch in der Prozessliste, noch in einer Datei oder einem Log. Gespeichert wird er im Zugangsspeicher der Buchhaltung.
# Weg: Mac-Tunnel http://127.0.0.1:8787 (→ Fuji). Ist der Tunnel nicht da, direkt per ssh auf den Fuji.
set -euo pipefail

PORT="${KLARBUCH_PORT:-8787}"
BASE="http://127.0.0.1:$PORT"
HOST="${KLARBUCH_HOST:-heimserver}"
MODE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --modus|--mode) MODE="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "Unbekannte Angabe: $1 (erlaubt: --modus aus|vergleich|an)"; exit 1 ;;
  esac
done
case "$MODE" in ""|aus|vergleich|an) ;; *) echo "Modus muss aus, vergleich oder an sein."; exit 1 ;; esac

# Ein Aufruf an /api/local/ai/vorstufe: lokal über den Tunnel, sonst per ssh auf dem Fuji (Body immer über stdin).
call() { # call GET|POST
  if curl -s -m 3 -o /dev/null "$BASE/api/local/status" 2>/dev/null; then
    if [ "$1" = POST ]; then
      curl -sS -m 20 -X POST -H "Origin: $BASE" -H 'Content-Type: application/json' --data-binary @- "$BASE/api/local/ai/vorstufe"
    else
      curl -sS -m 20 "$BASE/api/local/ai/vorstufe"
    fi
  else
    if [ "$1" = POST ]; then
      ssh "$HOST" "curl -sS -m 20 -X POST -H 'Origin: http://127.0.0.1:8787' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:8787/api/local/ai/vorstufe"
    else
      ssh "$HOST" "curl -sS -m 20 http://127.0.0.1:8787/api/local/ai/vorstufe"
    fi
  fi
}

printf 'OpenRouter-Schlüssel einfügen (die Eingabe bleibt unsichtbar), dann Enter: '
IFS= read -rs KEY; echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
if [ -z "$KEY" ]; then echo "Kein Schlüssel eingegeben, nichts geändert."; exit 1; fi
case "$KEY" in sk-or-*) ;; *) printf 'Hinweis: OpenRouter-Schlüssel beginnen normalerweise mit sk-or-. Trotzdem speichern? [j/N] '; read -r OK; [ "$OK" = j ] || { unset KEY; echo "Abgebrochen."; exit 1; } ;; esac

# JSON sicher bauen (der Schlüssel enthält nur a-z, 0-9, - und _; zur Sicherheit trotzdem maskieren)
ESC="$(printf '%s' "$KEY" | sed 's/\\/\\\\/g; s/"/\\"/g')"
unset KEY
if [ -n "$MODE" ]; then BODY="{\"apiKey\":\"$ESC\",\"mode\":\"$MODE\"}"; else BODY="{\"apiKey\":\"$ESC\"}"; fi
unset ESC
OUT="$(printf '%s' "$BODY" | call POST)" || { unset BODY; echo "Speichern hat nicht geklappt."; exit 1; }
unset BODY
case "$OUT" in *'"ok":true'*) echo "Gespeichert." ;; *) echo "Speichern hat nicht geklappt: $OUT"; exit 1 ;; esac

echo "Stand der Vorstufe:"
call GET | python3 -c 'import json,sys; d=json.load(sys.stdin); print("  Modus:", d.get("mode")); print("  Modell:", d.get("model")); print("  Schlüssel hinterlegt:", "ja" if d.get("hasKey") else "nein")'
