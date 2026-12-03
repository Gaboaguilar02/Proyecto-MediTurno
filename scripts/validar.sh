#!/usr/bin/env bash
# MediTurno - Ejecuta las pruebas de validación (todas o las indicadas)
cd "$(dirname "$0")/.."
docker compose --profile pruebas run --rm validador python -u validar.py "$@"
echo "Informes en: validacion/resultados/"
