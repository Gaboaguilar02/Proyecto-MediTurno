#!/usr/bin/env bash
# MediTurno - Borra la base de datos y vuelve a empezar con los datos de demostración
cd "$(dirname "$0")/.."
docker compose down -v
./scripts/iniciar.sh
