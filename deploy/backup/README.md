# Backups (placeholder - built in Step 2)

Planned: nightly `pg_dump` + `restic` of `data/files` to a folder/partition outside `data/`
(retention 7 daily / 4 weekly / 12 monthly), monthly restore test, failure alert via ntfy.
Until then, a manual backup: `docker compose exec -T db pg_dump -U homehub homehub | gzip > backup.sql.gz` and copy `data/files`.
