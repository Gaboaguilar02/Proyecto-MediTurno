# MediTurno - Respaldo de PostgreSQL (pg_dump) en la carpeta respaldos\
Set-Location (Join-Path $PSScriptRoot "..")
New-Item -ItemType Directory -Force -Path respaldos | Out-Null
$archivo = "respaldos\mediturno-$(Get-Date -Format yyyyMMdd-HHmmss).sql"
docker exec mediturno-postgres pg_dump -U mediturno -d mediturno | Out-File -Encoding utf8 $archivo
Write-Host "Respaldo creado: $archivo" -ForegroundColor Green
