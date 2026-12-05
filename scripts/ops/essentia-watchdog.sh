#!/usr/bin/env bash
# essentia-watchdog.sh: every 10 minutes, ON THE VPS (installed at /usr/local/sbin/essentia-watchdog.sh,
# scheduled by essentia-watchdog.timer), checks what would hurt the site and says so. It does not depend on
# Coolify. Read only: it changes nothing.
#
# CHECKS
#   containers   every supabase-* container is `healthy`
#   disk         `/` is under 80 % full
#   memory       at least 500 MB available
#   backup       /var/backups/essentia/LAST_OK is under 26 hours old
#   certificate  the API domain's certificate has more than 10 days left
#   gateway      the PUBLIC key is refused on /auth/v1/settings with 403. If it is answered 200 the gateway
#                rule (plan, phase 1) is GONE (a Coolify redeploy rewrites kong.yml from its own copy), and the
#                public key can reach GoTrue again: this one is CRITICAL.
#   health       (optional) HEALTH_URL answers 200, e.g. https://www.essentiawellnessclub.com/api/health
#
# ALERTS: with /etc/essentia-backup/alert.env (mode 600) that sets ALERT_URL (and ALERT_STYLE=ntfy|json) the
# failing set is POSTed when it CHANGES, repeated every 12 h while it lasts, and a message says when it is all
# fine again. ntfy: the URL is the topic, the body is plain text. json: {"text": "..."} (Slack-compatible,
# Discord needs the /slack suffix on its webhook URL). Without the file, failures are only written to the
# journal (`journalctl -u essentia-watchdog`) and the unit FAILS, so `systemctl --failed` shows it.
#   essentia-watchdog.sh --selftest   sends a test message through the alert path and exits.
set -uo pipefail

API_DOMAIN="${API_DOMAIN:-supabase.essentiawellnessclub.online}"
ALERT_ENV=/etc/essentia-backup/alert.env
STATE_DIR=/var/lib/essentia-watchdog
mkdir -p "$STATE_DIR"

ALERT_URL="" ALERT_STYLE="ntfy" HEALTH_URL="${HEALTH_URL:-}"
# shellcheck disable=SC1090
[ -r "$ALERT_ENV" ] && . "$ALERT_ENV"

send() { # message
  [ -n "$ALERT_URL" ] || return 0
  if [ "$ALERT_STYLE" = json ]; then
    curl -s -m 15 -X POST -H 'Content-Type: application/json' -d "{\"text\": \"$1\"}" "$ALERT_URL" >/dev/null || true
  else
    curl -s -m 15 -X POST -H 'Title: Essentia VPS' -d "$1" "$ALERT_URL" >/dev/null || true
  fi
}

if [ "${1:-}" = "--selftest" ]; then
  send "Essentia VPS: prueba del aviso (todo bien, es solo una prueba)"
  echo "selftest sent to ${ALERT_URL:+the configured URL}${ALERT_URL:-nowhere: no alert.env}"
  exit 0
fi

FAILS=()
CRITICAL=0

# containers
for n in $(docker ps -a --format '{{.Names}}' | grep '^supabase-'); do
  s=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$n" 2>/dev/null || echo unknown)
  case "$s" in healthy | running) ;; *) FAILS+=("contenedor $(echo "$n" | sed -E 's/-[a-z0-9]{20,}$//'): $s") ;; esac
done
# disk and memory
used=$(df --output=pcent / | tail -1 | tr -dc '0-9')
[ "${used:-0}" -ge 80 ] && FAILS+=("disco al ${used} %")
avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "${avail:-0}" -lt 500 ] && FAILS+=("memoria disponible ${avail} MB")
# backup age
if [ -r /var/backups/essentia/LAST_OK ]; then
  age=$(( $(date +%s) - $(date -d "$(cat /var/backups/essentia/LAST_OK)" +%s 2>/dev/null || echo 0) ))
  [ "$age" -gt 93600 ] && FAILS+=("la última copia de seguridad tiene $((age / 3600)) h")
else
  FAILS+=("no hay marca de copia de seguridad (LAST_OK)")
fi
# certificate
end=$(echo | openssl s_client -servername "$API_DOMAIN" -connect "$API_DOMAIN:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
if [ -n "$end" ]; then
  left=$(( ($(date -d "$end" +%s) - $(date +%s)) / 86400 ))
  [ "$left" -le 10 ] && FAILS+=("el certificado de $API_DOMAIN caduca en $left días")
else
  FAILS+=("no se pudo leer el certificado de $API_DOMAIN")
fi
# gateway rule
KONG=$(docker ps --format '{{.Names}}' | grep '^supabase-kong' | head -1)
ANON=$(docker exec "$KONG" printenv SUPABASE_ANON_KEY 2>/dev/null || true)
if [ -n "$ANON" ]; then
  code=$(curl -s -o /dev/null -m 15 -w '%{http_code}' -H "apikey: $ANON" -H "Authorization: Bearer $ANON" "https://$API_DOMAIN/auth/v1/settings")
  if [ "$code" != 403 ]; then FAILS+=("CRÍTICO: la regla de la puerta NO está (la clave pública recibe $code en /auth/v1/settings)"); CRITICAL=1; fi
else
  FAILS+=("no se pudo leer la clave pública de Kong para comprobar la puerta")
fi
unset ANON
# optional web health
if [ -n "$HEALTH_URL" ]; then
  code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$HEALTH_URL")
  [ "$code" = 200 ] || FAILS+=("$HEALTH_URL responde $code")
fi

NOW=$(printf '%s\n' "${FAILS[@]:-}" | sed '/^$/d' | sort)
LAST=$(cat "$STATE_DIR/last" 2>/dev/null || true)
STAMP=$(cat "$STATE_DIR/last-sent" 2>/dev/null || echo 0)
if [ -z "$NOW" ]; then
  echo "ok"
  if [ -n "$LAST" ]; then send "Essentia VPS: todo vuelve a estar bien"; fi
  : > "$STATE_DIR/last"
  exit 0
fi
echo "FALLOS:"; echo "$NOW" | sed 's/^/  - /'
if [ "$NOW" != "$LAST" ] || [ $(( $(date +%s) - STAMP )) -gt 43200 ]; then
  send "Essentia VPS: $(echo "$NOW" | tr '\n' ';')"
  date +%s > "$STATE_DIR/last-sent"
fi
printf '%s\n' "$NOW" > "$STATE_DIR/last"
exit 1
