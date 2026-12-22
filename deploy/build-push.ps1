# MASSAM imajını derleyip Docker Hub'a gönderir (Windows PowerShell).
# Kullanım:  .\deploy\build-push.ps1 -Tag 1.0.0
#            .\deploy\build-push.ps1 -Tag 1.0.1 -Image dockerhubkullanici/massam
# Önce bir kez:  docker login
param(
  [Parameter(Mandatory = $true)][string]$Tag,
  [string]$Image = "dockerhubkullanici/massam"
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Run($cmd) {
  Write-Host "> $cmd" -ForegroundColor Cyan
  Invoke-Expression $cmd
  if ($LASTEXITCODE -ne 0) { throw "Komut başarısız oldu ($LASTEXITCODE): $cmd" }
}

Run "docker build --platform linux/amd64 -t ${Image}:${Tag} -t ${Image}:latest ."
Run "docker push ${Image}:${Tag}"
Run "docker push ${Image}:latest"
Write-Host "Tamam: ${Image}:${Tag}  (sunucuda .env içindeki MASSAM_TAG değerini güncelleyin)" -ForegroundColor Green
