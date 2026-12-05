#!/usr/bin/env bash
# essentia-kong-guard.sh: every minute, ON THE VPS (installed at /usr/local/sbin/essentia-kong-guard.sh, run by
# essentia-kong-guard.timer): keeps the plan's gateway rule on Coolify's Kong file.
#
# WHY: the rule (no `auth-v1-open*` services, `auth-v1` open only to the `admin` group, so the public key
# cannot reach GoTrue) lives in kong.yml, and Coolify keeps its OWN copy of that file and rewrites it at every
# redeploy of the service. Without this, a redeploy would silently put the stock routes back. This script
# does not depend on anybody remembering to paste anything into Coolify.
#
# WHAT IT DOES: if the file on disk still has `auth-v1-open` services it closes them in place
# (essentia-close-gateway.py, the same edit as closeAuthGateway() in vps-replica.ts, compared byte for byte
# on the real file), restarts the Kong container (Kong renders kong.yml only at START) and tells the alert
# channel if there is one. If the file is not the template's shape it changes NOTHING and says so loudly.
# WHAT IT NEVER DOES: touch anything else, restart Kong when the file is already closed, or print a key.
# The exposure after a Coolify rewrite is at most one minute (the timer) plus Kong's restart.
set -uo pipefail

ALERT_URL="" ALERT_STYLE="ntfy"
# shellcheck disable=SC1091
[ -r /etc/essentia-backup/alert.env ] && . /etc/essentia-backup/alert.env
send() {
  [ -n "$ALERT_URL" ] || return 0
  if [ "$ALERT_STYLE" = json ]; then
    curl -s -m 15 -X POST -H 'Content-Type: application/json' -d "{\"text\": \"$1\"}" "$ALERT_URL" >/dev/null || true
  else
    curl -s -m 15 -X POST -H 'Title: Essentia VPS' -d "$1" "$ALERT_URL" >/dev/null || true
  fi
}

F=$(ls /data/coolify/services/*/volumes/api/kong.yml 2>/dev/null | head -1 || true)
[ -n "$F" ] && [ -f "$F" ] || exit 0
grep -q 'auth-v1-open' "$F" || exit 0

/usr/local/sbin/essentia-close-gateway.py "$F"
rc=$?
if [ "$rc" -eq 3 ]; then
  K=$(docker ps --format '{{.Names}}' | grep '^supabase-kong' | head -1 || true)
  [ -n "$K" ] && docker restart "$K" >/dev/null
  msg="la regla de la puerta se había perdido (kong.yml reescrito, probablemente por un redespliegue de Coolify) y se ha vuelto a poner; Kong reiniciado"
  logger -t essentia-kong-guard "$msg"
  send "Essentia VPS: $msg"
elif [ "$rc" -ne 0 ]; then
  msg="CRÍTICO: kong.yml tiene las rutas /auth/v1 abiertas y NO tiene la forma de la plantilla: hay que cerrarlas a mano (plan, fase 1)"
  logger -t essentia-kong-guard "$msg"
  send "Essentia VPS: $msg"
  exit 1
fi
exit 0
