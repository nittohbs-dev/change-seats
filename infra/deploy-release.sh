#!/usr/bin/env bash
set -euo pipefail
root=/home/ec2-user/change-seats
release_dir=$(pwd -P)
revision=${1:?Pass the full Git commit}
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
[[ "$release_dir" =~ ^/home/ec2-user/change-seats/releases/[0-9a-f]{40}-[0-9]+-[0-9]+$ ]]
test "$(uname -m)" = aarch64
test -s "$root/.env"
exec 9>"$root/deploy.lock"
flock -w 60 9 || { echo 'Another virtual office deployment is running.' >&2; exit 1; }

docker network inspect seat-app_default nbs-public-proxy >/dev/null
test "$(docker inspect seat-app-db-1 --format '{{.State.Health.Status}}')" = healthy
previous_image=$(docker inspect seat-app-app-1 --format '{{.Image}}')
docker image inspect "$previous_image" >/dev/null
# Reserve room for the imported image and database snapshot on this shared host.
test "$(df --output=avail -k "$root" | tail -1)" -ge 2097152
docker load -i image.tar.gz
export SEAT_IMAGE="change-seats:$revision"
test "$(docker image inspect "$SEAT_IMAGE" --format '{{.Architecture}}')" = arm64
test "$(docker image inspect "$SEAT_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$revision"
# The existing database belongs to the same project but is managed separately.
export COMPOSE_REMOVE_ORPHANS=0
compose=(docker compose --env-file "$root/.env" -f "$release_dir/compose.production.yml")
"${compose[@]}" config --quiet

# Hibernate currently updates the schema on startup. Keep a pre-deploy snapshot;
# automatic rollback restores the application only, never overwrites live DB data.
install -d -m 0700 "$root/backups"
backup="$root/backups/$(basename "$release_dir").dump"
(umask 077; docker exec seat-app-db-1 pg_dump -U seatapp -d seatapp -Fc > "$backup.tmp")
test -s "$backup.tmp"
mv "$backup.tmp" "$backup"
printf '%s\n' "$previous_image" > PREVIOUS_IMAGE

rollback() {
  trap - ERR
  echo 'Deployment failed; restoring the previous application image.' >&2
  SEAT_IMAGE="$previous_image" "${compose[@]}" up -d --no-deps --no-build --pull never app
  timeout 150s bash check-http.sh http://127.0.0.1:8084
  exit 1
}
trap rollback ERR
"${compose[@]}" up -d --no-deps --no-build --pull never app
timeout 150s bash check-http.sh http://127.0.0.1:8084
timeout 150s bash check-http.sh https://seats.nittohbs.com
printf '%s\n' "$revision" > REVISION
ln -sfn "$release_dir" "$root/current.next"
mv -Tf "$root/current.next" "$root/current"
trap - ERR
# The loaded image remains available for rollback; the transfer archive is redundant.
rm -f image.tar.gz artifact.zip
printf 'Deployed virtual office: %s\nDatabase backup: %s\n' "$revision" "$backup"
