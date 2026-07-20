#!/usr/bin/env bash

set -Eeuo pipefail

dev_pid=''

stop_dev() {
  local exit_code=$?

  trap - EXIT INT TERM
  if [[ -n "$dev_pid" ]] && kill -0 "$dev_pid" 2>/dev/null; then
    kill -TERM "$dev_pid" 2>/dev/null || true
    wait "$dev_pid" 2>/dev/null || true
  fi

  exit "$exit_code"
}

trap stop_dev EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

echo 'Building Firefox extension...'
npm run build

echo 'Linting built extension...'
npm run lint:extension

echo 'Creating Firefox zip archives...'
npm run zip

echo 'Starting Firefox development mode (press Ctrl-C to stop)...'
npm run dev &
dev_pid=$!

set +e
wait "$dev_pid"
dev_status=$?
set -e
dev_pid=''

exit "$dev_status"
