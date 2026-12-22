# MASSAM — Droplet + Docker ile canlıya alma

Akış: imaj **kendi bilgisayarında** derlenir → **Docker Hub**'a (özel depo) gönderilir → droplet yalnızca çeker ve çalıştırır.
Sunucuda iki container çalışır: `db` (Postgres 18) ve `app` (Next.js). Host'taki Nginx `127.0.0.1:3001`'e yönlendirir.
Medya dosyaları da veritabanında tutulduğu için tek kalıcı veri `pgdata` volume'udur.

---

## A. Bilgisayarında (bir kez)

### 1. Başlangıç migration'ını oluştur
Proje şimdiye kadar `db push` ile çalıştı; canlıda sürümlü migration kullanılacak.
```powershell
mkdir prisma\migrations\0_init
cmd /c "npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma\migrations\0_init\migration.sql"
```
(`cmd /c` bilerek kullanılıyor: PowerShell'in `>` yönlendirmesi dosyayı UTF-16 yazar, Postgres okuyamaz.)

### 2. Yerel veritabanı şemayla aynı mı?
Ayrı bir terminalde `npm run db:local` açıkken:
```powershell
npx prisma migrate diff --from-url "postgresql://postgres:postgres@localhost:5433/maskder" --to-schema-datamodel prisma/schema.prisma --exit-code
```
`No difference detected.` görmelisin. Fark çıkarsa önce `npm run db:push` ile yerel veritabanını eşitle.

### 3. Yerel verilerin yedeğini al
`npm run db:local` hâlâ açıkken:
```powershell
.\deploy\dump-local-db.ps1
```
Proje klasöründe `massam-yerel.dump` oluşur (`.gitignore` ve `.dockerignore` bunu dışarıda tutar).
Bağlantı reddedilirse (pg_hba hatası) bana yaz; yerel veritabanı yalnızca localhost'tan bağlantı kabul ediyor.

### 4. İmajı derle ve gönder
Docker Hub'da **özel (private)** bir `massam` deposu oluştur, sonra:
```powershell
docker login
.\deploy\build-push.ps1 -Tag 1.0.0 -Image DOCKERHUB_KULLANICI/massam
```

---

## B. Sunucuda (ilk kurulum)

### 1. Dosyaları kopyala
```powershell
ssh root@DROPLET_IP "mkdir -p /opt/massam"
scp deploy\docker-compose.yml deploy\.env.production.example deploy\cron-retention.sh deploy\backup-db.sh deploy\nginx-massam.conf massam-yerel.dump root@DROPLET_IP:/opt/massam/
```

### 2. `.env` dosyasını hazırla
```bash
cd /opt/massam
cp .env.production.example .env && chmod 600 .env
openssl rand -hex 24      # POSTGRES_PASSWORD (aynı değeri iki DATABASE_URL'e de yaz)
openssl rand -base64 32   # AUTH_SECRET
openssl rand -hex 32      # CRON_SECRET
nano .env
chmod +x cron-retention.sh backup-db.sh
```

### 3. Docker Hub'a giriş
Docker Hub → Account settings → Personal access tokens → **Read-only** token oluştur:
```bash
docker login -u DOCKERHUB_KULLANICI   # şifre yerine token
```

### 4. Veritabanını başlat ve yerel verileri yükle
```bash
docker compose pull
docker compose up -d db
docker compose ps                                   # db "healthy" olana kadar bekle
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl' < massam-yerel.dump
```

### 5. Migration geçmişini işaretle (baseline)
Tablolar yedekten geldiği için `0_init` migration'ı "uygulanmış" olarak işaretlenir; yoksa uygulama açılışta tabloları yeniden kurmaya çalışıp hata verir:
```bash
docker compose run --rm --no-deps --entrypoint prisma app migrate resolve --applied 0_init --schema ./prisma/schema.prisma
```

### 6. Uygulamayı başlat
```bash
docker compose up -d
docker compose logs -f app     # "[massam] prisma migrate deploy" → "No pending migrations" → "Ready" görmelisin
curl -I http://127.0.0.1:3001
```
`[açılış kontrolü] ... tanımlı değil` satırları çıkarsa `.env` eksiktir.

### 7. Nginx ve SSL
DNS: `massam.maskder.com` için droplet IP'sine bir **A kaydı** ekle.
```bash
echo 'proxy_cache_path /var/cache/nginx/massam levels=1:2 keys_zone=massam:10m max_size=500m inactive=7d use_temp_path=off;' > /etc/nginx/conf.d/massam-cache.conf
cp /opt/massam/nginx-massam.conf /etc/nginx/sites-available/massam
ln -s ../sites-available/massam /etc/nginx/sites-enabled/massam
nginx -t && systemctl reload nginx
certbot --nginx -d massam.maskder.com
```

### 8. Zamanlanmış görevler
`crontab -e` ile ekle:
```
30 2 * * * /opt/massam/backup-db.sh >> /var/log/massam-backup.log 2>&1
0 3 * * * /opt/massam/cron-retention.sh >> /var/log/massam-cron.log 2>&1
```

### 9. Temizlik
- Siteyi kontrol ettikten sonra `rm /opt/massam/massam-yerel.dump`
- Yönetim panelinden yerelde açılmış test/demo hesaplarını sil, yönetici şifrelerini değiştir.

---

## C. Güncelleme ve geri dönüş

```powershell
# bilgisayarında
.\deploy\build-push.ps1 -Tag 1.0.1 -Image DOCKERHUB_KULLANICI/massam
```
```bash
# sunucuda: .env içinde MASSAM_TAG="1.0.1" yap
cd /opt/massam && docker compose pull app && docker compose up -d app
```
Şema değiştiyse önce bilgisayarında `npx prisma migrate dev --name aciklama` (yerel db açıkken) çalıştır; container açılışta yeni migration'ı kendisi uygular.

**Geri dönüş:** `MASSAM_TAG`'i önceki sürüme çevir → `docker compose up -d app`. (Geri dönülen sürüm, yeni migration'ın şema değişikliğiyle uyumsuzsa veritabanını da yedekten dönmek gerekir.)

**Yedekten geri yükleme:**
```bash
docker compose stop app
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl' < backups/massam_TARIH.dump
docker compose start app
```
