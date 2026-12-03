# MediTurno - Borra la base de datos y vuelve a empezar con los datos de demostración
Set-Location (Join-Path $PSScriptRoot "..")
docker compose down -v
& (Join-Path $PSScriptRoot "iniciar.ps1")
