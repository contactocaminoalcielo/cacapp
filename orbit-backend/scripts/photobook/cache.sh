#!/usr/bin/env bash
# Solo caché de compilación del constructor local. No toca imágenes ni volúmenes.
set -euo pipefail
export DOCKER_HOST=unix:///var/run/docker.sock
ocupacion=$(df -P /var/lib/docker | awk 'NR==2 {gsub(/%/,"",$5);print $5}')
[[ "$ocupacion" =~ ^[0-9]+$ ]] || exit 1
if (( ocupacion < 80 )); then
  echo "Disco al $ocupacion %. No se necesita limpieza."
  exit 0
fi
if ps -eo comm=,args= | awk '$1 ~ /^(docker|docker-buildx|docker-compose|buildctl|buildx)$/ && / (build|bake|prune)( |$)/ {n++}END{exit !n}'; then
  echo 'Hay una compilación o limpieza activa. Se aplaza la revisión.'
  exit 0
fi
docker buildx prune --builder default --filter 'until=168h' --reserved-space 5GB --force | tail -1
df -h /var/lib/docker
