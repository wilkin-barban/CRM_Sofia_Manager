#!/usr/bin/env bash
# Real Docker smoke for image identity: two local Linux images that contain /bin/sh.
set -Eeuo pipefail
umask 077
[[ $# == 2 && "$1" =~ ^sha256:[0-9a-f]{64}$ && "$2" =~ ^sha256:[0-9a-f]{64}$ && "$1" != "$2" ]] ||
  { echo "Usage: $0 <local-image-A-id> <distinct-local-image-B-id>" >&2; exit 2; }
docker_local() { docker --host unix:///var/run/docker.sock "$@"; }
for id in "$1" "$2"; do
  [[ "$(docker_local image inspect --format '{{.Id}}' "$id")" == "$id" ]]
done
work="$(mktemp -d /tmp/crm-web-switch.XXXXXXXX)"
project="crm-ret-test-$(basename "$work" | tr '[:upper:]' '[:lower:]' | cut -d. -f2)"
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_REMOVE_ORPHANS
compose() { docker_local compose --env-file /dev/null --project-name "$project" -f "$work/compose.yml" "$@"; }
cleanup() {
  code=$?
  trap - EXIT
  if [[ -f "$work/compose.yml" ]] && ! compose down --timeout 2; then code=1; fi
  rm -f -- "$work/compose.yml"
  rmdir -- "$work"
  exit "$code"
}
trap cleanup EXIT
step() {
  local id="$1" mark="$2" cid actual
  cat > "$work/compose.yml" <<EOF
services:
  web:
    image: "$id"
    network_mode: none
    entrypoint: ["/bin/sh", "-ec"]
    command: ["printf '%s' '$mark' > /tmp/rehearsal-marker; exec sleep 180"]
    healthcheck:
      test: ["CMD-SHELL", "test -s /tmp/rehearsal-marker"]
      interval: 1s
      timeout: 2s
      retries: 4
EOF
  compose up -d --no-deps --pull never --no-build --wait --wait-timeout 20 web
  cid="$(compose ps -q web)"
  actual="$(docker_local container inspect --format '{{.Image}} {{.State.Health.Status}} {{.HostConfig.NetworkMode}} {{len .Mounts}} {{len .HostConfig.PortBindings}}' "$cid")"
  [[ "$actual" == "$id healthy none 0 0" ]]
  [[ "$(compose exec -T web cat /tmp/rehearsal-marker </dev/null)" == "$mark" ]]
  printf '%s verified: %s\n' "$mark" "$id"
}
step "$1" A
step "$2" B
step "$1" A-restored
