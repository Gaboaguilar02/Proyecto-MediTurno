# MediTurno - Construye y levanta todo el sistema (Windows PowerShell)
Set-Location (Join-Path $PSScriptRoot "..")
Write-Host "==> Construyendo imágenes y levantando contenedores..." -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Write-Host "Error al levantar los contenedores" -ForegroundColor Red; exit 1 }

Write-Host "==> Esperando a que las 3 instancias respondan (puede tardar 1-2 minutos)..." -ForegroundColor Cyan
$vistas = @{}
$limite = (Get-Date).AddMinutes(4)
while ($vistas.Count -lt 3 -and (Get-Date) -lt $limite) {
    try {
        $r = & curl.exe -sk https://localhost:8443/api/info | ConvertFrom-Json
        if ($r.instancia) { $vistas[$r.instancia] = $true }
    } catch { }
    Start-Sleep -Milliseconds 700
}
docker compose ps
Write-Host ""
Write-Host "Instancias detectadas: $($vistas.Keys -join ', ')" -ForegroundColor Green
Write-Host "Abra https://localhost:8443  (acepte el certificado autofirmado)" -ForegroundColor Green
Start-Process "https://localhost:8443"
