#!/usr/bin/env bash
# MediTurno - Respaldo de PostgreSQL (pg_dump) en la carpeta respaldos/
cd "$(dirname "$0")/.."
mkdir -p respaldos
archivo="respaldos/mediturno-$(date +%Y%m%d-%H%M%S).sql"
docker exec mediturno-postgres pg_dump -U mediturno -d mediturno > "$archivo"
echo "Respaldo creado: $archivo"
