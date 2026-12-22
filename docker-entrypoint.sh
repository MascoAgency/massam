#!/bin/sh
# Container açılışı: önce bekleyen veritabanı migration'larını uygular, sonra uygulamayı başlatır.
# Migration'ları atlamak için: SKIP_MIGRATIONS=1
set -e

if [ "${SKIP_MIGRATIONS:-0}" != "1" ]; then
  echo "[massam] prisma migrate deploy"
  prisma migrate deploy --schema ./prisma/schema.prisma
fi

exec "$@"
