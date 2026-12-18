# syntax=docker/dockerfile:1
# HomeHub backup sidecar: nightly pg_dump + restic, monthly restore test. Sleeps (supercronic) the rest of the time.
# Build context: repository root.  docker compose build backup   (multi-arch: amd64 + arm64)
FROM alpine:3.21
# postgresql16-client: pg_dump/pg_restore/psql for the live db.
# postgresql16: server binaries, used ONLY by restore-test to start a throwaway Postgres inside this container.
RUN apk add --no-cache postgresql16-client postgresql16 restic supercronic curl jq tzdata su-exec coreutils bash util-linux \
    && mkdir -p /work /status /repo
ENV TZ=Asia/Kolkata \
    RESTIC_REPOSITORY=/repo \
    RESTIC_CACHE_DIR=/work/cache \
    GOGC=50 \
    STATUS_FILE=/status/backup-status.json \
    PGHOST=db PGUSER=homehub PGDATABASE=homehub
COPY deploy/backup/lib.sh deploy/backup/backup.sh deploy/backup/restore.sh deploy/backup/entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh && sed -i 's/\r$//' /usr/local/bin/*.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
