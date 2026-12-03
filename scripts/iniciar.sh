#!/usr/bin/env bash
# MediTurno - Construye y levanta todo el sistema (Linux / macOS)
set -e
cd "$(dirname "$0")/.."
echo "==> Construyendo imágenes y levantando contenedores..."
docker compose up -d --build
echo "==> Esperando a que las 3 instancias respondan (puede tardar 1-2 minutos)..."
vistas=""
for _ in $(seq 1 300); do
  inst=$(curl -sk https://localhost:8443/api/info | sed -n 's/.*"instancia":"\([^"]*\)".*/\1/p')
  [[ -n "$inst" && "$vistas" != *"$inst"* ]] && vistas="$vistas $inst"
  [[ $(wc -w <<< "$vistas") -ge 3 ]] && break
  sleep 0.7
done
docker compose ps
echo
echo "Instancias detectadas:$vistas"
echo "Abra https://localhost:8443  (acepte el certificado autofirmado)"
