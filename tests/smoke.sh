#!/usr/bin/env bash
# Starts the image and checks that it answers and stops cleanly: tests/smoke.sh <image>
set -euo pipefail

image=${1:?usage: tests/smoke.sh <image>}
container=$(docker run --detach --publish 127.0.0.1::3000 --health-interval 1s "$image")
trap 'docker rm --force --volumes "$container" >/dev/null' EXIT

fail() {
  echo "FAILED: $1" >&2
  docker logs "$container" >&2
  exit 1
}

for _ in {1..30}; do
  health=$(docker inspect --format '{{.State.Health.Status}}' "$container")
  [[ $health == healthy ]] && break
  sleep 1
done
[[ $health == healthy ]] || fail "the image's health check does not pass"

base=http://$(docker port "$container" 3000/tcp)
script=$(curl -fsS "$base/" | grep -oE "/assets/[^\"]+\.js" | head -n 1) || fail "the home page loads no /assets/*.js"
curl -fsS -o /dev/null "$base$script" || fail "$script does not load"
curl -fsS -o /dev/null "$base/api/kids" || fail "the API does not answer"

# Docker kills a container that ignores the stop signal for 10 seconds; it then exits with 137.
docker stop "$container" >/dev/null
code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
[[ $code == 0 ]] || fail "it exits with $code when Docker stops it"
echo "smoke test passed"
