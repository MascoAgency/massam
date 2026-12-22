#!/bin/sh
# Veri saklama temizliği (Vercel cron'unun yerine). Host crontab'dan günde bir çalışır:
#   0 3 * * * /opt/massam/cron-retention.sh >> /var/log/massam-cron.log 2>&1
set -e
ENV_FILE="${ENV_FILE:-/opt/massam/.env}"
SECRET=$(grep '^CRON_SECRET=' "$ENV_FILE" | cut -d= -f2- | tr -d '"')
[ -n "$SECRET" ] || { echo "CRON_SECRET bulunamadı"; exit 1; }
echo "$(date -Iseconds) retention:"
curl -fsS --max-time 300 -H "Authorization: Bearer $SECRET" http://127.0.0.1:3001/api/cron/retention
echo
