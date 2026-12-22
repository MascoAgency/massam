#!/bin/sh
# Günlük veritabanı yedeği (medya dosyaları da veritabanında olduğu için hepsini kapsar).
#   30 2 * * * /opt/massam/backup-db.sh >> /var/log/massam-backup.log 2>&1
set -e
DIR="${BACKUP_DIR:-/opt/massam/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p "$DIR"
cd /opt/massam
FILE="$DIR/massam_$(date +%F_%H%M).dump"
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$FILE"
echo "$(date -Iseconds) yedek: $FILE ($(du -h "$FILE" | cut -f1))"
find "$DIR" -name 'massam_*.dump' -mtime +"$KEEP_DAYS" -delete
