# MediTurno - Ejecuta las pruebas de validación (todas o las indicadas)
#   .\scripts\validar.ps1                      -> todos los escenarios
#   .\scripts\validar.ps1 concurrencia         -> solo la reserva simultánea
Set-Location (Join-Path $PSScriptRoot "..")
docker compose --profile pruebas run --rm validador python -u validar.py @args
Write-Host "Informes en: validacion\resultados\" -ForegroundColor Green
