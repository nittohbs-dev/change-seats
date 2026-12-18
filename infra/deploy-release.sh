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
# Compose parses the two dotenv files separately, including quoted multiline PEM.
# Use one complete Client App. Never fill gaps in a dedicated app with portal keys.
# shellcheck disable=SC2016
mapfile -d '' -t lineworks < <(
  {
    printf 'services:\n  seats: {image: scratch, env_file: ["%s/.env"]}\n' "$root"
    if [[ -r /home/ec2-user/nbs-portal/shared/portal.env ]]; then
      echo '  portal: {image: scratch, env_file: [/home/ec2-user/nbs-portal/shared/portal.env]}'
    fi
  } | docker compose -p seats-login -f - config --format json 2>/dev/null |
    python3 -c '
import json, sys
try:
    services = json.load(sys.stdin)["services"]
    seats = services["seats"]["environment"]
    portal = services.get("portal", {}).get("environment", {})
except (ValueError, KeyError, TypeError):
    sys.exit("Cannot read LINE WORKS settings via Compose.")
credentials = "CLIENT_ID CLIENT_SECRET SERVICE_ACCOUNT PRIVATE_KEY".split()
directory = "TENANT_ID DOMAIN_ID ADMIN_IDS".split()
# Old images require both level IDs on rollback. They are optional for new releases.
legacy = ["EMPLOYEE_LEVEL_ID", "BP_LEVEL_ID"]
client, prefix = portal, "PORTAL_LW_"
for candidate in ("SEAT_LW_", "PORTAL_LW_"):
    if any(seats.get(candidate + k) for k in credentials):
        client, prefix = seats, candidate
        break
missing = []
for field in credentials + directory + legacy:
    key = "PORTAL_LW_" + field
    if field in credentials:
        value = client.get(prefix + field)
    else:
        value = seats.get("SEAT_LW_" + field) or seats.get(key) or portal.get(key)
    if field in legacy:
        value = value or ""
    elif not value or not value.strip():
        missing.append(field)
        continue
    # Compose escapes dollar signs in config output. Never evaluate these values in a shell.
    print(key + "=" + value.replace("$$", "$"), end="\0")
if missing:
    sys.exit("Missing LINE WORKS settings: " + ", ".join(missing))
'
)
# Seven required settings plus two legacy entries (possibly empty).
if [[ ${#lineworks[@]} -ne 9 ]]; then
  echo 'Check LINE WORKS settings in shared/portal.env or the dedicated settings in change-seats/.env.' >&2
  exit 1
fi
compose() (
  export "${lineworks[@]}"
  docker compose --env-file "$root/.env" -f "$release_dir/compose.production.yml" "$@"
)
compose config --quiet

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
  SEAT_IMAGE="$previous_image" compose up -d --no-deps --no-build --pull never app
  timeout 150s bash check-http.sh http://127.0.0.1:8084
  exit 1
}
trap rollback ERR
compose up -d --no-deps --no-build --pull never app
timeout 150s bash check-http.sh http://127.0.0.1:8084
timeout 150s bash check-http.sh https://seats.nittohbs.com
printf '%s\n' "$revision" > REVISION
ln -sfn "$release_dir" "$root/current.next"
mv -Tf "$root/current.next" "$root/current"
trap - ERR
# The loaded image remains available for rollback; the transfer archive is redundant.
rm -f image.tar.gz artifact.zip
printf 'Deployed virtual office: %s\nDatabase backup: %s\n' "$revision" "$backup"
