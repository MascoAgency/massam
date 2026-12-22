# MASSAM — Droplet + Docker ile canlıya alma

Akış: imaj **kendi bilgisayarında** derlenir → **Docker Hub**'a (özel depo) gönderilir → droplet yalnızca çeker ve çalıştırır.
Sunucuda iki container çalışır: `db` (Postgres 18) ve `app` (Next.js). Host'taki Nginx `127.0.0.1:3001`'e yönlendirir.
Medya dosyaları da veritabanında tutulduğu için tek kalıcı veri `pgdata` volume'udur.

Aşağıdaki adımlar doğrudan komutlarla yazılmıştır; `deploy/` altındaki `.ps1` / `.sh` dosyaları aynı işleri yapan isteğe bağlı kısayollardır.
Komutlarda `KULLANICI` Docker Hub kullanıcı adını, `DROPLET_IP` sunucunun adresini gösterir.

---

## A. Bilgisayarında (bir kez)

### 1. Başlangıç migration'ını oluştur
> Yapıldı: `prisma/migrations/0_init` depoda. Şema baştan değişmedikçe bu adım tekrarlanmaz.

```powershell
mkdir prisma\migrations\0_init
cmd /c "npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma\migrations\0_init\migration.sql"
```
(`cmd /c` bilerek kullanılıyor: PowerShell'in `>` yönlendirmesi dosyayı UTF-16 yazar, Postgres okuyamaz.)

### 2. Yerel veritabanını aç ve şemayla aynı mı kontrol et
Ayrı bir terminalde açık bırak:
```powershell
npm run db:local
```
Sonra:
```powershell
npx prisma migrate diff --from-url "postgresql://postgres:postgres@localhost:5433/maskder" --to-schema-datamodel prisma/schema.prisma --exit-code
```
`No difference detected.` görmelisin. Fark çıkarsa önce `npm run db:push` ile yerel veritabanını eşitle.

### 3. Yerel verilerin yedeğini al
Yerel veritabanı hâlâ açıkken (Docker Desktop çalışıyor olmalı):
```powershell
docker run --rm -e PGPASSWORD=postgres -v "${PWD}:/out" postgres:18-alpine pg_dump -h host.docker.internal -p 5433 -U postgres -d maskder --format=custom --no-owner --no-acl --schema=public -f /out/massam-yerel.dump
```
Proje klasöründe `massam-yerel.dump` oluşur (`.gitignore` ve `.dockerignore` bunu dışarıda tutar). İçeriğini kontrol etmek için:
```powershell
docker run --rm -v "${PWD}:/out" postgres:18-alpine pg_restore -l /out/massam-yerel.dump | Select-String "TABLE DATA"
```
Bu iş bitince yerel veritabanını açtığın terminalde `Ctrl+C` ile kapat.

### 4. İmajı derle ve gönder
Docker Hub'da **özel (private)** bir `massam` deposu oluştur, sonra:
```powershell
docker login
docker build --platform linux/amd64 -t KULLANICI/massam:1.0.0 -t KULLANICI/massam:latest .
docker push KULLANICI/massam:1.0.0
docker push KULLANICI/massam:latest
```
İmaj, derleme anında klasörde ne varsa onu alır; `prisma/migrations` içindeki migration'lar imaja bu sırada kopyalanır.

---

## B. Sunucuda (ilk kurulum)

Ön koşul: Docker (compose eklentisiyle), Nginx ve certbot kurulu.

### 1. Dosyaları kopyala
Bilgisayarında:
```powershell
ssh root@DROPLET_IP "mkdir -p /opt/massam/backups"
scp deploy\docker-compose.yml deploy\.env.production.example deploy\nginx-massam.conf massam-yerel.dump root@DROPLET_IP:/opt/massam/
```

### 2. `.env` dosyasını hazırla
```bash
cd /opt/massam
cp .env.production.example .env && chmod 600 .env
openssl rand -hex 24      # POSTGRES_PASSWORD (aynı değeri iki DATABASE_URL'e de yaz)
openssl rand -base64 32   # AUTH_SECRET
openssl rand -hex 32      # CRON_SECRET
nano .env
```
Doldurulacaklar: `MASSAM_IMAGE=KULLANICI/massam`, `MASSAM_TAG=1.0.0`, `POSTGRES_PASSWORD`, `APP_URL`, `AUTH_SECRET`, `CRON_SECRET`, `SMTP_URL`, `MAIL_FROM`.
Veritabanı adreslerinde sunucu adı `db` olarak kalır: `postgresql://massam:SIFRE@db:5432/massam?schema=public`

### 3. Docker Hub'a giriş
Docker Hub → Account settings → Personal access tokens → **Read-only** token oluştur:
```bash
docker login -u KULLANICI   # şifre yerine token
```

### 4. Veritabanını başlat ve yerel verileri yükle
```bash
cd /opt/massam
docker compose pull
docker compose up -d db
docker compose ps         # db "healthy" olana kadar bekle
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
`crontab -e` ile ekle (crontab içinde `%` karakteri `\%` olarak yazılmak zorunda):
```
# 02:30 günlük yedek; 14 günden eski yedekler silinir
30 2 * * * cd /opt/massam && docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > backups/massam_$(date +\%F).dump && find backups -name 'massam_*.dump' -mtime +14 -delete
# 03:00 veri saklama temizliği
0 3 * * * curl -fsS --max-time 300 -H "Authorization: Bearer $(grep '^CRON_SECRET=' /opt/massam/.env | cut -d= -f2- | tr -d '"')" http://127.0.0.1:3001/api/cron/retention >> /var/log/massam-cron.log 2>&1
```

### 9. Temizlik
- Siteyi kontrol ettikten sonra döküm dosyasını sil: sunucuda `rm /opt/massam/massam-yerel.dump`, bilgisayarında proje klasöründeki `massam-yerel.dump` (kişisel veri içerir).
- Yönetim panelinden yerelde açılmış test/demo hesaplarını sil, yönetici şifrelerini değiştir.

---

## C. Güncelleme ve geri dönüş

Şema değiştiyse önce bilgisayarında (yerel veritabanı açıkken) migration oluştur:
```powershell
npx prisma migrate dev --name aciklama
```
Sonra yeni sürümü derle ve gönder:
```powershell
docker build --platform linux/amd64 -t KULLANICI/massam:1.0.1 -t KULLANICI/massam:latest .
docker push KULLANICI/massam:1.0.1
docker push KULLANICI/massam:latest
```
Sunucuda `.env` içinde `MASSAM_TAG=1.0.1` yap:
```bash
cd /opt/massam && docker compose pull app && docker compose up -d app
```
Container açılışta yeni migration'ı kendisi uygular.

**Geri dönüş:** `MASSAM_TAG`'i önceki sürüme çevir → `docker compose up -d app`. (Geri dönülen sürüm, yeni migration'ın şema değişikliğiyle uyumsuzsa veritabanını da yedekten dönmek gerekir.)

**Elle yedek alma:**
```bash
cd /opt/massam && docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > backups/massam_$(date +%F_%H%M).dump
```

**Yedekten geri yükleme:**
```bash
cd /opt/massam
docker compose stop app
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl' < backups/massam_TARIH.dump
docker compose start app
```
