# Yerel (gömülü) veritabanının yedeğini alır: massam-yerel.dump
# Önce başka bir terminalde:  npm run db:local
# Kullanım (proje klasöründe):  .\deploy\dump-local-db.ps1
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

docker run --rm `
  -e PGPASSWORD=postgres `
  -v "${PWD}:/out" `
  postgres:18-alpine `
  pg_dump -h host.docker.internal -p 5433 -U postgres -d maskder `
    --format=custom --no-owner --no-acl --schema=public `
    -f /out/massam-yerel.dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump başarısız oldu" }
Get-Item .\massam-yerel.dump | Select-Object Name, Length
