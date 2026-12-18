#!/bin/sh
# Runs as root only long enough to make the upload folder writable, then drops to the unprivileged `node` user.
# On a Linux host, Docker creates a missing bind-mount folder (./data/files) owned by root, so without this the
# api (uid 1000) could not save uploads. Docker Desktop on Windows/macOS hides the problem.
set -eu

FILES_DIR="${HOMEHUB_DATA_DIR:-/data}/files"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$FILES_DIR"
  # Only walk the tree when the top folder is not ours yet, so restarts stay fast on large archives.
  if [ "$(stat -c %u "$FILES_DIR")" != "$(id -u node)" ]; then
    echo "entrypoint: fixing ownership of $FILES_DIR for user node" >&2
    chown -R node:node "$FILES_DIR"
  fi
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

exec "$@"
